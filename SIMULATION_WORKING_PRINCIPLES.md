# AEGIS Ocean Sentinel 3D — Simulation Working Principles & Mathematical Specification

> **Scientific Scope & Disclaimer:** This document specifies the exact mathematical models, numerical integrators, physical constants, control laws, optical/acoustic equations, biological kinematics, and algorithmic complexities currently implemented in **AEGIS Ocean Sentinel 3D**. All sensor fields, hydrodynamic coefficients, and detections are simulated for research prototyping, engineering evaluation, and decision support (not legal proof).

---

## 1. Software Architecture & Execution Loop

The simulation cleanly decouples **deterministic physics and environmental math** from **WebGL rendering** and **React UI state**:

| Module | Responsibility | Coupling |
| --- | --- | --- |
| `src/oceanField.ts` | Airy wave spectra, analytical slopes/kinematics, bathymetry, ocean current, Gaussian oil plume, water chemistry, acoustics, optical visibility, GPS projection | Pure TypeScript (unit-testable in Node.js) |
| `src/physics.ts` | 6-DOF ROV hydrodynamics, 4-corner surface-piercing buoyancy, thruster lag, Froude-Krylov wave forces, `DepthController` PID, cascade steering, net clearance, fish kinematics | Pure TypeScript (unit-testable in Node.js) |
| `src/dataStructures.ts` | `ThreatPriorityHeap`, `CircularTelemetryBuffer`, `PathBacktrackStack`, `VesselRegistry` | Pure TypeScript (unit-testable in Node.js) |
| `src/sceneBuilder.ts` | Procedural 3D meshes, ROV/ship/wildlife assemblies, custom GLSL ocean surface shader (Airy waves + Snell's window), seabed caustics, god rays | Three.js |
| `src/proceduralTextures.ts` | Runtime canvas-generated PBR textures (albedo, bump, oil puff, marine snow, fish stripes, contact shadow) | Browser Canvas API |
| `src/OceanViewport.tsx` | Main WebGL2 loop, fixed-substep stepping, autonomy orchestration, ghost-net avoidance/barrier, frustum/FOV scanning, PiP scissor rendering | React + Three.js |
| `src/HudOverlay.tsx` | HUD overlays, telemetry strip, right control dock, bottom ops drawer, SVG heap tree, sonar canvas, CSV/JSON report export | React 19 + Tailwind CSS |
| `server.ts` | Express server hosting Vite (dev) / `dist/` (prod) and optional Gemini AI endpoints (`/api/ai/triage`, `/api/ai/analyze`, `/api/health`) | Node.js + Express |

### Multi-Rate Timing Strategy
- **Physics Integration**: Fixed substep **`h = 1/120 s` (`120 Hz`)** with accumulator carry-over (`rawDt` clamped to `[0, 0.1 s]`). This ensures frame-rate invariance between `30 Hz`, `60 Hz`, and throttled software WebGL rendering.
- **Render Loop**: `requestAnimationFrame` on hardware GPUs; GPU fence-synchronized `afterDraw()` pacing (`80 ms` rest) on detected software WebGL (`SwiftShader`, `llvmpipe`, `softpipe`, `Basic Render`).
- **HUD Telemetry Push**: Throttled to **`~10 Hz`** (`hudAccum >= 0.1 s`) outside the tight physics loop to prevent React re-render overhead.
- **Zero-Allocation Hot Paths**: Scratch vectors/matrices/quaternions, `_tmpCurrent`, `_tmpWaveKin`, `_waveKinTmp`, and typed-array FOV caches (`Float32Array`/`Uint8Array`) avoid per-frame garbage collection pauses.

---

## 2. Coordinate Convention & Geodetic Reference

- **3D World Frame (Three.js right-handed, Y-up):**
  - `y = 0 m`: Mean sea level (MSL). Negative `y` denotes depth below MSL (`depthM = max(0, -y)`).
  - Playable horizontal envelope: `x, z ∈ [-74, +74] m` inside outer `160 m × 160 m` restricted sector (`±80 m`). Maximum trench depth: `50 m`.
- **ROV Body Frame (`Euler 'YXZ'`):**
  - **Surge (`-Z`)**: Forward (`fwd = (-sin ψ, 0, -cos ψ)`).
  - **Sway (`+X`)**: Starboard / right (`right = (cos ψ, 0, -sin ψ)`).
  - **Heave (`+Y`)**: Upward.
  - **Yaw (`ψ`)**: Positive turns left (counter-clockwise from above). Display compass heading converts as `HDG = ((-ψ · 180/π) mod 360 + 360) mod 360`, so `ψ = 0` → `000°` (North, `-Z`).
  - **Pitch (`θ`)**: Positive raises nose. Clamped to `[-0.78, +0.78] rad` (`±44.7°`).
  - **Roll (`φ`)**: Positive raises starboard side. Clamped to `[-0.78, +0.78] rad`.
- **Local Equirectangular GPS Projection (`worldToGps`):**
  Anchored at `lat₀ = 36.7982°N`, `lon₀ = -121.9245°W`:
  $$\text{lat} = \text{lat}_0 + \frac{-z}{111320}, \qquad \text{lon} = \text{lon}_0 + \frac{x}{111320 \cos(\text{lat}_0)}$$

---

## 3. Physical Constants & Vehicle Parameters

Modeled after a **BlueROV2-Heavy-class** inspection ROV in SI units (`src/physics.ts`, `src/oceanField.ts`):

| Parameter | Symbol | Value | Units |
| --- | --- | --- | --- |
| Gravity | $g$ | `9.81` | m/s² |
| Seawater density | $\rho$ | `1025` | kg/m³ |
| Vehicle dry mass | $m$ | `14.5` | kg |
| Hull bounding dimensions $(L, W, H)$ | $L \times W \times H$ | `1.48 × 1.12 × 0.70` | m |
| Failsafe reserve buoyancy | $b_0$ | `+0.025` (`+2.5%`) | fraction |
| Static ballast trim span | $\Delta b_{\text{trim}}$ | `±0.055` (`±5.5%`) | fraction |
| Metacentric height (CB above CG) | $BG$ | `0.045` | m |
| Added mass (translational) | $(m_{au}, m_{av}, m_{aw})$ | `(6.8, 15.2, 18.4)` | kg |
| Added inertia (rotational) | $(I_{ax}, I_{ay}, I_{az})$ | `(0.35, 0.42, 0.28)` | kg·m² |
| Rigid-body moments of inertia | $(I_x, I_y, I_z)$ | `(0.42, 0.62, 0.54)` | kg·m² |
| Linear drag (translational) | $(d_{lu}, d_{lv}, d_{lw})$ | `(4.5, 7.2, 6.4)` | N·s/m |
| Quadratic drag (translational) | $(d_{qu}, d_{qv}, d_{qw})$ | `(16.5, 22.8, 34.0)` | N·s²/m² |
| Linear drag (rotational) | $(d_{lrx}, d_{lry}, d_{lrz})$ | `(0.22, 0.24, 0.22)` | N·m·s/rad |
| Quadratic drag (rotational) | $(d_{qrx}, d_{qry}, d_{qrz})$ | `(1.9, 2.2, 1.9)` | N·m·s²/rad² |
| Waterline extra angular damping | $d_{\text{surf}}$ | `1.35` | N·m·s/rad |
| Max thruster force / torque | $(F_u, F_v, F_w, \tau_\psi)$ | `(85, 70, 95, 18)` | N, N, N, N·m |
| First-order thruster lag constant | $\tau_{\text{act}}$ | `0.15` | s |
| Fixed physics substep | $h$ | `1 / 120` (`0.00833`) | s |

---

## 4. Ocean & Environmental Field Models

### 4.1 Deep-Water Linear (Airy) Wave Theory
The **exact same wave component list** drives both the CPU hydrodynamic physics (`src/oceanField.ts`) and the GPU vertex/fragment ocean surface shader (`src/sceneBuilder.ts`), guaranteeing visual-physical consistency.

Each component $i$ has amplitude $a_i$, wavelength $\lambda_i$, propagation direction $\alpha_i$, and phase $\phi_i$. The deep-water dispersion relation is:
$$k_i = \frac{2\pi}{\lambda_i}, \qquad \omega_i = \sqrt{g k_i}, \qquad \theta_i(x,z,t) = k_i(x\cos\alpha_i + z\sin\alpha_i) - \omega_i t + \phi_i$$

- **Surface Elevation** (`sampleWaveHeight`):
  $$\eta(x,z,t) = \sum_{i} a_i \cos\theta_i$$
- **Analytical Surface Slope** (`sampleWaveSlope`):
  $$\frac{\partial \eta}{\partial x} = \sum_i (-a_i k_i \sin\theta_i)\cos\alpha_i, \qquad \frac{\partial \eta}{\partial z} = \sum_i (-a_i k_i \sin\theta_i)\sin\alpha_i$$
- **Depth-Attenuated Orbital Velocity & Local Acceleration** (`sampleWaveKinematics`):
  With $y_c = \min(y, 0)$ and exponential decay factor $e^{k_i y_c}$:
  $$v_x = \sum_i a_i \omega_i e^{k_i y_c} \cos\theta_i \cos\alpha_i, \quad v_z = \sum_i a_i \omega_i e^{k_i y_c} \cos\theta_i \sin\alpha_i, \quad v_y = \sum_i a_i \omega_i e^{k_i y_c} \sin\theta_i$$
  $$a_x = \sum_i a_i \omega_i^2 e^{k_i y_c} \sin\theta_i \cos\alpha_i, \quad a_z = \sum_i a_i \omega_i^2 e^{k_i y_c} \sin\theta_i \sin\alpha_i, \quad a_y = -\sum_i a_i \omega_i^2 e^{k_i y_c} \cos\theta_i$$
  This analytical velocity field is **incompressible** ($\nabla \cdot \mathbf{v} = 0$) and **irrotational** ($\nabla \times \mathbf{v} = 0$), and satisfies $\mathbf{a} = \partial\mathbf{v}/\partial t$ (all verified by finite-difference unit tests). Precomputed $(k_i, \omega_i, \cos\alpha_i, \sin\alpha_i, a_i\omega_i)$ tuples are memoized in a `WeakMap` keyed by wave-array identity.

#### Implemented Sea-State Spectra (`SEA_STATE_WAVES`)

| Sea State | Components | $(a_i\text{ [m]},\ \lambda_i\text{ [m]},\ \alpha_i\text{ [rad]},\ \phi_i\text{ [rad]})$ |
| --- | --- | --- |
| **Calm** | 2 | `(0.05, 14, 0.15, 0.0)`, `(0.03, 7.5, -0.65, 1.7)` |
| **Moderate** (default) | 3 | `(0.16, 12, 0.0, 0.0)`, `(0.10, 7.0, 0.7, 1.9)`, `(0.05, 3.5, -0.5, 4.1)` |
| **Swell** | 4 | `(0.38, 28, 0.25, 0.0)`, `(0.24, 16, 0.85, 1.4)`, `(0.12, 9.0, -0.45, 3.2)`, `(0.06, 4.8, 1.65, 5.0)` |

Surface vessels (Mothership, Dark Trawler, MV Pacific Meridian) heave to $\eta(x,z,t)$ and roll/pitch proportionally to $\arctan(\text{slope})$ with damping factors `0.45`, `0.55`, and `0.50` respectively.

### 4.2 Deterministic Seabed Bathymetry (`getSeabedHeight`)
Continuous heightfield clamped to $[-50.0, -7.5]\text{ m}$:
- Base floor: `-34.0 m`
- Layered sand dunes: $3.1\sin(0.055x)\cos(0.048z) + 1.4\sin(0.12x+1.4)\sin(0.095z-0.6) + 1.6\cos(0.04(x+z))$
- SE Protected Reef Ridge centered at `(30, 24)`: $+7.5\exp(-r^2/520)$
- NW Trawler Drop-Off Trench centered at `(-32, -26)`: $-7.2\exp(-r^2/680)$
- SW Industrial Shelf centered at `(-28, 28)`: $+3.2\exp(-r^2/420)$
- Continental Canyon Rim for $\max(|x|,|z|) > 62\text{ m}$: smooth quadratic wall rise up to `+18 m` with slight ridge modulation.

### 4.3 Ambient 3D Ocean Current (`sampleOceanCurrent`)
Depth attenuation factor $d_f = \max(0.25,\ 1 - |y|/60)$:
$$v_{c,x} = (0.28 + 0.12\sin(0.18t + 0.04z)) d_f, \quad v_{c,y} = 0.025\sin(0.35t + 0.05x), \quad v_{c,z} = (-0.11 + 0.09\cos(0.15t + 0.04x)) d_f$$

### 4.4 Gaussian Oil Plume & Skimmer Extraction
For plume center $(x_0, y_0, z_0)$, radius $r$, and intensity $I \in [0, 1]$ (`sampleOilPpm`):
$$d^2 = (x-x_0)^2 + (z-z_0)^2 + \big(1.45(y-y_0)\big)^2, \qquad \sigma = \max(1.0,\ 0.62r), \qquad C_{\text{oil}} = 420 I \exp\!\left(-\frac{d^2}{2\sigma^2}\right)\text{ ppm}$$
Values below `0.2 ppm` snap to `0`. During active skimming inside `currentRadius + 4.5 m`, volume $V$ drops at **`65 L/s`** (`extractOilFromPlume` default `48 L/s`), updating remaining fraction $f = V/V_0$:
$$I = f^{0.8}, \qquad r = \max\!\big(0.5,\ r_0(0.28 + 0.72\sqrt{f})\big)$$

### 4.5 Spatial Water Quality & Hydrophone Acoustics (`sampleWaterField`)
Given depth $d = \max(0, -y)$, altitude above seabed $a = \max(0, y - y_{\text{floor}})$, and normalized oil factor $f_o = \min(1, C_{\text{oil}}/260)$:
- **Thermocline Temperature (°C)**: $T = 9.4 + \dfrac{7.8}{1 + e^{0.22(d-22)}} + 0.15\sin(0.2t + 0.02x)$
- **Salinity (PSU)**: $S = 33.4 + 1.15(d/50) - 0.18 f_o$
- **Turbidity (NTU)** clamped `[0.8, 28]`: $\text{NTU} = \text{ambient} + 5.8 e^{-a/4.2} + 14.5 f_o$
- **Dissolved Oxygen (mg/L)** clamped `[2.1, 9.8]`: $\text{DO} = 8.2 - 1.9(d/50) + 0.75 e^{-r_{\text{reef}}^2/480} - 3.4 f_o$
- **pH** clamped `[7.25, 8.25]`: $\text{pH} = 8.12 - 0.16(d/50) - 0.42 f_o - 0.14\cdot \mathbb{1}_{x<-15,\,z<-10}$
- **Hydrophone Acoustic SPL (dB)**: Referenced to actual 3D trawler coordinates — Dark Trawler at `(-32, -28)` and MV Pacific Meridian at `(36, -26)`:
  $$L_p = 96 + 24 e^{-d_1/26} + 18 e^{-d_2/28} + 1.4\sin(3.1t + \text{seed})$$

---

## 5. 6-DOF Rigid-Body ROV Hydrodynamics

Each fixed `120 Hz` substep (`stepRovSubstep` in `src/physics.ts`) executes in 10 ordered stages:

1. **First-Order Thruster Actuator Lag**:
   With $\alpha = 1 - e^{-dt/\tau_{\text{act}}}$ ($\tau_{\text{act}} = 0.15\text{ s}$), each axis ($u, v, w, \psi$) filters its clamped command `[-1, 1]`:
   $$c_{\text{lag}} \leftarrow c_{\text{lag}} + (c_{\text{cmd}} - c_{\text{lag}})\alpha$$
2. **Heading Basis Projection**: Compute body-frame horizontal unit vectors $\hat{\mathbf{f}}$ (`-Z`) and $\hat{\mathbf{r}}$ (`+X`) from current yaw $\psi$.
3. **Four-Corner Surface-Piercing Archimedes Buoyancy**:
   Effective reserve $b_{\text{eff}} = b_0 + \text{trim}\cdot \Delta b_{\text{trim}}$, full buoyancy $B_{\text{full}} = mg(1 + b_{\text{eff}})$.
   At each hull corner $(s_f L/2,\ s_r W/2)$ with $s_f, s_r \in \{-1, +1\}$:
   - Corner elevation $y_c = y + b_f\sin\theta + b_r\sin\phi$.
   - Local wave elevation $\eta_c = \eta(x_c, z_c, t)$.
   - Corner immersion fraction $f_c = \text{clamp}\big((\eta_c - (y_c - H/2))/H,\ 0,\ 1\big)$.
   - Corner upward force $F_c = \frac{1}{4}B_{\text{full}} f_c$.
   - Total submerged fraction $f_s = \frac{1}{4}\sum f_c$, total buoyancy $B = \sum F_c$, hydrostatic pitch moment $M_\theta = \sum b_f F_c$, roll moment $M_\phi = \sum b_r F_c$.
   - At flat water equilibrium with positive reserve $b_{\text{eff}} > 0$, the hull naturally settles at $f_s = 1/(1 + b_{\text{eff}})$.
4. **Relative Fluid Velocity & Thruster Immersion Efficiency**:
   $$\mathbf{v}_{\text{rel}} = \mathbf{v} - (\mathbf{v}_{\text{current}} + \mathbf{v}_{\text{wave}}) f_s, \qquad \eta_{\text{thr}} = \text{clamp}\!\left(\frac{f_s - 0.25}{0.55},\ 0,\ 1\right)$$
5. **Tether Catenary Restoring Force**:
   Beyond working scope `L_max = 92 m`, elastic excess stretch $T_{\text{el}} = \min(280,\ 18(L - 92))$ pulls the ROV back toward the Mothership with force $0.28\, T_{\text{el}}\, \hat{\mathbf{d}}$.
6. **Froude-Krylov Wave Pressure + Added-Mass Coupling**:
   Displaced mass $m_d = (B_{\text{full}}/g) f_s$. Wave acceleration couples directly into surge/sway/heave:
   $$F_{\text{FK},i} = a_{\text{wave},i}(m_d + m_{a,i} f_s)$$
7. **Translational Equations of Motion (Linear + Quadratic Drag)**:
   Effective anisotropic masses $M_i = m + m_{a,i} f_s$. Hydrodynamic drag $D_i(v) = d_{l,i} v + d_{q,i} |v| v$.
   $$a_u = \frac{c_u F_u \eta_{\text{thr}} - f_s D_u(u) + F_{\text{FK},u} + T_u}{M_u}, \qquad a_v = \frac{c_v F_v \eta_{\text{thr}} - f_s D_v(v) + F_{\text{FK},v} + T_v}{M_v}$$
   Vertical heave adds smooth **waterline damping** $D_{\text{wl}} = 18.0\sqrt{\max(0, 4 f_s(1-f_s))}\,v_{\text{rel},y}$ (vanishes cleanly at `0%` and `100%` immersion while stabilizing surface bobbing):
   $$a_w = \frac{(B - mg) + c_w F_w \eta_{\text{thr}} - f_s D_w(v_{\text{rel},y}) - D_{\text{wl}} + F_{\text{FK},w} + T_y}{M_w}$$
8. **Rotational Equations of Motion & Metacentric Restoring Torque**:
   With effective inertias $I_{\text{eff}} = I + I_a f_s$, surface angular damping $d_{\text{surf}}$ active while piercing the interface, and pilot thrust-offset tilt cues ($\tau_{\text{pitch}} = -0.95 c_u$, $\tau_{\text{roll}} = +0.85 c_v$):
   $$\dot{p} = \frac{M_\phi + 0.85 c_v - B\cdot BG\sin\phi - D_\phi(p)}{I_{\text{eff},x}}, \quad \dot{q} = \frac{M_\theta - 0.95 c_u - B\cdot BG\sin\theta - D_\theta(q)}{I_{\text{eff},z}}$$
   $$\dot{r} = \frac{c_\psi \tau_\psi \eta_{\text{thr}} - f_s D_\psi(r)}{I_{\text{eff},y}}$$
9. **Semi-Implicit Euler Integration & Soft Boundaries**:
   - Horizontal speed capped at `6.2 m/s`, vertical speed capped at `±4.0 m/s`.
   - Yaw wrapped in $O(1)$ via modular `wrapAngleRad` to $(-\pi, \pi]$.
   - Surface crest ceiling: $y \le \eta + 0.35 H$ (damped bounce `-0.15`).
   - Seabed floor: $y \ge y_{\text{floor}} + 1.35$ (damped bounce `-0.22`).
   - Sector walls: $|x|, |z| \le 74\text{ m}$ (damped bounce `-0.25`).
   - Physical ghost-net barrier (`NET-ALPHA`): pushes ROV outside `±1.9 m` normal plane and damps inward velocity (`×1.25`).
10. **Tether Tension, Propeller Spin & Battery Model**:
    $$T_{\text{tether}} = 8.5 + 0.42 L + 0.35 d + 0.95\|\mathbf{v}_c\| L + T_{\text{el}}\text{ [N]}$$
    $$\dot{E}_{\text{bat}} = 0.008 + 0.025(|c_u|+|c_v|+|c_w|+0.6|c_\psi|) + 0.006\,\mathbb{1}_{\text{lights}} + 0.014\,\mathbb{1}_{\text{skimmer}}\text{ [\%/s]}$$
    Battery floors at `5%`.

---

## 6. Guidance, Navigation & Control (GNC) Laws

### 6.1 Rate-Limited PID Depth-Hold Controller (`DepthController`)
Gains: $K_p = 0.85$, $K_i = 0.10$, $K_d = 1.25$, max ramp rate $v_{\max} = 1.4\text{ m/s}$.
- **Surface Float Band**: When `targetDepthM < 0.2` and `depth < 0.55`, outputs `0` heave and resets the integrator so syntactic foam floats naturally on waves without fighting crests.
- **Setpoint Ramp**: $\dot{d}_{\text{sp}} = \text{clamp}((d_{\text{target}} - d_{\text{sp}})/dt,\ -1.4,\ +1.4)$, preventing step-change actuator slams.
- **Substep-Invariant Anti-Windup**:
  - Accumulates $I \leftarrow \text{clamp}(I + K_i e\,dt,\ -0.45,\ +0.45)$ when $|e| < 0.65\text{ m}$.
  - Leaks continuously via $I \leftarrow I e^{-4.8\,dt}$ when outside the band (invariant across `30 Hz` / `60 Hz` / `120 Hz`).
- **Control Law** ($e = d - d_{\text{sp}} > 0$ means too deep → positive upward heave):
  $$u_{\text{heave}} = \text{clamp}\big(K_p e + I - K_d(v_y + \dot{d}_{\text{sp}}),\ -1,\ +1\big)$$

### 6.2 Critically Damped Cascade Steering (`computeSteeringToTarget`)
With low yaw inertia ($I_{\text{eff},y} = 1.04\text{ kg}\cdot\text{m}^2$), high yaw torque (`18 N·m`), and actuator lag (`τ = 0.15 s`), a naive proportional heading loop oscillates wildly (fishtailing `±20°–45°`). The simulator uses a **critically damped cascade velocity architecture** in the ROV body frame:

- Stop cleanly when total 3D distance $d \le d_{\text{stop}}$.
- Transform position error into body frame: $(e_{\text{fwd}}, e_{\text{right}})$ and velocity $(u, v)$.
- **Cruise Regime ($hDist \ge 2.2\text{ m}$):**
  - Outer heading loop: $r_{\text{des}} = \text{clamp}(1.15\,\text{wrap}(\psi_{\text{des}} - \psi),\ -1.25,\ +1.25)\text{ rad/s}$.
  - Inner yaw-rate loop: $c_\psi = \text{clamp}(0.22(r_{\text{des}} - r),\ -1,\ +1)$.
    *(Open-loop rate gain $K_r = 0.22 \times (18/1.04) \approx 3.81\text{ s}^{-1}$, giving damping ratio $\zeta \approx 0.66$ with $\tau = 0.15\text{ s}$ — smooth, zero-fishtail turns up to `180°`.)*
  - Surge/sway velocity loops (reject ambient ocean current):
    $$u_{\text{des}} = \text{clamp}(0.55\,hDist,\ 0,\ 2.0)\cdot \max(0.05,\ \cos e_\psi), \qquad v_{\text{des}} = \text{clamp}(0.35\,e_{\text{right}},\ -0.85,\ +0.85)$$
    $$c_u = \text{clamp}(0.85(u_{\text{des}} - u),\ -1,\ +1), \qquad c_v = \text{clamp}(0.95(v_{\text{des}} - v),\ -0.85,\ +0.85)$$
- **Close-Range Station-Keeping Regime ($hDist < 2.2\text{ m}$):**
  - Eliminates the `atan2(0, 0)` yaw singularity that would otherwise spin the vehicle near target (e.g., `RTB Ship` from spawn):
    $$c_\psi = \text{clamp}(-0.22\,r,\ -1,\ +1)$$
  - Holonomic XY hold against ocean current:
    $$c_u = \text{clamp}(0.95(\text{clamp}(0.75\,e_{\text{fwd}}, -1.1, 1.1) - u),\ -1,\ +1)$$
    $$c_v = \text{clamp}(0.95(\text{clamp}(0.75\,e_{\text{right}}, -1.1, 1.1) - v),\ -1,\ +1)$$
- **Vertical Cascade Loop**:
  $$v_{y,\text{des}} = \text{clamp}(0.75\,\Delta y,\ -1.8,\ +1.8), \qquad c_w = \text{clamp}(0.90(v_{y,\text{des}} - v_y),\ -1,\ +1)$$

The same damped cascade yaw-rate law is used in **Target Focus Mode** (facing the fish) and **Ghost-Net Avoidance**.

### 6.3 Goal-Aware Oriented Ghost-Net Avoidance
Each net defines an oriented local frame `(lx, lz)` rotated by `rotY` (`cosN, sinN`):
- `lx` runs along the net width (`[-W/2, +W/2]`); `lz` is normal to the mesh plane.
- Proximity risk percentage ramps linearly from `0%` at `8.5 m` to `100%` at `≤ 1.2 m`.
- Avoidance activates **only** when the net is non-collapsed, the ROV is inside the danger envelope (`|lx| < W/2 + 3.2`, `|dy| < H/2 + 2.8`, `|lz| < 6.8`), and the active target is **not** already on the same clear side (`goalLz * lz > 0 && |goalLz| > 0.7|lz|`).
- Escape edge selection (`edgeSign`) chooses the target's edge whenever `|lx| < 0.65(W/2)` to eliminate side-flipping across `lx = 0`, zeros opposing `ctrl.sway`, cruises smoothly around at `1.65 m/s` aligned to the escape heading, and blends vertical velocity toward `computeNetClearanceY(strategy, netCenterY, seabedY)`.

---

## 7. Underwater Optics, Perception & Sonar

### 7.1 Visibility Range & Dynamic Fog
From `computeOpticalVisibility(NTU, depthM, lightsOn)` (guarded against `NaN`/`Infinity`):
$$V_{\text{opt}} = \text{clamp}\big(48 - 1.55\,\text{NTU} - 0.22\,d + 14\,\mathbb{1}_{\text{lights}},\ 10,\ 54\big)\text{ m}$$
Exponential fog (`THREE.FogExp2`) shifts color and density continuously from clear coastal cyan toward turbid green-slate and abyssal blue based on local `turbidityNTU` and depth. In full-screen **Nose Cam** mode, fog color warms toward sunlit coastal turquoise (`0x0c728d`) and the ocean surface underside softens (`uAlphaScale = 0.42`) to blend naturally with the haze.

### 7.2 Ocean Surface Shader & Perturbed Snell's Window
A `240 m × 240 m` (`64×64`) downward-facing plane evaluates the exact Airy wave sum in GLSL and computes the perturbed water-surface normal `surfNormal = normalize(-vSlope.x, 1.0, -vSlope.y)`:
- Snell window factor: `snell = smoothstep(0.26, 0.72, max(0, viewDir.y - dot(vSlope, viewDir.xz) * 0.35))`
- Combines zenith sky glow, directional sun bloom (`pow(..., 18.0)`), shimmer ripple, slope specular highlight, and radial distance fade (`smoothstep(20, 74, distXZ)`).

### 7.3 Honest Optical Detection & Out-of-FOV Forgetting
- **Single-Pass Frustum Cache**: Every frame updates world positions and tests both the main camera frustum (`dist ∈ (1.2, V_opt]`) and nose camera frustum (`dist ∈ (1.0, V_opt]`) once per trackable into pre-allocated typed arrays.
- **Sequential 2.0 s Scan Lock**: Only the closest unconfirmed visible target (sticking to the current `activeScanId` while visible) advances its scan bar at `rawDt / 2.0`.
- **Memory Purge**: Leaving the frustum or visibility range immediately resets `detected = false`, clears `scanProgressById`, and hides the screen-space box. Returning triggers a fresh scan. Permanent discoveries persist only in `discoveredIds` (mission log & Threat Heap).
- **Confidence Formula**: `clamp(0.96 - 0.008 * distM, 0.55, 0.99)`.
- **Multibeam Polar Sonar**: Sweeps `360°` at `1.45 rad/s` across a `42 m` horizontal detection range (`sonarContacts` capped to 24 nearest blips per telemetry push).

---

## 8. Biological, Debris & Plume Kinematics

### 8.1 Fish Schools & Baitball
- **64 Instanced Boid Fish**: Partitioned across 4 quadrant centers (`16` per quadrant) with gentle harmonic patrol drift, swirl perturbation, velocity clamping (`[0.85, 2.2] m/s`), and camera repulsion inside `7.0 m`.
- **460-Fish Silvery Baitball**: Single-draw-call `InstancedMesh` arranged along a golden-angle curved mid-water ribbon sweeping ahead of the ROV.

### 8.2 Measurable Fish Health Classifier (`classifyFishKinematics`)
Each articulated hero fish appends instantaneous speed to a rolling window (sampled every `0.25 s`, max `24` samples = `6 s`). Given mean speed $\bar{v}$, variance $\sigma_v^2$, and mean step delta $\overline{|\Delta v|}$:
$$\text{jitterScore} = \min\!\big(100,\ 55\,\overline{|\Delta v|} + 32\,\sigma_v^2\big)$$
- **`LETHARGIC`**: $\bar{v} < 0.78\text{ m/s}$ and `jitterScore < 38`
- **`ERRATIC / STRESSED`**: `jitterScore >= 40` or $\sigma_v^2 \ge 0.95$
- **`HEALTHY SWIMMING`**: otherwise
- **Lesion Damage Flag**: `INJURED / LESION DETECTED` when `lesionScore >= 30%`.

### 8.3 Rare Species & Debris Dynamics
- Rare species follow elliptical/orbital tracks with distinct articulation (labored asymmetric twitching for entangled `RARE-TURTLE-02`, smooth swimming strokes for healthy `RARE-TURTLE-01`, undulating caudal tail for `RARE-SHARK-01`). Any ROV distance `< 5.5 m` raises a standoff alert.
- Ghost-net vertices deform dynamically scaled by local current + Airy wave orbital speed (`flowStrength = min(2.2, 0.72 + 1.4||v_c + v_wave||)`).
- Grounded macro-plastic breathes/rocks in bottom surge without detaching, while pelagic plastic drifts gently and rotates.

---

## 9. Core Data Structures & Algorithmic Complexity

| Structure / Cache | Implementation | Key Operations & Complexity | Purpose |
| --- | --- | --- | --- |
| **`ThreatPriorityHeap`** | Binary Max-Heap + `Map<id, idx>` | `peek`, `has`, `getById`: **$O(1)$** · `upsert`, `extractMax`: **$O(\log n)$** | Priority triage keeping highest-risk P1 threats at apex |
| **`CircularTelemetryBuffer`** | Fixed ring buffer (capacity `200`) | `enqueue`, `dequeue`, `size`: **$O(1)$** · `flushAll`: **$O(k)$** | Bounded offline queue during comms blackout; FIFO overwrite when full |
| **`PathBacktrackStack`** | LIFO circular ring buffer (capacity `180`, spacing `1.8 m`) | `pushIfMoved`, `pop`, `peek`: **$O(1)$** · `copyToFloat32`: **$O(n)$** | Ghost-net reverse backtracking without `Array.shift()` overhead |
| **`VesselRegistry`** | Hash table (`Map<MMSI, VesselRecord>`) | `register`, `lookup`, `update`: **$O(1)$** | Instant MMSI / AIS vessel identification |
| **Wave Precompute Cache** | `WeakMap<WaveComponent[], PrecomputedWave[]>` | Cache hit: **$O(1)$** · Wave evaluation: **$O(W)$** ($W \le 4$) | Avoids recomputing $k$, $\omega$, $\cos\alpha$, $\sin\alpha$ at 120 Hz |
| **Entity Lookup & FOV Cache** | `heroFishById`, `rareById`, typed arrays | Lookup: **$O(1)$** · Frame scan: **$O(T)$** single pass | Eliminates nested $O(T^2)$ searches and GC allocations |

---

## 10. Optional Server-Side AI Integration

While the core simulator runs **100% locally at zero cost**, `server.ts` provides two optional decision-support proxy routes when `GEMINI_API_KEY` is configured:
- **`POST /api/ai/triage`** (`gemini-decision-2`, Decisions API): Returns calibrated yes/no dispatch probability (`requires_immediate_dispatch`), action classification (`recommended_action`), and a 5-level ecological severity rubric score (`0–4`).
- **`POST /api/ai/analyze`** (`gemini-4-carbon`, Interactions API, `thinking_level: "high"`): Evaluates live telemetry snapshots and operator questions to produce structured risk assessments and tactical plans.

---

## 11. Automated Verification Suite (`src/simulation.test.ts`)

All **20 unit tests** execute via `npx tsx --test src/simulation.test.ts`:
1. `ThreatPriorityHeap` max-heap ordering, monotonic upsert preserving `dispatched`, and 2000-node stress sorting.
2. `CircularTelemetryBuffer` bounded capacity, FIFO overwrite, and ordered flush.
3. `PathBacktrackStack` spatial spacing, LIFO pop, and `O(1)` wrap-around with `copyToFloat32`.
4. `VesselRegistry` `O(1)` MMSI lookup.
5. `oceanField` chemistry consistency (oil/turbidity/DO gradients), optical visibility boost, and skimmer extraction decay.
6. `stepRovPhysics` forward surge, positive tether tension, seabed soft collision, and thruster actuator lag.
7. `classifyFishKinematics` differentiation across healthy, lethargic, and erratic velocity windows.
8. `computeNetClearanceY` across `under`, `over`, and `adaptive` seabed-margin branches.
9. Airy wave analytical slope vs. finite difference, exponential depth attenuation, **incompressibility ($\nabla \cdot \mathbf{v} = 0$)**, **irrotationality ($\nabla \times \mathbf{v} = 0$)**, and local acceleration $\mathbf{a} = \partial\mathbf{v}/\partial t$.
10. Hydrophone SPL peak alignment with real 3D trawler coordinates and `NaN` visibility guard.
11. `DepthController` PID stability, zero-`dt` guard, surface parking, and **`30 Hz` vs `60 Hz` frame-rate invariance**.
12. 4-corner Archimedes immersion equilibrium ($1/(1+b_{\text{eff}})$) and metacentric attitude stability under moderate waves.
13. Depth-dependent wave orbital coupling (shallow vs. deep swell motion).
14. `computeSteeringToTarget` large-turn overshoot (`< 6°`), heading wobble after settling (`< 5°`), and **`RTB` from spawn** arrival (`< 8 s`, lateral drift `< 0.9 m`, zero spinning).

---

## 12. Modeling Simplifications & Research Limitations

To maintain transparent scientific rigor (e.g., for PhD/ANRF proposals):
- **Hydrodynamic Coupling**: Uses diagonal added-mass and drag matrices without off-diagonal Coriolis/centripetal cross-terms ($\mathbf{C}(\boldsymbol{\nu})\boldsymbol{\nu}$), which are small at BlueROV2 operating speeds (`< 2 m/s`).
- **Tether Mechanics**: Modeled as a lumped quasi-static catenary tension + elastic stretch restoring vector beyond `92 m` rather than a full multi-segment finite-element cable solver.
- **Wave Theory**: Linear deep-water Airy superposition (no wave breaking, shallow-water shoaling, or nonlinear Stokes drift).
- **Water Optics & Sonar**: Empirical linear turbidity attenuation (`computeOpticalVisibility`) and geometric frustum/polar range checks rather than full radiative-transfer ray tracing or acoustic multipath propagation.
- **Plume Dispersion**: Analytic Gaussian plume column scaling smoothly during extraction rather than a 3D CFD advection-diffusion Navier-Stokes solver.
