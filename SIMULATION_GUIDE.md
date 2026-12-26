# AEGIS Ocean Sentinel 3D — Simulation User & Operations Guide

> **Research & Decision-Support Notice:** All physics, hydrodynamic states, ocean chemistry fields, sonar/optical detections, and optional AI analyses in this application are **simulated** for research prototyping, training, and decision support. Outputs do not constitute legal or regulatory proof. The core 3D simulation, physics engine, optics, autonomy, telemetry, and report exports run **100% locally in the browser** with no paid API keys required.

---

## 1. Quick Start

### Prerequisites
- Node.js (v20+ recommended) and `npm`.
- A modern desktop browser with WebGL2 support (Chrome, Edge, Firefox, or Safari).

### Commands

| Purpose | Command | Notes |
| --- | --- | --- |
| Start development server | `npm run dev` | Runs Express + Vite middleware at `http://localhost:3000` |
| Type-check codebase | `npm run lint` | Runs `tsc --noEmit` |
| Production build | `npm run build` | Outputs minified SPA bundle into `dist/` |
| Start production server | `npm start` | Runs `node server.ts` serving `dist/` and `/api/*` |
| Run physics & algorithm tests | `npx tsx --test src/simulation.test.ts` | Executes all 20 automated `node:test` unit tests |

### Optional Environment Variables
Copy `.env.example` to `.env` if you want to enable the optional server-side **AI Decision Ops** tab (`/api/ai/triage` and `/api/ai/analyze`). Without `GEMINI_API_KEY`, the entire 3D simulator, sensor suite, autonomous modes, threat heap, backtracking, and CSV/JSON export operate normally.

---

## 2. Screen Layout & HUD Overview

The viewport is organized into four clean zones so the underwater 3D world remains unobstructed:

1. **Top Telemetry Strip**
   - Live indicators: `REC`, Depth `D` (m), Speed `SPD` (kts), Water Temperature `TMP` (°C), Heading `HDG` (`000°–359°`, `000°` = North / `-Z`), Battery `BAT` (%), Tether Tension `TTH` (N), and `FPS`.
   - Quick switchers: **Camera Mode** (`Chase` / `Orbit` / `Nose`), **Graphics Preset** (`Perf` / `Balanced` / `Ultra`), **Comms Link** toggle (`ONLINE` / `OFFLINE` blackout buffer test), and **Export** buttons (`CSV` / `JSON`).
2. **Center 3D Viewport**
   - Live WebGL2 ocean environment with dynamic volumetric sun shafts, Snell's window, animated seabed caustics, ROV headlights, rising oil plume, billowing ghost nets, schooling fish, baitball murmuration, macro-plastic, benthic waste, coral clusters, and kelp.
   - Real-time **screen-space optical reticles** appear **only** for targets currently inside the active camera's field of view (FOV) and optical visibility range:
     - **Pulsing Cyan (`SCANNING… XX%`)**: sequential 2.0-second optical survey confirmation in progress.
     - **Red**: Critical hazards (`OIL-PLUME-01`, `NET-ALPHA`, `NET-BRAVO`, or injured fish lesions).
     - **Gold**: Protected rare species (Sea Turtles, Reef Shark, Seahorse).
     - **Yellow**: Macro-plastic and undecomposable benthic waste.
     - **Green**: Healthy fish specimens and protected reef coral.
   - Injured or healthy tracked fish reticles display a **Focus** button directly beneath the box to enter autonomous Target Focus Mode.
   - A **Hide Dock** button in the top-right collapses the control dock for unobstructed observation.
3. **Right Control Dock**
   - **ROV Nose Cam (PiP)**: Independent live dome camera feed rendered via WebGL scissor test with its own FOV lock (`OPTICAL LOCK` or live `OIL ppm`), `VIS XXm` visibility readout, and `1.0x–3.0x` **Zoom** slider. Automatically displays `"Nose Cam active on main view"` when full-screen `Nose` mode is selected.
   - **Autonomy Mode**: `Manual`, `Auto Patrol`, `Auto Survey`, `RTB Ship`.
   - **Actuators & Mission Actions**: `Lights ON/OFF`, `Skimmer`, `Collect Water Sample`, `Backtrack (N)`, `Reset`.
   - **Depth Control (PID)**: `Hold ON/OFF`, **Target Depth** slider (`0 m` to `seabed - 1.5 m`), live `Now` & `Flr` (seabed depth) readouts, nudge buttons (`-2m`, `-0.5`, `Lock`, `+0.5`, `+2m`), depth presets (`Surf`, `5m`, `15m`, `Floor-3`).
   - **Environment & Safety**: **Sea State** (`Calm`, `Mod`, `Swell`), **Net Strategy** (`Under`, `Over`, `Adapt`), and **Ballast Trim** (`-1.0` heavy to `+1.0` buoyant).
   - **Compact Live Readouts**: `pH`, `DO` (mg/L), `Turb` (NTU), `Oil` (ppm), `Subm` (% hull submerged), `Orbital` (wave orbital speed, m/s), `Net B` (buoyancy minus weight, N), and `Extr` (oil extracted, L).
4. **Bottom Operations Drawer (Expandable)**
   - Six tabs: **Objectives (X/7)**, **Threat Heap**, **Vessels (3)**, **Marine Life**, **Sonar & Map**, and **AI Decision Ops**.

---

## 3. Controls & Keyboard Shortcuts

| Input | Action | Notes |
| --- | --- | --- |
| `W` / `Arrow Up` | Surge forward (`-Z` body axis) | Manual mode |
| `S` / `Arrow Down` | Surge reverse (`+Z` body axis) | Manual mode |
| `A` / `Arrow Left` | Yaw left (counter-clockwise) | Manual mode |
| `D` / `Arrow Right` | Yaw right (clockwise) | Manual mode |
| `Z` | Sway left (strafe) | Manual mode |
| `C` | Sway right (strafe) | Manual mode |
| `E` | Shallower / heave up | Adjusts PID Target Depth (`-3.6 m/s`) when Hold ON; direct thruster heave when Hold OFF |
| `Q` | Deeper / heave down | Adjusts PID Target Depth (`+3.6 m/s`) when Hold ON; direct thruster heave when Hold OFF |
| `Space` | Toggle dual LED spotlights | Boosts optical visibility range by `+14 m` |
| `1` | Switch to **Chase** camera | 3/4 rear-starboard exponentially damped follow camera |
| `2` | Switch to **Orbit** camera | Unlocks mouse drag/scroll `OrbitControls` around ROV |
| `3` | Switch to **Nose** camera | Full-screen ROV acrylic dome camera (uses Zoom slider) |
| **Mouse Click on Fish** | Engage **Target Focus Mode** | Available in `Chase` and `Nose` views via 3D raycasting onto hero fish |
| **Mouse Drag / Scroll** | Rotate / Zoom Orbit view | Active only in `Orbit` mode (`2`) |

> **Note:** Keyboard shortcuts are automatically ignored while typing in input fields or text areas (such as MMSI search or the AI prompt box).

---

## 4. 3D Arena Layout & Environmental Assets

The simulation operates inside a **160 m × 160 m** outer restricted sector (playable ROV envelope: **`[-74, +74]` m** in X and Z, depth `0 m` to `-50 m`), anchored to coastal reference coordinates **36.79820°N, 121.92450°W** (Monterey Canyon / Pacific Marine Sanctuary style).

### Key Vessels & Static/Dynamic Hazards

| ID / Entity | World Position `(x, y, z)` | Quadrant | Description |
| --- | --- | --- | --- |
| **RV AEGIS Horizon** (Mothership) | `(0, wave, -2)` | Center-N | Research support ship (`MMSI 367104820`, AIS ON); tether anchor stern A-frame |
| **ROV AEGIS-01** (Spawn) | `(0, -11.5, 4)`, `yaw = 0.32 rad` (`342°`) | Center | Starting position with Depth Hold ON at `11.5 m` |
| **Unknown Trawler [DARK]** | `(-32, wave, -28)` | NW | Poaching trawler (`MMSI 412990114`, **AIS OFF**), containment boom, high acoustic signature |
| **MV Pacific Meridian** | `(36, wave, -26)` | NE | Cargo carrier (`MMSI 538008291`, AIS ON), nominal transit |
| **`OIL-PLUME-01`** | `(-20, -12, 18)` | SW | Subsea pipeline flange leak (`1200 L` initial crude), rising oil/bubble column & surface iridescent slick (`r = 12.5 m`) |
| **`NET-ALPHA`** | `(-26, -12, -22)`, `rotY = 0.55 rad` | NW | Suspended illegal drop-net (`14 m × 22 m`); **active obstacle barrier** |
| **`NET-BRAVO`** | `(28, floor+1.4, 24)`, `rotY = -0.42 rad` | SE | Collapsed benthic ghost-net mound (`12 m × 4 m`) |

### Balanced Quadrant Distribution (Anti-Clustering)
To support realistic full-arena surveys, debris and habitats are distributed symmetrically across all four quadrants (NW, NE, SW, SE):
- **Undecomposable Benthic Waste (`WASTE-01` to `WASTE-08`)**: 2 per quadrant (1 rusted metal drum + 1 sunken rubber tire each).
- **Macro-Plastic Debris (`PLASTIC-01` to `PLASTIC-12`)**: 3 per quadrant (mix of mid-water drifting and seabed-grounded PET bottles, carrier bags, clamshell trays, and polymer film scraps).
- **Benthic Turf Algae Mounds**: 4 per quadrant (16 total).
- **Protected Reef Coral Clusters (`PLANT-CORAL-01` to `PLANT-CORAL-08`)**: 2 per quadrant (8 total).
- **Schooling Fish (Boids)**: 64 instanced fish split evenly across 4 quadrant centers (16 per quadrant), plus a **460-fish** cohesive mid-water silvery baitball ribbon.
- **Kelp Forest**: 72 shader-swaying kelp blades clustered across the protected SE reef (`x ≈ 29, z ≈ 24`).

### Tracked Hero Fish Specimens (`FISH-01` to `FISH-06`)

| ID | Species | Spawn `(x, y, z)` | Kinematic Profile | Lesion Score |
| --- | --- | --- | --- | --- |
| `FISH-01` | Pacific Rockfish | `(16, -11, -18)` | Healthy | `4%` |
| `FISH-02` | Kelp Bass | `(22, -13, 18)` | Healthy | `6%` |
| `FISH-03` | Yellowtail Amberjack | `(-12, -12, -14)` | **Erratic / Stressed** | `68%` (Injured) |
| `FISH-04` | Lingcod Specimen | `(-20, -15, 16)` | **Lethargic** | `76%` (Injured) |
| `FISH-05` | Blue Mackerel | `(-16, -12, 30)` | Healthy | `3%` |
| `FISH-06` | Vermilion Rockfish | `(26, -14, -10)` | **Erratic / Stressed** | `54%` (Injured) |

### Protected Rare Species (`RARE-*`)

| ID | Species & Status | Orbit Center `(x, y, z)` | Orbit Radius |
| --- | --- | --- | --- |
| `RARE-TURTLE-01` | Green Sea Turtle (Healthy) | `(24, -14, 18)` | `9.0 m` |
| `RARE-TURTLE-02` | Hawksbill Turtle (**Entangled in Net**) | `(-23, -13, -19)` | `0.28 m` |
| `RARE-SHARK-01` | White-Tip Reef Shark | `(28, -15, -20)` | `12.0 m` |
| `RARE-SEAHORSE-01` | Protected Pacific Seahorse | `(-26, floor+3.8, 26)` | `1.2 m` |

---

## 5. Depth Control vs. Ballast Trim (How to Use Correctly)

The simulator intentionally separates **active depth control** from **static buoyancy trim**:

1. **Target Depth (Depth Control PID)** — Use this whenever you want the ROV to move to and hold a specific depth:
   - Drag the **Target Depth** slider (`0.0 m` to `seabed - 1.5 m`).
   - Use quick nudges (`-2m`, `-0.5`, `+0.5`, `+2m`) or press **`Lock`** to freeze at the current depth.
   - Use presets: **`Surf`** (`0 m`, floats naturally on waves), **`5m`**, **`15m`**, or **`Floor-3`** (3 m above local seabed).
   - Toggle **`Hold ON / OFF`**: When OFF, vertical thrusters obey manual `Q/E` heave only and the ROV floats/sinks according to its physical buoyancy.
2. **Ballast Trim (`-1.0` to `+1.0`)** — Represents physical syntactic foam / lead weight calibration:
   - `0.0` (default): Standard `+2.5%` positive syntactic-foam reserve buoyancy (`+3.6 N` upward failsafe).
   - `+1.0`: Strongly positively buoyant (`+8.0%` reserve). Useful for testing surface-piercing wave equilibrium and float-on-power-loss.
   - `-1.0`: Negatively buoyant (`-3.0%` reserve). The ROV sinks passively if Depth Hold is OFF.

---

## 6. Autonomy Modes & Ghost-Net Safety

All autonomous modes use a critically damped cascade steering controller with holonomic sway current rejection and close-range station-keeping:

- **Manual**: Full pilot control over surge, sway, yaw, lights, skimmer, and PID target depth.
- **Auto Patrol**: Loops through 5 hazard-oriented waypoints visiting the oil plume perimeter, `NET-ALPHA` overlook, SW benthic waste zone, SE protected coral reef, and NE pelagic corridor. Automatically engages the ventral oil skimmer when inside `10.5 m` of `OIL-PLUME-01` (with `> 5 L` remaining) and disengages cleanly upon exiting.
- **Auto Survey**: Executes a distinct 8-waypoint **4-quadrant lawnmower sweep** covering the wider sector at mid-water survey altitudes (`-13 m` to `-17 m`) without auto-engaging the skimmer.
- **RTB Ship (Return to Base)**: Navigates smoothly to the Mothership tether recovery zone at `(0, -4.5, 3.5)`, avoids any intervening suspended ghost net, holds heading steadily near the target without spinning, and transitions back to **Manual** with status `"Returned to Mothership tether zone"` once within `3.0 m`.
- **Target Focus Mode** (triggered by clicking a fish or pressing **`Focus`**): Orbits the selected fish specimen at a `4.8 m` radius (`+0.5 m` offset) while keeping the ROV nose continuously pointed at the specimen for close-range lesion and kinematic analysis.
- **Stack Backtracking (`Backtrack (N)`)**: Pops safe 3D breadcrumbs recorded in the LIFO circular stack (spaced every `1.8 m` while moving faster than `0.15 m/s`, up to 180 points) and reverses cleanly out of hazard zones. The cyan 3D trail line visualizes the recorded path.

### Ghost-Net Clearance Strategies (`Under` / `Over` / `Adapt`)
When an autonomous mode approaches an active suspended net (`NET-ALPHA`):
- **`Under`**: Commands vertical clearance beneath the net bottom (`max(seabedY + 2.4, netCenterY - 9.5)`).
- **`Over`**: Commands vertical clearance above the net headline (`min(-2.8, netCenterY + 10.5)`).
- **`Adapt` (Default)**: Chooses **under** when at least `3.0 m` of safe seabed margin exists beneath the net (`(netCenterY - 9.0) - (seabedY + 2.0) >= 3.0`), otherwise routes **over**.
- **Goal-Aware Edge Avoidance**: Selects the lateral edge toward the active navigation goal (preventing side-flipping near the net center) and releases automatically once on the same clear side as the goal. A soft physical barrier prevents the ROV from ever clipping straight through `NET-ALPHA`.

---

## 7. Realistic Optical Survey & "Out-of-FOV Forgetting"

To emulate real underwater computer-vision surveys rather than omniscient map markers:
- **Sequential 2.0 s Scan Lock**: Each newly visible target enters a single-channel optical confirmation progress bar (`0% → 100%` over `2.0 s`). Only the active target completes at a time, giving realistic sequential survey pacing.
- **Visibility-Bounded Detection**: Targets must be within the live turbidity- and depth-degraded optical visibility range (`10 m–54 m`, boosted `+14 m` when LED lights are ON).
- **Immediate Out-of-FOV Forgetting**: Whenever a target leaves the camera frustum or moves beyond visibility range, its **live lock is purged immediately** and its reticle disappears. Returning the camera to the target triggers a fresh `0% → 100%` re-scan.
- **Persistent Mission Archive**: Once discovered, a target stays logged in the mission objective counts and **Threat Priority Heap** (first-ever discoveries and priority anomalies) even after leaving live view.
- **Independent PiP Nose Cam**: The nose camera performs its own frustum check, 2.0 s scan, and FOV purge independently of the main viewport camera.

---

## 8. Step-by-Step Mission Walkthrough (All 7 Objectives)

1. **Oil Spill Detection & Extraction (`≥ 80 L`)**
   - Pilot to the SW plume at `(-20, -12, 18)` (or engage **Auto Patrol**).
   - Enable **Skimmer** while within `currentRadius + 4.5 m` of the plume center (`65 L/s` extraction rate; glow intensifies when actively skimming).
2. **Ghost Net & Backtrack Clearance**
   - Approach and hold `NET-ALPHA` (`-26, -12, -22`) or `NET-BRAVO` (`28, floor, 24`) in view until the 2.0 s scan confirms it.
   - Move at least `1.8 m` so breadcrumbs appear, then click **`Backtrack (N)`**.
3. **Fish Body Lesion Analysis**
   - Bring an injured fish (`FISH-03`, `FISH-04`, or `FISH-06`) into the **Nose Cam** view and complete its scan (or focus it via **Focus**).
4. **Focused Fish Health Observer**
   - Click any hero fish in the 3D scene, click **`Focus`** on its reticle, or select it from the **Marine Life** tab.
5. **Rare Species GPS Tracker (`≥ 2 logged`)**
   - Keep at least two rare species (`RARE-TURTLE-01`, `RARE-TURTLE-02`, `RARE-SHARK-01`, `RARE-SEAHORSE-01`) in camera view for `2.0 s` each. Maintain **`≥ 5.5 m` standoff** to avoid wildlife disturbance warnings.
6. **Waste vs. Protected Habitat Map**
   - Scan at least **1 macro-plastic**, **1 undecomposable benthic waste item**, and **1 protected coral cluster**.
7. **Spatial Water Quality Sample (`≥ 1 sample`)**
   - Click **`Collect Water Sample`** anywhere in the arena (try both inside the oil plume and near the SE reef to compare pH, DO, turbidity, and oil ppm). A glowing cyan 3D buoy marker is dropped at the sampling point.

---

## 9. Bottom Drawer Tabs Reference

- **Objectives (X/7)**: Live progress bars and completion state for all 7 mission goals.
- **Threat Heap**: SVG binary max-heap tree showing up to the top 7 nodes (`APEX` = highest priority score `0–100`) plus a list with **`Dispatch Response`** buttons.
- **Vessels (3)**: `O(1)` MMSI-keyed vessel registry with live search by MMSI or name, AIS status, heading, speed, risk score, and history log.
- **Marine Life**: Rolling kinematic health telemetry for `FISH-01`–`FISH-06` (speed, variance, jitter, lesion %, status, Focus toggle) and GPS records for all 4 rare species with live standoff violation badges.
- **Sonar & Map**: Sweeping 2D polar multibeam sonar display (`42 m` range, `1.45 rad/s` scan) and top-down sector minimap plotting ROV, vessels, oil plume, nets, rare species, and water samples.
- **AI Decision Ops (Optional)**: Cloud-backed tactical evaluation endpoints (`/api/ai/triage` using calibrated decisions and `/api/ai/analyze` for deeper mission commentary) when `GEMINI_API_KEY` is configured server-side.

---

## 10. Comms Blackout Testing & Report Exports

### Testing Offline Telemetry Buffering
1. Click **`ONLINE`** in the top-right bar to switch to **`OFFLINE` (COMMS BLACKOUT)**.
2. Newly confirmed hazards and anomalies are queued into the **200-packet bounded Circular Queue** (`FIFO`; oldest packet overwritten cleanly if full).
3. Click **`OFFLINE`** again to restore communications. All queued alerts automatically flush in order into the **Threat Priority Heap** with a status confirmation message.

### Exporting Data (`CSV` / `JSON`)
Click **`CSV`** or **`JSON`** in the top bar to download `aegis-mission-report.{csv|json}` containing:
- Full hydrostatic snapshot (depth, target depth, seabed depth, sea state, wave height, orbital speed, net buoyancy, submerged %, trim, tether tension, battery, extracted oil).
- Current water chemistry reading (`pH`, `DO`, `turbidity`, `temperature`, `salinity`, `oilPpm`, `hydrophoneDb`, `currentSpeedMs`).
- All 7 mission objectives, Threat Heap nodes, detected rare species with GPS, collected water samples, and vessel registry records.

---

## 11. Graphics Presets & Troubleshooting

| Preset | Pixel Ratio | Shadows | Marine Snow Particles | Notes |
| --- | --- | --- | --- | --- |
| **Perf** | `1×` | Off | `180` | Auto-selected on software WebGL (e.g., headless Chromium/SwiftShader) |
| **Balanced** | `min(DPR, 1.5)` | `PCFSoftShadowMap` (real GPU) | `380` | Default on hardware GPUs |
| **Ultra** | `min(DPR, 2.0)` | `PCFSoftShadowMap` (real GPU) | `650` | Highest visual fidelity |

### Common Issues
- **ROV drifts up or down when Depth Hold is OFF:** Normal physical behavior — default ballast trim gives `+2.5%` positive reserve buoyancy (`+3.6 N`). Set **Depth Hold ON** or adjust **Ballast Trim** closer to neutral/negative.
- **Backtrack button says stack empty:** Move the ROV at least `1.8 m` (speed `> 0.15 m/s`) first so safe waypoints are recorded.
- **Targets disappear from HUD when turning:** Intentional — out-of-FOV forgetting clears live optical locks when objects leave the camera view or exceed visibility range.
- **AI Decision Ops reports `GEMINI_API_KEY is not configured`:** Expected in zero-budget / offline deployments. All core physics, autonomy, sensing, and exports continue operating fully offline.
- **Low frame rate in software WebGL / VM environments:** Keep Graphics Preset on **`Perf`**; the simulator automatically engages `afterDraw()` pacing on SwiftShader/llvmpipe/softpipe renderers while maintaining fixed `120 Hz` physics substeps.
