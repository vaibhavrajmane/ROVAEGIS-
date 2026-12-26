export type CameraMode = 'chase' | 'orbit' | 'nose';
export type GraphicsPreset = 'performance' | 'balanced' | 'ultra';
export type AutonomyMode = 'manual' | 'patrol' | 'survey' | 'rtb' | 'focus' | 'backtrack';
export type NetStrategy = 'under' | 'over' | 'adaptive';
export type SeaState = 'calm' | 'moderate' | 'swell';

export interface WaveComponent {
  amp: number; // amplitude, m
  length: number; // wavelength, m
  dir: number; // propagation angle from +X toward +Z, rad
  phase: number; // phase offset, rad
}

export type EntityCategory =
  | 'oil_plume'
  | 'ghost_net'
  | 'fish'
  | 'rare_species'
  | 'plastic'
  | 'undecomposable_waste'
  | 'marine_plant';

export type FishHealthStatus = 'HEALTHY SWIMMING' | 'LETHARGIC' | 'ERRATIC / STRESSED';
export type FishDamageStatus = 'HEALTHY' | 'INJURED / LESION DETECTED';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface GpsCoord {
  lat: number;
  lon: number;
  formatted: string;
}

export interface WaterQualityReading {
  ph: number;
  dissolvedOxygenMgL: number;
  turbidityNTU: number;
  temperatureC: number;
  salinityPSU: number;
  oilPpm: number;
  hydrophoneDb: number;
  currentSpeedMs: number;
}

export interface WaterSampleRecord {
  id: string;
  timestamp: string;
  position: Vec3;
  depthM: number;
  gps: GpsCoord;
  reading: WaterQualityReading;
}

export interface ThreatNode {
  id: string;
  priority: number; // 0-100, higher = more critical (P1 at heap apex)
  severityLabel: 'P1 CRITICAL' | 'P2 HIGH' | 'P3 MODERATE' | 'P4 INFO';
  category: EntityCategory;
  title: string;
  summary: string;
  position: Vec3;
  depthM: number;
  gps: GpsCoord;
  confidence: number;
  detectedAt: string;
  sensorSource: 'OPTICAL' | 'SONAR' | 'FLUOROMETER' | 'BOTH';
  dispatched?: boolean;
  metrics?: Record<string, string | number>;
}

export interface VesselRecord {
  mmsi: string;
  name: string;
  vesselType: 'Research Mothership' | 'Poaching Trawler' | 'Cargo Carrier' | 'MPA Patrol';
  aisActive: boolean;
  position: { x: number; z: number };
  headingDeg: number;
  speedKts: number;
  flag: string;
  riskScore: number; // 0-100
  history: string[];
  linkedNetId?: string;
}

export interface TrackedFishInfo {
  id: string;
  species: string;
  position: Vec3;
  depthM: number;
  speedMs: number;
  speedVariance: number;
  jitterScore: number;
  lesionScore: number; // 0-100 damage %
  damageStatus: FishDamageStatus;
  healthStatus: FishHealthStatus;
  samplesCount: number;
  detected: boolean;
}

export interface RareSpeciesRecord {
  id: string;
  species: 'Sea Turtle' | 'Reef Shark' | 'Seahorse';
  label: string;
  position: Vec3;
  depthM: number;
  gps: GpsCoord;
  confidence: number;
  entangled: boolean;
  standoffViolation: boolean;
  distanceM: number;
  detected: boolean;
  everDetected?: boolean;
}

export interface MissionObjective {
  id:
    | 'oil_extraction'
    | 'net_clearance'
    | 'fish_damage'
    | 'fish_behavior'
    | 'rare_species'
    | 'waste_habitat_map'
    | 'water_sample';
  index: number;
  title: string;
  detail: string;
  completed: boolean;
  progressText: string;
}

export interface ScreenBox {
  id: string;
  label: string;
  sublabel: string;
  color: 'red' | 'yellow' | 'gold' | 'green';
  x: number; // 0..1 normalized viewport
  y: number;
  w: number;
  h: number;
  distanceM: number;
  confidence: number;
  category: EntityCategory;
  fishId?: string;
  pending?: boolean;
  lockProgress?: number; // 0..1 while sequential optical survey confirms identity
}

export interface PiPBox {
  id: string;
  label: string;
  color: 'red' | 'yellow' | 'gold' | 'green';
  x: number; // 0..1 normalized PiP frame
  y: number;
  w: number;
  h: number;
  distanceM: number;
}

export interface MinimapBlip {
  id: string;
  x: number; // world -80..80
  z: number;
  y: number;
  kind: 'rov' | 'mothership' | 'vessel_ais' | 'vessel_dark' | 'oil' | 'net' | 'rare' | 'waste' | 'plant' | 'sample' | 'fish_injured';
  label: string;
  detected: boolean;
}

export interface DecisionApiResult {
  model: string;
  evaluatedAt: string;
  answers: {
    requires_immediate_dispatch?: {
      type: 'noul';
      noul: number;
      confidence: number;
    };
    recommended_action?: {
      type: 'choice';
      choice: string;
      probabilities: Record<string, number>;
      confidence: number;
    };
    ecological_severity?: {
      type: 'score';
      score: number;
      legend: Record<string, string>;
      probabilities: Record<string, number>;
      confidence: number;
    };
  };
}

export interface CarbonAnalysisResult {
  model: string;
  thinkingLevel: string;
  interactionId?: string;
  analysis: string;
  thoughtSummary: string;
  evaluatedAt: string;
}

export interface TelemetrySnapshot {
  elapsedSec: number;
  fps: number;
  depthM: number;
  altitudeM: number;
  speedKts: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  batteryPct: number;
  tetherTensionN: number;
  buoyancyTrim: number; // -1..+1 static ballast trim
  depthHoldEnabled: boolean;
  targetDepthM: number; // desired depth below mean sea level, m
  seabedDepthM: number; // seabed depth at current (x, z), m
  seaState: SeaState;
  submergedPct: number; // 0..100 hull submerged percentage
  waveHeightM: number; // local wave surface elevation above MSL, m
  waveOrbitalMs: number; // local orbital water speed, m/s
  netBuoyancyN: number; // instantaneous buoyancy minus weight, N
  rovPos: Vec3;
  cameraMode: CameraMode;
  graphicsPreset: GraphicsPreset;
  autonomyMode: AutonomyMode;
  netStrategy: NetStrategy;
  lightsOn: boolean;
  skimmerActive: boolean;
  commsOnline: boolean;
  offlineBufferCount: number;
  offlineBufferCapacity: number;
  lastFlushedCount: number;
  backtrackStackDepth: number;
  entanglementRisk: number; // 0..100
  activeNetAlert: string | null;
  wildlifeWarning: string | null;
  oilRemainingPct: number;
  litersExtracted: number;
  water: WaterQualityReading;
  samples: WaterSampleRecord[];
  objectives: MissionObjective[];
  heapNodes: ThreatNode[];
  vessels: VesselRecord[];
  trackedFish: TrackedFishInfo[];
  focusedFishId: string | null;
  rareSpecies: RareSpeciesRecord[];
  counts: {
    plasticDetected: number;
    plasticTotal: number;
    wasteDetected: number;
    wasteTotal: number;
    plantsDetected: number;
    plantsTotal: number;
    netsDetected: number;
    netsTotal: number;
    fishDetected: number;
    rareDetected: number;
  };
  screenBoxes: ScreenBox[];
  pipBoxes: PiPBox[];
  minimapBlips: MinimapBlip[];
  sonarAngleRad: number;
  sonarContacts: Array<{ id: string; angleRad: number; distM: number; kind: string }>;
  opticalRangeM: number;
  statusMessage: string;
}

export interface OilPlumeState {
  center: Vec3;
  initialRadius: number;
  currentRadius: number;
  intensity: number; // 0..1
  litersRemaining: number;
  litersInitial: number;
  litersExtracted: number;
}
