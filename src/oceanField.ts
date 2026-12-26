import type { GpsCoord, OilPlumeState, SeaState, Vec3, WaterQualityReading, WaveComponent } from './types';

export const ARENA_HALF_SIZE = 74; // Playable restricted sector inside 160m x 160m perimeter
export const ARENA_OUTER_HALF = 80;
export const WATER_SURFACE_Y = 0;
export const MAX_DEPTH_M = 50;
export const GRAVITY_MPS2 = 9.81;
export const SEAWATER_DENSITY_KG_M3 = 1025;
export const MAX_WAVE_COMPONENTS = 4;

/**
 * Deep-water linear (Airy) wave spectra shared between physics and ocean surface GLSL shader.
 * Dispersion relation: k = 2*pi/lambda, omega = sqrt(g*k).
 */
export const SEA_STATE_WAVES: Record<SeaState, WaveComponent[]> = {
  calm: [
    { amp: 0.05, length: 14, dir: 0.15, phase: 0.0 },
    { amp: 0.03, length: 7.5, dir: -0.65, phase: 1.7 },
  ],
  moderate: [
    { amp: 0.16, length: 12, dir: 0.0, phase: 0.0 },
    { amp: 0.10, length: 7.0, dir: 0.7, phase: 1.9 },
    { amp: 0.05, length: 3.5, dir: -0.5, phase: 4.1 },
  ],
  swell: [
    { amp: 0.38, length: 28, dir: 0.25, phase: 0.0 },
    { amp: 0.24, length: 16, dir: 0.85, phase: 1.4 },
    { amp: 0.12, length: 9.0, dir: -0.45, phase: 3.2 },
    { amp: 0.06, length: 4.8, dir: 1.65, phase: 5.0 },
  ],
};

export interface WaveKinematics {
  vx: number;
  vy: number;
  vz: number;
  ax: number;
  ay: number;
  az: number;
}

interface PrecomputedWave {
  amp: number;
  k: number;
  om: number;
  cd: number;
  sd: number;
  phase: number;
  ampOm: number;
}

const _waveCache = new WeakMap<WaveComponent[], { len: number; data: PrecomputedWave[] }>();
const _tmpWaterCurrent: Vec3 = { x: 0, y: 0, z: 0 };

function getPrecomputedWaves(waves: WaveComponent[]): PrecomputedWave[] {
  const n = waves.length;
  const cached = _waveCache.get(waves);
  if (cached && cached.len === n) return cached.data;
  const data: PrecomputedWave[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const w = waves[i];
    const safeLen = Math.max(0.05, w.length);
    const k = (2 * Math.PI) / safeLen;
    const om = Math.sqrt(GRAVITY_MPS2 * k);
    data[i] = {
      amp: w.amp,
      k,
      om,
      cd: Math.cos(w.dir),
      sd: Math.sin(w.dir),
      phase: w.phase,
      ampOm: w.amp * om,
    };
  }
  _waveCache.set(waves, { len: n, data });
  return data;
}

export function sampleWaveHeight(waves: WaveComponent[], x: number, z: number, timeSec: number): number {
  const pw = getPrecomputedWaves(waves);
  let h = 0;
  for (let i = 0; i < pw.length; i++) {
    const w = pw[i];
    const th = w.k * (x * w.cd + z * w.sd) - w.om * timeSec + w.phase;
    h += w.amp * Math.cos(th);
  }
  return h;
}

/**
 * Analytical surface slope (dEta/dx, dEta/dz) matching sampleWaveHeight exactly.
 */
export function sampleWaveSlope(
  waves: WaveComponent[],
  x: number,
  z: number,
  timeSec: number,
  out?: { dx: number; dz: number }
): { dx: number; dz: number } {
  const pw = getPrecomputedWaves(waves);
  let dx = 0;
  let dz = 0;
  for (let i = 0; i < pw.length; i++) {
    const w = pw[i];
    const th = w.k * (x * w.cd + z * w.sd) - w.om * timeSec + w.phase;
    const dEta = -w.amp * w.k * Math.sin(th);
    dx += dEta * w.cd;
    dz += dEta * w.sd;
  }
  if (out) {
    out.dx = dx;
    out.dz = dz;
    return out;
  }
  return { dx, dz };
}

/**
 * Deep-water orbital velocity & local acceleration (Froude-Krylov input).
 * Both decay exponentially with depth as exp(k * min(y, 0)).
 */
export function sampleWaveKinematics(
  waves: WaveComponent[],
  x: number,
  y: number,
  z: number,
  timeSec: number,
  out?: WaveKinematics
): WaveKinematics {
  const pw = getPrecomputedWaves(waves);
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let ax = 0;
  let ay = 0;
  let az = 0;
  const clampedY = Math.min(y, 0);
  for (let i = 0; i < pw.length; i++) {
    const w = pw[i];
    const th = w.k * (x * w.cd + z * w.sd) - w.om * timeSec + w.phase;
    const ampOmDecay = w.ampOm * Math.exp(w.k * clampedY);
    const cosTh = Math.cos(th);
    const sinTh = Math.sin(th);
    vx += ampOmDecay * cosTh * w.cd;
    vz += ampOmDecay * cosTh * w.sd;
    vy += ampOmDecay * sinTh;
    const accMag = ampOmDecay * w.om;
    ax += accMag * sinTh * w.cd;
    az += accMag * sinTh * w.sd;
    ay -= accMag * cosTh;
  }
  if (out) {
    out.vx = vx;
    out.vy = vy;
    out.vz = vz;
    out.ax = ax;
    out.ay = ay;
    out.az = az;
    return out;
  }
  return { vx, vy, vz, ax, ay, az };
}

// Anchor coastal GPS near Monterey Canyon / Pacific Marine Sanctuary research sector
const BASE_LAT = 36.7982;
const BASE_LON = -121.9245;

export function worldToGps(pos: Vec3): GpsCoord {
  const lat = BASE_LAT + (-pos.z) / 111320;
  const lon = BASE_LON + pos.x / (111320 * Math.cos((BASE_LAT * Math.PI) / 180));
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return {
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    formatted: `${Math.abs(lat).toFixed(5)}°${latDir}, ${Math.abs(lon).toFixed(5)}°${lonDir}`,
  };
}

/**
 * Deterministic continuous seabed heightfield (y <= 0, down to -50m at deepest trench).
 * Continental-shelf ridges rise sharply past the 72m perimeter to enclose the arena naturally.
 */
export function getSeabedHeight(x: number, z: number): number {
  const baseFloor = -34.0;
  const gentleDunes =
    Math.sin(x * 0.055) * Math.cos(z * 0.048) * 3.1 +
    Math.sin(x * 0.12 + 1.4) * Math.sin(z * 0.095 - 0.6) * 1.4 +
    Math.cos((x + z) * 0.04) * 1.6;

  // Protected Reef / MPA elevated ridge in SE quadrant (+28, +24)
  const reefDx = x - 30;
  const reefDz = z - 24;
  const reefBump = 7.5 * Math.exp(-(reefDx * reefDx + reefDz * reefDz) / 520);

  // Deeper drop-off basin near NW trawler poaching zone (-32, -26)
  const trenchDx = x + 32;
  const trenchDz = z + 26;
  const trenchDip = -7.2 * Math.exp(-(trenchDx * trenchDx + trenchDz * trenchDz) / 680);

  // Rocky ridge outcrops around SW industrial waste site (-26, +28)
  const swDx = x + 28;
  const swDz = z - 28;
  const swShelf = 3.2 * Math.exp(-(swDx * swDx + swDz * swDz) / 420);

  // Continental shelf canyon walls rising smoothly near/outside the 160x160m boundary
  const edgeDist = Math.max(Math.abs(x), Math.abs(z));
  let rim = 0;
  if (edgeDist > 62) {
    const t = Math.min(1, (edgeDist - 62) / 42);
    rim = t * t * 18.0;
    rim += Math.sin(x * 0.08 + z * 0.07) * t * 2.1;
  }

  return Math.max(-MAX_DEPTH_M, Math.min(-7.5, baseFloor + gentleDunes + reefBump + trenchDip + swShelf + rim));
}

/**
 * Ambient 3D ocean current velocity vector (m/s) shifting gently with depth and time.
 */
export function sampleOceanCurrent(pos: Vec3, timeSec: number, out: Vec3): Vec3 {
  const depthFactor = Math.max(0.25, 1.0 - Math.abs(pos.y) / 60);
  out.x = (0.28 + 0.12 * Math.sin(timeSec * 0.18 + pos.z * 0.04)) * depthFactor;
  out.y = 0.025 * Math.sin(timeSec * 0.35 + pos.x * 0.05);
  out.z = (-0.11 + 0.09 * Math.cos(timeSec * 0.15 + pos.x * 0.04)) * depthFactor;
  return out;
}

/**
 * Gaussian oil plume concentration (ppm) at a given 3D point.
 */
export function sampleOilPpm(pos: Vec3, plume: OilPlumeState): number {
  if (plume.intensity <= 0.005 || plume.currentRadius <= 0.2) return 0;
  const dx = pos.x - plume.center.x;
  const dz = pos.z - plume.center.z;
  const dy = (pos.y - plume.center.y) * 1.45; // plume slightly flattened vertically
  const r = plume.currentRadius;
  const distSq = dx * dx + dz * dz + dy * dy;
  const sigmaSq = Math.max(1.0, (r * 0.62) * (r * 0.62));
  const peakPpm = 420 * plume.intensity;
  const ppm = peakPpm * Math.exp(-distSq / (2 * sigmaSq));
  return ppm < 0.2 ? 0 : ppm;
}

/**
 * Continuous spatial water quality field computing physical/chemical sensor values
 * from exact ROV (x, y, z) coordinates and proximity to the oil plume and reef.
 */
export function sampleWaterField(
  pos: Vec3,
  plume: OilPlumeState,
  timeSec: number,
  noiseSeed = 0
): WaterQualityReading {
  const depthM = Math.max(0, -pos.y);
  const seabedY = getSeabedHeight(pos.x, pos.z);
  const altitudeM = Math.max(0, pos.y - seabedY);
  const oilPpm = sampleOilPpm(pos, plume);
  const oilFactor = Math.min(1, oilPpm / 260);

  // Thermocline around 18m-28m
  const thermocline = 1 / (1 + Math.exp((depthM - 22) * 0.22));
  const temperatureC = Number((9.4 + thermocline * 7.8 + Math.sin(timeSec * 0.2 + pos.x * 0.02) * 0.15).toFixed(2));

  // Salinity increases slightly with depth (halocline)
  const salinityPSU = Number((33.4 + (depthM / 50) * 1.15 - oilFactor * 0.18).toFixed(2));

  // Turbidity rises near the seabed (silt suspension), inside oil plume, and during waste disturbances
  const seabedSilt = Math.exp(-altitudeM / 4.2) * 5.8;
  const plumeTurb = oilFactor * 14.5;
  const ambientTurb = 1.6 + 0.55 * Math.sin(pos.x * 0.06 + timeSec * 0.15) * Math.cos(pos.z * 0.05);
  const turbidityNTU = Number(Math.max(0.8, Math.min(28, ambientTurb + seabedSilt + plumeTurb)).toFixed(2));

  // Reef oxygen boost in SE zone (+30, +24)
  const reefDist = Math.hypot(pos.x - 30, pos.z - 24);
  const reefBoost = 0.75 * Math.exp(-(reefDist * reefDist) / 480);

  // Dissolved Oxygen (mg/L) drops with depth and severely inside hydrocarbon plumes
  const dissolvedOxygenMgL = Number(
    Math.max(2.1, Math.min(9.8, 8.2 - (depthM / 50) * 1.9 + reefBoost - oilFactor * 3.4)).toFixed(2)
  );

  // pH dips subtly near oil plume and anoxic trench
  const trenchDip = pos.x < -15 && pos.z < -10 ? 0.14 : 0;
  const ph = Number(Math.max(7.25, Math.min(8.25, 8.12 - (depthM / 50) * 0.16 - oilFactor * 0.42 - trenchDip)).toFixed(2));

  // Hydrophone ambient acoustic dB (aligned to actual vessel positions: Dark Trawler -32,-28; MV Meridian 36,-26)
  const trawler1Dist = Math.hypot(pos.x + 32, pos.z + 28);
  const trawler2Dist = Math.hypot(pos.x - 36, pos.z + 26);
  const propAcoustic = 24 * Math.exp(-trawler1Dist / 26) + 18 * Math.exp(-trawler2Dist / 28);
  const hydrophoneDb = Number(
    (96 + propAcoustic + Math.sin(timeSec * 3.1 + noiseSeed) * 1.4).toFixed(1)
  );

  sampleOceanCurrent(pos, timeSec, _tmpWaterCurrent);
  const currentSpeedMs = Number(Math.hypot(_tmpWaterCurrent.x, _tmpWaterCurrent.y, _tmpWaterCurrent.z).toFixed(2));

  return {
    ph,
    dissolvedOxygenMgL,
    turbidityNTU,
    temperatureC,
    salinityPSU,
    oilPpm: Number(oilPpm.toFixed(1)),
    hydrophoneDb,
    currentSpeedMs,
  };
}

/**
 * Computes honest optical visibility range (meters) degraded by turbidity NTU
 * and boosted when dual volumetric LED spotlights are active.
 */
export function computeOpticalVisibility(turbidityNTU: number, depthM: number, lightsOn: boolean): number {
  const safeTurb = Number.isFinite(turbidityNTU) ? Math.max(0, turbidityNTU) : 0;
  const safeDepth = Number.isFinite(depthM) ? Math.max(0, depthM) : 0;
  const baseVis = 48 - safeTurb * 1.55 - safeDepth * 0.22;
  const lightBoost = lightsOn ? 14 : 0;
  return Math.max(10, Math.min(54, baseVis + lightBoost));
}

/**
 * Reduces oil plume volume & intensity when ROV skimmer extracts hydrocarbons.
 */
export function extractOilFromPlume(plume: OilPlumeState, dt: number, extractionRateLps = 48): number {
  if (!Number.isFinite(dt) || dt <= 0 || plume.litersRemaining <= 0.1 || plume.intensity <= 0.01) return 0;
  const safeRate = Number.isFinite(extractionRateLps) && extractionRateLps > 0 ? extractionRateLps : 0;
  const extracted = Math.min(plume.litersRemaining, safeRate * dt);
  plume.litersRemaining = Math.max(0, plume.litersRemaining - extracted);
  plume.litersExtracted += extracted;
  const fraction = plume.litersRemaining / Math.max(1, plume.litersInitial);
  plume.intensity = Math.max(0, Math.pow(fraction, 0.8));
  plume.currentRadius = Math.max(0.5, plume.initialRadius * (0.28 + 0.72 * Math.sqrt(fraction)));
  return extracted;
}
