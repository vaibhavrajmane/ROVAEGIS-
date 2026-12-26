import {
  ARENA_HALF_SIZE,
  GRAVITY_MPS2,
  SEA_STATE_WAVES,
  getSeabedHeight,
  sampleOceanCurrent,
  sampleWaveHeight,
  sampleWaveKinematics,
  type WaveKinematics,
} from './oceanField';
import type { FishHealthStatus, NetStrategy, Vec3, WaveComponent } from './types';

/**
 * Physical parameters for the AEGIS BlueROV2-Heavy-class frame in SI units.
 * Coordinate convention (Three.js right-handed, Y-up, y = 0 mean sea level):
 * - Body axes: -Z forward (surge), +X right (sway), +Y up (heave).
 * - Euler 'YXZ': +yaw turns left, +pitch nose up, +roll right side up.
 */
export const ROV_PARAMS = {
  massKg: 14.5,
  lengthM: 1.48,
  widthM: 1.12,
  heightM: 0.7,
  reserveBuoyancy: 0.025, // +2.5% syntactic foam excess buoyancy (positive failsafe)
  trimBuoyancySpan: 0.055, // static ballast trim adjustment range (-1..+1)
  bgMeters: 0.045, // metacentric height BG (CB above CG)
  addedMass: { u: 6.8, v: 15.2, w: 18.4, rx: 0.35, ry: 0.42, rz: 0.28 },
  linDrag: { u: 4.5, v: 7.2, w: 6.4, rx: 0.22, ry: 0.24, rz: 0.22 },
  quadDrag: { u: 16.5, v: 22.8, w: 34.0, rx: 1.9, ry: 2.2, rz: 1.9 },
  inertia: { roll: 0.42, pitch: 0.54, yaw: 0.62 },
  surfaceDamping: 1.35, // extra roll/pitch damping while piercing the air-sea interface
  maxThrust: { surge: 85, sway: 70, heave: 95, yaw: 18 }, // N, N, N, N·m
  thrusterTauSec: 0.15, // first-order thruster lag time constant, s
  fixedSubstepSec: 1 / 120,
};

export interface RovThrusterLagState {
  surge: number;
  sway: number;
  heave: number;
  yaw: number;
}

export interface RovPhysicsState {
  pos: Vec3;
  vel: Vec3;
  yaw: number; // radians, 0 faces -Z
  yawVel: number;
  pitch: number; // radians, +pitch nose up
  pitchVel?: number;
  roll: number; // radians, +roll right side up
  rollVel?: number;
  buoyancyTrim: number; // -1 (negative/heavy) to +1 (positive/buoyant)
  tetherTensionN: number;
  batteryPct: number;
  thrusterSpin: number;
  thrustLag?: RovThrusterLagState;
  submergedFraction?: number; // 0..1 hull immersion
  waveHeightM?: number;
  waveOrbitalMs?: number;
  netBuoyancyN?: number;
  substepAcc?: number;
}

export function createInitialRovState(pos: Vec3 = { x: 0, y: -11.5, z: 4 }, yaw = 0.32): RovPhysicsState {
  return {
    pos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    yaw,
    yawVel: 0,
    pitch: 0,
    pitchVel: 0,
    roll: 0,
    rollVel: 0,
    buoyancyTrim: 0,
    tetherTensionN: 18,
    batteryPct: 98.4,
    thrusterSpin: 0,
    thrustLag: { surge: 0, sway: 0, heave: 0, yaw: 0 },
    submergedFraction: 1,
    waveHeightM: 0,
    waveOrbitalMs: 0,
    netBuoyancyN: ROV_PARAMS.massKg * GRAVITY_MPS2 * ROV_PARAMS.reserveBuoyancy,
    substepAcc: 0,
  };
}

export interface RovControlInput {
  surge: number; // -1..+1 forward/back
  sway: number; // -1..+1 strafe right/left
  heave: number; // -1..+1 rise/dive
  yawCmd: number; // -1..+1 turn left/right
  lightsOn: boolean;
  skimmerActive: boolean;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const hydroDrag = (v: number, lin: number, quad: number) => lin * v + quad * Math.abs(v) * v;
export const wrapAngleRad = (a: number): number => {
  if (!Number.isFinite(a)) return 0;
  const twoPi = Math.PI * 2;
  const out = (((a + Math.PI) % twoPi) + twoPi) % twoPi - Math.PI;
  return out === -Math.PI ? Math.PI : out;
};

/**
 * Rate-limited PID depth-hold controller (target depth in metres below MSL).
 * Safe against zero dt and features integral anti-windup + surface float band.
 */
export class DepthController {
  targetDepthM: number | null = null;
  private setpointM = 0;
  private integral = 0;
  private activeLast = false;
  kp = 0.85;
  ki = 0.1;
  kd = 1.25;
  maxRateMps = 1.4;

  reset(currentDepthM?: number): void {
    this.integral = 0;
    this.activeLast = currentDepthM !== undefined;
    if (currentDepthM !== undefined) {
      this.setpointM = Math.max(0, currentDepthM);
    }
  }

  computeHeave(state: RovPhysicsState, manualHeave: number, dt: number): number {
    if (this.targetDepthM === null) {
      this.activeLast = false;
      this.integral = 0;
      return clamp(manualHeave, -1, 1);
    }
    const depth = -state.pos.y;
    if (!this.activeLast) {
      this.setpointM = Math.max(0, depth);
      this.activeLast = true;
    }

    // Surface parking: let syntactic foam float the vehicle naturally on wave crests.
    if (this.targetDepthM < 0.2 && depth < 0.55) {
      this.integral = 0;
      this.setpointM = Math.max(0, depth);
      return 0;
    }

    const safeDt = Math.max(1e-6, dt);
    const rate = clamp((this.targetDepthM - this.setpointM) / safeDt, -this.maxRateMps, this.maxRateMps);
    this.setpointM += rate * safeDt;

    // err > 0 means too deep -> command positive heave (+Y up)
    const err = depth - this.setpointM;
    if (Math.abs(err) < 0.65) {
      this.integral = clamp(this.integral + this.ki * err * safeDt, -0.45, 0.45);
    } else {
      // Continuous-time anti-windup leak invariant to substep rate
      this.integral *= Math.exp(-4.8 * safeDt);
    }

    // Desired vertical velocity is -rate (positive rate = descending, negative vy)
    return clamp(this.kp * err + this.integral - this.kd * (state.vel.y + rate), -1, 1);
  }
}

const _tmpCurrent: Vec3 = { x: 0, y: 0, z: 0 };
const _tmpWaveKin: WaveKinematics = { vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 0 };

function stepRovSubstep(
  state: RovPhysicsState,
  input: RovControlInput,
  heaveCmd: number,
  mothershipPos: Vec3,
  waves: WaveComponent[],
  simTimeSec: number,
  dt: number
): void {
  const P = ROV_PARAMS;
  if (!state.thrustLag) {
    state.thrustLag = { surge: 0, sway: 0, heave: 0, yaw: 0 };
  }
  state.pitchVel = state.pitchVel ?? 0;
  state.rollVel = state.rollVel ?? 0;

  // 1. First-order thruster actuator lag
  const lagAlpha = 1 - Math.exp(-dt / P.thrusterTauSec);
  state.thrustLag.surge += (clamp(input.surge, -1, 1) - state.thrustLag.surge) * lagAlpha;
  state.thrustLag.sway += (clamp(input.sway, -1, 1) - state.thrustLag.sway) * lagAlpha;
  state.thrustLag.heave += (clamp(heaveCmd, -1, 1) - state.thrustLag.heave) * lagAlpha;
  state.thrustLag.yaw += (clamp(input.yawCmd, -1, 1) - state.thrustLag.yaw) * lagAlpha;

  // 2. Horizontal heading basis (-Z forward, +X right)
  const sinY = Math.sin(state.yaw);
  const cosY = Math.cos(state.yaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  // 3. Four-corner surface-piercing buoyancy (gives realistic wave bob, pitch, and roll)
  const effectiveReserve = P.reserveBuoyancy + clamp(state.buoyancyTrim, -1, 1) * P.trimBuoyancySpan;
  const fullBuoyancyN = P.massKg * GRAVITY_MPS2 * (1 + effectiveReserve);
  let totalBuoyancyN = 0;
  let pitchMoment = 0;
  let rollMoment = 0;
  let submergedFrac = 0;
  const sinP = Math.sin(state.pitch);
  const sinR = Math.sin(state.roll);

  for (const sFwd of [-1, 1]) {
    for (const sRight of [-1, 1]) {
      const bFwd = (sFwd * P.lengthM) * 0.5;
      const bRight = (sRight * P.widthM) * 0.5;
      const wx = state.pos.x + bFwd * fwdX + bRight * rightX;
      const wz = state.pos.z + bFwd * fwdZ + bRight * rightZ;
      // +pitch raises nose (bFwd > 0); +roll raises right side (bRight > 0)
      const cornerY = state.pos.y + bFwd * sinP + bRight * sinR;
      const eta = sampleWaveHeight(waves, wx, wz, simTimeSec);
      const frac = clamp((eta - (cornerY - P.heightM * 0.5)) / P.heightM, 0, 1);
      const cornerF = (fullBuoyancyN * 0.25) * frac;
      totalBuoyancyN += cornerF;
      submergedFrac += frac * 0.25;
      pitchMoment += bFwd * cornerF;
      rollMoment += bRight * cornerF;
    }
  }
  state.submergedFraction = submergedFrac;
  const localWaveY = sampleWaveHeight(waves, state.pos.x, state.pos.z, simTimeSec);
  state.waveHeightM = localWaveY;

  // 4. Ambient 3D ocean current + deep-water linear wave orbital velocity & acceleration
  sampleOceanCurrent(state.pos, simTimeSec, _tmpCurrent);
  sampleWaveKinematics(waves, state.pos.x, state.pos.y, state.pos.z, simTimeSec, _tmpWaveKin);
  state.waveOrbitalMs = Math.hypot(_tmpWaveKin.vx, _tmpWaveKin.vy, _tmpWaveKin.vz);

  const relVx = state.vel.x - (_tmpCurrent.x + _tmpWaveKin.vx) * submergedFrac;
  const relVy = state.vel.y - (_tmpCurrent.y + _tmpWaveKin.vy) * submergedFrac;
  const relVz = state.vel.z - (_tmpCurrent.z + _tmpWaveKin.vz) * submergedFrac;

  // Project relative velocity onto body surge (u) & sway (v)
  const u = relVx * fwdX + relVz * fwdZ;
  const v = relVx * rightX + relVz * rightZ;

  // Thrusters lose bite smoothly when breaking out of the water surface
  const thrusterEff = clamp((submergedFrac - 0.25) / 0.55, 0, 1);

  // 5. Tether catenary tension & restoring pull beyond comfortable working scope
  const tDx = mothershipPos.x - state.pos.x;
  const tDy = mothershipPos.y - state.pos.y;
  const tDz = mothershipPos.z - state.pos.z;
  const tetherStraightDist = Math.hypot(tDx, tDy, tDz);
  const maxComfortTether = 92;
  let tetherPullX = 0;
  let tetherPullY = 0;
  let tetherPullZ = 0;
  let elasticStretchN = 0;
  if (tetherStraightDist > maxComfortTether) {
    const excess = tetherStraightDist - maxComfortTether;
    elasticStretchN = Math.min(280, excess * 18.0);
    const inv = 1 / Math.max(0.001, tetherStraightDist);
    tetherPullX = tDx * inv * elasticStretchN * 0.28;
    tetherPullY = tDy * inv * elasticStretchN * 0.28;
    tetherPullZ = tDz * inv * elasticStretchN * 0.28;
  }
  const tetherU = tetherPullX * fwdX + tetherPullZ * fwdZ;
  const tetherV = tetherPullX * rightX + tetherPullZ * rightZ;

  // 6. Froude-Krylov wave pressure force + added-mass coupling (keeps near-neutral ROV moving with swell)
  const displacedMass = (fullBuoyancyN / GRAVITY_MPS2) * submergedFrac;
  const fkU = (_tmpWaveKin.ax * fwdX + _tmpWaveKin.az * fwdZ) * (displacedMass + P.addedMass.u * submergedFrac);
  const fkV = (_tmpWaveKin.ax * rightX + _tmpWaveKin.az * rightZ) * (displacedMass + P.addedMass.v * submergedFrac);
  const fkW = _tmpWaveKin.ay * (displacedMass + P.addedMass.w * submergedFrac);

  // 7. Body-frame accelerations with anisotropic added mass and linear + quadratic drag
  const massU = P.massKg + P.addedMass.u * submergedFrac;
  const massV = P.massKg + P.addedMass.v * submergedFrac;
  const massW = P.massKg + P.addedMass.w * submergedFrac;

  const netBuoyancyN = totalBuoyancyN - P.massKg * GRAVITY_MPS2;
  state.netBuoyancyN = netBuoyancyN;

  const au =
    (state.thrustLag.surge * P.maxThrust.surge * thrusterEff -
      submergedFrac * hydroDrag(u, P.linDrag.u, P.quadDrag.u) +
      fkU +
      tetherU) /
    massU;
  const av =
    (state.thrustLag.sway * P.maxThrust.sway * thrusterEff -
      submergedFrac * hydroDrag(v, P.linDrag.v, P.quadDrag.v) +
      fkV +
      tetherV) /
    massV;
  // Smooth waterline heave damping (vanishes at 0% and 100%, remains critically damped near equilibrium)
  const surfHeaveDamp = 18.0 * Math.sqrt(Math.max(0, 4 * submergedFrac * (1 - submergedFrac))) * relVy;
  const aw =
    (netBuoyancyN +
      state.thrustLag.heave * P.maxThrust.heave * thrusterEff -
      submergedFrac * hydroDrag(relVy, P.linDrag.w, P.quadDrag.w) -
      surfHeaveDamp +
      fkW +
      tetherPullY) /
    massW;

  // 8. Rotational dynamics with separate moments of inertia & metacentric restoring torque (B * BG * sin)
  const surfDamp = submergedFrac > 0 && submergedFrac < 0.999 ? P.surfaceDamping : 0;
  const Iroll = P.inertia.roll + P.addedMass.rx * submergedFrac;
  const Ipitch = P.inertia.pitch + P.addedMass.rz * submergedFrac;
  const Iyaw = P.inertia.yaw + P.addedMass.ry * submergedFrac;

  // Mild dynamic thrust-offset tilt cues for responsive pilot feedback
  const surgePitchCue = -state.thrustLag.surge * 0.95;
  const swayRollCue = state.thrustLag.sway * 0.85;

  const rollDrag = submergedFrac * hydroDrag(state.rollVel, P.linDrag.rx, P.quadDrag.rx) + surfDamp * state.rollVel;
  const pitchDrag = submergedFrac * hydroDrag(state.pitchVel, P.linDrag.rz, P.quadDrag.rz) + surfDamp * state.pitchVel;
  const yawDrag = submergedFrac * hydroDrag(state.yawVel, P.linDrag.ry, P.quadDrag.ry);

  state.rollVel += ((rollMoment + swayRollCue - totalBuoyancyN * P.bgMeters * Math.sin(state.roll) - rollDrag) / Iroll) * dt;
  state.pitchVel += ((pitchMoment + surgePitchCue - totalBuoyancyN * P.bgMeters * Math.sin(state.pitch) - pitchDrag) / Ipitch) * dt;
  state.yawVel += ((state.thrustLag.yaw * P.maxThrust.yaw * thrusterEff - yawDrag) / Iyaw) * dt;

  // Semi-implicit Euler integration
  state.vel.x += (au * fwdX + av * rightX) * dt;
  state.vel.z += (au * fwdZ + av * rightZ) * dt;
  state.vel.y += aw * dt;

  // Soft physical envelope cap
  const hSpeed = Math.hypot(state.vel.x, state.vel.z);
  const maxHSpeed = 6.2;
  if (hSpeed > maxHSpeed) {
    const s = maxHSpeed / hSpeed;
    state.vel.x *= s;
    state.vel.z *= s;
  }
  state.vel.y = clamp(state.vel.y, -4.0, 4.0);

  state.pos.x += state.vel.x * dt;
  state.pos.y += state.vel.y * dt;
  state.pos.z += state.vel.z * dt;

  state.roll = clamp(state.roll + state.rollVel * dt, -0.78, 0.78);
  state.pitch = clamp(state.pitch + state.pitchVel * dt, -0.78, 0.78);
  state.yaw = wrapAngleRad(state.yaw + state.yawVel * dt);

  // 9. Soft-collision bounds: allow surface breaching/floating up to wave crest, clamp seabed & sector walls
  const maxSurfaceY = localWaveY + P.heightM * 0.35;
  if (state.pos.y > maxSurfaceY) {
    state.pos.y = maxSurfaceY;
    if (state.vel.y > 0) state.vel.y *= -0.15;
  }

  const seabedY = getSeabedHeight(state.pos.x, state.pos.z);
  const minY = seabedY + 1.35;
  if (state.pos.y < minY) {
    state.pos.y = minY;
    if (state.vel.y < 0) state.vel.y *= -0.22;
  }

  if (state.pos.x > ARENA_HALF_SIZE) {
    state.pos.x = ARENA_HALF_SIZE;
    if (state.vel.x > 0) state.vel.x *= -0.25;
  } else if (state.pos.x < -ARENA_HALF_SIZE) {
    state.pos.x = -ARENA_HALF_SIZE;
    if (state.vel.x < 0) state.vel.x *= -0.25;
  }

  if (state.pos.z > ARENA_HALF_SIZE) {
    state.pos.z = ARENA_HALF_SIZE;
    if (state.vel.z > 0) state.vel.z *= -0.25;
  } else if (state.pos.z < -ARENA_HALF_SIZE) {
    state.pos.z = -ARENA_HALF_SIZE;
    if (state.vel.z < 0) state.vel.z *= -0.25;
  }

  // 10. Live catenary tether tension (N), visual propeller spin, and battery draw
  const currentMag = Math.hypot(_tmpCurrent.x, _tmpCurrent.y, _tmpCurrent.z);
  const depthM = Math.max(0, localWaveY - state.pos.y);
  const staticTetherN = 8.5 + tetherStraightDist * 0.42 + depthM * 0.35;
  const flowDragTetherN = currentMag * tetherStraightDist * 0.95;
  state.tetherTensionN = staticTetherN + flowDragTetherN + elasticStretchN;

  const powerDraw =
    Math.abs(state.thrustLag.surge) +
    Math.abs(state.thrustLag.sway) +
    Math.abs(state.thrustLag.heave) +
    Math.abs(state.thrustLag.yaw) * 0.6;
  state.thrusterSpin += dt * (4.0 + powerDraw * 16.0);

  const drainRate = 0.008 + powerDraw * 0.025 + (input.lightsOn ? 0.006 : 0) + (input.skimmerActive ? 0.014 : 0);
  state.batteryPct = Math.max(5, state.batteryPct - drainRate * dt);
}

/**
 * Frame-rate independent 6-DOF hydrodynamic step running fixed 120 Hz substeps.
 * Backwards-compatible signature with optional wave spectrum and DepthController.
 */
export function stepRovPhysics(
  state: RovPhysicsState,
  input: RovControlInput,
  mothershipPos: Vec3,
  timeSec: number,
  rawDt: number,
  waves: WaveComponent[] = SEA_STATE_WAVES.moderate,
  depthController?: DepthController
): void {
  const clampedDt = Math.min(0.1, Math.max(0, rawDt));
  const h = ROV_PARAMS.fixedSubstepSec;
  const prevAcc = state.substepAcc ?? 0;
  state.substepAcc = prevAcc + clampedDt;

  // Align substep simulation clock precisely with accumulated carry-over time
  let simT = timeSec - prevAcc;
  // If rawDt is tiny during a single unit call, ensure at least 1 step runs if positive
  if (state.substepAcc < h && clampedDt > 0 && state.substepAcc === clampedDt) {
    const heave = depthController ? depthController.computeHeave(state, input.heave, clampedDt) : input.heave;
    stepRovSubstep(state, input, heave, mothershipPos, waves, simT, clampedDt);
    state.substepAcc = 0;
    return;
  }

  while (state.substepAcc >= h - 1e-9) {
    const heave = depthController ? depthController.computeHeave(state, input.heave, h) : input.heave;
    stepRovSubstep(state, input, heave, mothershipPos, waves, simT, h);
    state.substepAcc -= h;
    simT += h;
  }
}

/**
 * Steering helper converting a target 3D point into ROV surge/sway/heave/yaw commands.
 */
export function computeSteeringToTarget(
  state: RovPhysicsState,
  target: Vec3,
  stopDist = 2.0
): { input: Pick<RovControlInput, 'surge' | 'sway' | 'heave' | 'yawCmd'>; distance: number } {
  const dx = target.x - state.pos.x;
  const dy = target.y - state.pos.y;
  const dz = target.z - state.pos.z;
  const hDist = Math.hypot(dx, dz);
  const distance = Math.hypot(dx, dy, dz);

  if (distance <= stopDist) {
    return { input: { surge: 0, sway: 0, heave: 0, yawCmd: 0 }, distance };
  }

  // Body horizontal basis (-Z forward, +X right)
  const sinY = Math.sin(state.yaw);
  const cosY = Math.cos(state.yaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  const eFwd = dx * fwdX + dz * fwdZ;
  const eRight = dx * rightX + dz * rightZ;
  const u = state.vel.x * fwdX + state.vel.z * fwdZ;
  const v = state.vel.x * rightX + state.vel.z * rightZ;

  let yawCmd: number;
  let surge: number;
  let sway: number;

  if (hDist >= 2.2) {
    const desiredYaw = Math.atan2(-dx, -dz);
    const yawErr = wrapAngleRad(desiredYaw - state.yaw);
    // Cascade heading -> rate loop tuned for Iyaw=1.04, maxThrust=18 N·m, tau=0.15s (zero fishtailing)
    const desiredYawRate = clamp(yawErr * 1.15, -1.25, 1.25);
    yawCmd = clamp((desiredYawRate - state.yawVel) * 0.22, -1, 1);

    // Align cruise speed to heading while allowing smooth holonomic sway to reject ocean current
    const align = Math.max(0.05, Math.cos(yawErr));
    const targetSpeed = clamp(hDist * 0.55, 0, 2.0);
    const uDes = targetSpeed * align;
    const vDes = clamp(eRight * 0.35, -0.85, 0.85);
    surge = clamp((uDes - u) * 0.85, -1, 1);
    sway = clamp((vDes - v) * 0.95, -0.85, 0.85);
  } else {
    // Close-range station-keeping: hold XY against current and damp yaw rate instead of chasing atan2(0,0)
    yawCmd = clamp(-state.yawVel * 0.22, -1, 1);
    const uDes = clamp(eFwd * 0.75, -1.1, 1.1);
    const vDes = clamp(eRight * 0.75, -1.1, 1.1);
    surge = clamp((uDes - u) * 0.95, -1, 1);
    sway = clamp((vDes - v) * 0.95, -1, 1);
  }

  // Cascade vertical velocity control
  const vyDes = clamp(dy * 0.75, -1.8, 1.8);
  const heave = clamp((vyDes - state.vel.y) * 0.9, -1, 1);

  return { input: { surge, sway, heave, yawCmd }, distance };
}

/**
 * Determines vertical clearance target offset for Ghost Net avoidance strategies.
 */
export function computeNetClearanceY(
  strategy: NetStrategy,
  netCenterY: number,
  seabedY: number
): number {
  if (strategy === 'under') {
    return Math.max(seabedY + 2.4, netCenterY - 9.5);
  }
  if (strategy === 'over') {
    return Math.min(-2.8, netCenterY + 10.5);
  }
  // Adaptive: go under if ample seabed margin, else over
  const clearanceUnder = (netCenterY - 9.0) - (seabedY + 2.0);
  if (clearanceUnder >= 3.0) {
    return Math.max(seabedY + 2.4, netCenterY - 9.5);
  }
  return Math.min(-2.8, netCenterY + 10.5);
}

/**
 * Computes measurable kinematic health classification from a rolling window of fish speeds.
 * - Healthy: moderate steady speed, low variance
 * - Lethargic: abnormally low mean velocity (< 0.72 m/s)
 * - Erratic / Stressed: high velocity variance / direction jitter
 */
export function classifyFishKinematics(speedHistory: number[]): {
  meanSpeed: number;
  variance: number;
  jitterScore: number;
  status: FishHealthStatus;
} {
  if (speedHistory.length === 0) {
    return { meanSpeed: 0, variance: 0, jitterScore: 0, status: 'HEALTHY SWIMMING' };
  }
  const n = speedHistory.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += speedHistory[i];
  const mean = sum / n;

  let varSum = 0;
  let diffSum = 0;
  for (let i = 0; i < n; i++) {
    const d = speedHistory[i] - mean;
    varSum += d * d;
    if (i > 0) diffSum += Math.abs(speedHistory[i] - speedHistory[i - 1]);
  }
  const variance = varSum / n;
  const jitterScore = n > 1 ? Math.min(100, (diffSum / (n - 1)) * 55 + variance * 32) : 0;

  let status: FishHealthStatus = 'HEALTHY SWIMMING';
  if (mean < 0.78 && jitterScore < 38) {
    status = 'LETHARGIC';
  } else if (jitterScore >= 40 || variance >= 0.95) {
    status = 'ERRATIC / STRESSED';
  }

  return {
    meanSpeed: Number(mean.toFixed(2)),
    variance: Number(variance.toFixed(2)),
    jitterScore: Number(jitterScore.toFixed(1)),
    status,
  };
}
