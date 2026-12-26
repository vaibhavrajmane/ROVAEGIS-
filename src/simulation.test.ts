import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CircularTelemetryBuffer,
  PathBacktrackStack,
  ThreatPriorityHeap,
  VesselRegistry,
} from './dataStructures';
import {
  SEA_STATE_WAVES,
  computeOpticalVisibility,
  extractOilFromPlume,
  getSeabedHeight,
  sampleOilPpm,
  sampleWaterField,
  sampleWaveHeight,
  sampleWaveKinematics,
  sampleWaveSlope,
  worldToGps,
} from './oceanField';
import {
  DepthController,
  classifyFishKinematics,
  computeNetClearanceY,
  computeSteeringToTarget,
  createInitialRovState,
  stepRovPhysics,
  wrapAngleRad,
  type RovPhysicsState,
} from './physics';
import type { OilPlumeState, ThreatNode } from './types';

function makeThreat(id: string, priority: number): ThreatNode {
  return {
    id,
    priority,
    severityLabel: priority >= 88 ? 'P1 CRITICAL' : 'P2 HIGH',
    category: 'ghost_net',
    title: `Threat ${id}`,
    summary: 'Test hazard',
    position: { x: 0, y: -12, z: 0 },
    depthM: 12,
    gps: worldToGps({ x: 0, y: -12, z: 0 }),
    confidence: 0.92,
    detectedAt: '00:00:01',
    sensorSource: 'OPTICAL',
  };
}

test('ThreatPriorityHeap maintains max-heap apex ordering', () => {
  const heap = new ThreatPriorityHeap();
  heap.upsert(makeThreat('LOW', 32));
  heap.upsert(makeThreat('MID', 71));
  heap.upsert(makeThreat('CRIT', 98));
  heap.upsert(makeThreat('HIGH', 85));

  assert.equal(heap.size(), 4);
  assert.equal(heap.peek()?.id, 'CRIT');
  assert.equal(heap.extractMax()?.priority, 98);
  assert.equal(heap.extractMax()?.priority, 85);
  assert.equal(heap.extractMax()?.priority, 71);
  assert.equal(heap.extractMax()?.priority, 32);
  assert.equal(heap.size(), 0);
});

test('ThreatPriorityHeap upsert upgrades priority and preserves dispatched flag', () => {
  const heap = new ThreatPriorityHeap();
  heap.upsert(makeThreat('T1', 50));
  heap.markDispatched('T1');
  heap.upsert(makeThreat('T1', 94));
  const node = heap.getById('T1');
  assert.equal(node?.priority, 94);
  assert.equal(node?.dispatched, true);
});

test('CircularTelemetryBuffer enforces bounded capacity and FIFO flush', () => {
  const buf = new CircularTelemetryBuffer(3);
  buf.enqueue({ id: '1', timestamp: 't1', kind: 'THREAT_ALERT', payload: makeThreat('A', 10) });
  buf.enqueue({ id: '2', timestamp: 't2', kind: 'THREAT_ALERT', payload: makeThreat('B', 20) });
  buf.enqueue({ id: '3', timestamp: 't3', kind: 'THREAT_ALERT', payload: makeThreat('C', 30) });
  const overwritten = buf.enqueue({ id: '4', timestamp: 't4', kind: 'THREAT_ALERT', payload: makeThreat('D', 40) });

  assert.equal(overwritten, true);
  assert.equal(buf.size(), 3);
  const flushed = buf.flushAll().map((p) => p.id);
  assert.deepEqual(flushed, ['2', '3', '4']);
  assert.equal(buf.size(), 0);
});

test('PathBacktrackStack pushes spaced waypoints and pops LIFO', () => {
  const stack = new PathBacktrackStack(10, 2.0);
  assert.equal(stack.pushIfMoved({ x: 0, y: -10, z: 0 }), true);
  assert.equal(stack.pushIfMoved({ x: 0.5, y: -10, z: 0 }), false); // too close
  assert.equal(stack.pushIfMoved({ x: 3.0, y: -10, z: 0 }), true);
  assert.equal(stack.size(), 2);
  assert.equal(stack.pop()?.x, 3.0);
  assert.equal(stack.pop()?.x, 0);
});

test('VesselRegistry provides O(1) lookup by MMSI', () => {
  const reg = new VesselRegistry();
  reg.register({
    mmsi: '412990114',
    name: 'Dark Trawler',
    vesselType: 'Poaching Trawler',
    aisActive: false,
    position: { x: -28, z: -24 },
    headingDeg: 40,
    speedKts: 1.2,
    flag: 'UNREG',
    riskScore: 95,
    history: ['AIS OFF'],
  });
  assert.equal(reg.lookup('412990114')?.aisActive, false);
  assert.equal(reg.lookup('999999999'), undefined);
});

test('oceanField computes physically consistent water quality and oil extraction', () => {
  const plume: OilPlumeState = {
    center: { x: 0, y: -12, z: 0 },
    initialRadius: 12,
    currentRadius: 12,
    intensity: 1,
    litersInitial: 1000,
    litersRemaining: 1000,
    litersExtracted: 0,
  };
  const inside = sampleWaterField({ x: 0, y: -12, z: 0 }, plume, 1);
  const far = sampleWaterField({ x: 40, y: -12, z: 40 }, plume, 1);
  assert.ok(inside.oilPpm > far.oilPpm);
  assert.ok(inside.turbidityNTU > far.turbidityNTU);
  assert.ok(inside.dissolvedOxygenMgL < far.dissolvedOxygenMgL);

  const visLightsOff = computeOpticalVisibility(10, 20, false);
  const visLightsOn = computeOpticalVisibility(10, 20, true);
  assert.ok(visLightsOn > visLightsOff);

  const removed = extractOilFromPlume(plume, 2, 100);
  assert.equal(removed, 200);
  assert.equal(plume.litersRemaining, 800);
  assert.ok(plume.currentRadius < plume.initialRadius);
  assert.ok(sampleOilPpm({ x: 0, y: -12, z: 0 }, plume) < inside.oilPpm);
});

test('stepRovPhysics enforces seabed/surface soft collisions and quadratic drag', () => {
  const rov: RovPhysicsState = {
    pos: { x: 0, y: -10, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    yawVel: 0,
    pitch: 0,
    roll: 0,
    buoyancyTrim: 0,
    tetherTensionN: 0,
    batteryPct: 100,
    thrusterSpin: 0,
  };
  for (let i = 0; i < 40; i++) {
    stepRovPhysics(
      rov,
      { surge: 1, sway: 0, heave: 0, yawCmd: 0, lightsOn: true, skimmerActive: false },
      { x: 0, y: 0, z: -2 },
      i * 0.05,
      0.04
    );
  }
  assert.ok(rov.pos.z < -2, 'ROV should surge forward along -Z');
  assert.ok(rov.tetherTensionN > 10, 'Tether tension should be positive');
  assert.ok(rov.pos.y >= getSeabedHeight(rov.pos.x, rov.pos.z) + 1.3);
});

test('classifyFishKinematics distinguishes healthy, lethargic, and erratic behavior', () => {
  const healthy = classifyFishKinematics([1.5, 1.6, 1.55, 1.5, 1.62, 1.54]);
  const lethargic = classifyFishKinematics([0.35, 0.4, 0.38, 0.42, 0.36, 0.39]);
  const erratic = classifyFishKinematics([0.4, 3.6, 0.5, 3.8, 0.7, 3.4]);

  assert.equal(healthy.status, 'HEALTHY SWIMMING');
  assert.equal(lethargic.status, 'LETHARGIC');
  assert.equal(erratic.status, 'ERRATIC / STRESSED');
});

test('computeNetClearanceY respects under, over, and adaptive strategies', () => {
  assert.ok(computeNetClearanceY('under', -12, -35) < -12);
  assert.ok(computeNetClearanceY('over', -12, -35) > -12);
  assert.ok(computeNetClearanceY('adaptive', -12, -35) < -12);
  assert.ok(computeNetClearanceY('adaptive', -22, -26) > -22);
});

test('Airy wave slope matches finite difference and orbital velocity decays with depth', () => {
  const waves = SEA_STATE_WAVES.swell;
  const x = 4.2;
  const z = -3.1;
  const t = 1.7;
  const eps = 1e-4;
  const slope = sampleWaveSlope(waves, x, z, t);
  const fdX = (sampleWaveHeight(waves, x + eps, z, t) - sampleWaveHeight(waves, x - eps, z, t)) / (2 * eps);
  const fdZ = (sampleWaveHeight(waves, x, z + eps, t) - sampleWaveHeight(waves, x, z - eps, t)) / (2 * eps);

  assert.ok(Math.abs(slope.dx - fdX) < 1e-4, `dEta/dx mismatch: ${slope.dx} vs ${fdX}`);
  assert.ok(Math.abs(slope.dz - fdZ) < 1e-4, `dEta/dz mismatch: ${slope.dz} vs ${fdZ}`);

  const nearSurf = sampleWaveKinematics(waves, x, -0.5, z, t);
  const deep = sampleWaveKinematics(waves, x, -25, z, t);
  const surfSpeed = Math.hypot(nearSurf.vx, nearSurf.vy, nearSurf.vz);
  const deepSpeed = Math.hypot(deep.vx, deep.vy, deep.vz);
  assert.ok(surfSpeed > 0.2, 'Swell should have noticeable orbital motion near surface');
  assert.ok(deepSpeed < surfSpeed * 0.05, 'Wave orbital velocity should decay exponentially with depth');
});

test('DepthController PID holds target depth stably and guards zero dt', () => {
  const rov = createInitialRovState({ x: 0, y: -10, z: 0 }, 0);
  const ctl = new DepthController();
  ctl.targetDepthM = 16;
  ctl.reset(10);

  // Zero dt must never produce NaN
  const zeroDtOut = ctl.computeHeave(rov, 0, 0);
  assert.ok(Number.isFinite(zeroDtOut));

  // Simulate 16 seconds with calm waves & 1/60s frames (120Hz internal substeps)
  for (let i = 0; i < 960; i++) {
    stepRovPhysics(
      rov,
      { surge: 0, sway: 0, heave: 0, yawCmd: 0, lightsOn: true, skimmerActive: false },
      { x: 0, y: 0, z: 0 },
      i / 60,
      1 / 60,
      SEA_STATE_WAVES.calm,
      ctl
    );
  }
  assert.ok(Math.abs(-rov.pos.y - 16) < 0.35, `Expected depth ~16m, got ${(-rov.pos.y).toFixed(2)}m`);

  // Surface target parks passively without fighting buoyancy
  const surfRov = createInitialRovState({ x: 0, y: -0.2, z: 0 }, 0);
  ctl.targetDepthM = 0;
  ctl.reset(0.2);
  assert.equal(ctl.computeHeave(surfRov, 0, 1 / 120), 0);
});

test('Surface-piercing 4-corner buoyancy floats ROV awash and thruster lag ramps smoothly', () => {
  const rov = createInitialRovState({ x: 0, y: -0.1, z: 0 }, 0);
  rov.buoyancyTrim = 0.8; // positively buoyant

  // Step briefly with full surge to confirm first-order lag doesn't jump to 1.0 instantly
  stepRovPhysics(
    rov,
    { surge: 1, sway: 0, heave: 0, yawCmd: 0, lightsOn: false, skimmerActive: false },
    { x: 0, y: 0, z: 0 },
    0,
    1 / 60,
    SEA_STATE_WAVES.moderate
  );
  assert.ok((rov.thrustLag?.surge ?? 0) > 0 && (rov.thrustLag?.surge ?? 0) < 0.35);

  // Flat water ([]): positively buoyant ROV must settle at exact Archimedes equilibrium 1 / (1 + reserve)
  const expectedFrac = 1 / (1 + 0.025 + 0.8 * 0.055);
  for (let i = 0; i < 900; i++) {
    stepRovPhysics(
      rov,
      { surge: 0, sway: 0, heave: 0, yawCmd: 0, lightsOn: false, skimmerActive: false },
      { x: 0, y: 0, z: 0 },
      i / 60,
      1 / 60,
      []
    );
  }
  assert.ok(
    Math.abs((rov.submergedFraction ?? 1) - expectedFrac) < 0.015,
    `Expected Archimedes immersion ~${expectedFrac.toFixed(3)}, got ${rov.submergedFraction?.toFixed(3)}`
  );

  // Moderate waves: ROV stays near surface with metacentric restoring torque stabilizing attitude
  for (let i = 0; i < 240; i++) {
    stepRovPhysics(
      rov,
      { surge: 0, sway: 0, heave: 0, yawCmd: 0, lightsOn: false, skimmerActive: false },
      { x: 0, y: 0, z: 0 },
      7 + i / 60,
      1 / 60,
      SEA_STATE_WAVES.moderate
    );
  }
  assert.ok(rov.pos.y > -1.0 && rov.pos.y < 0.6, `Expected ROV floating near surface, got y=${rov.pos.y.toFixed(2)}`);
  assert.ok(Math.abs(rov.roll) < 0.4 && Math.abs(rov.pitch) < 0.4, 'Metacentric restoring torque should stabilize attitude');
});

test('Swell waves couple stronger orbital motion to shallow ROV than deep ROV', () => {
  const shallow = createInitialRovState({ x: 0, y: -1.5, z: 0 }, 0);
  const deep = createInitialRovState({ x: 0, y: -30, z: 0 }, 0);
  for (let i = 0; i < 60; i++) {
    stepRovPhysics(
      shallow,
      { surge: 0, sway: 0, heave: 0, yawCmd: 0, lightsOn: false, skimmerActive: false },
      { x: 0, y: 0, z: 0 },
      i / 60,
      1 / 60,
      SEA_STATE_WAVES.swell
    );
    stepRovPhysics(
      deep,
      { surge: 0, sway: 0, heave: 0, yawCmd: 0, lightsOn: false, skimmerActive: false },
      { x: 0, y: 0, z: 0 },
      i / 60,
      1 / 60,
      SEA_STATE_WAVES.swell
    );
  }
  assert.ok((shallow.waveOrbitalMs ?? 0) > (deep.waveOrbitalMs ?? 0) * 10);
});

test('Airy wave field satisfies incompressibility (div v = 0) and irrotationality (curl v = 0)', () => {
  const waves = SEA_STATE_WAVES.swell;
  const x = 5.3;
  const y = -2.4;
  const z = -4.7;
  const t = 2.3;
  const eps = 1e-4;

  const vxP = sampleWaveKinematics(waves, x + eps, y, z, t).vx;
  const vxM = sampleWaveKinematics(waves, x - eps, y, z, t).vx;
  const vyP = sampleWaveKinematics(waves, x, y + eps, z, t).vy;
  const vyM = sampleWaveKinematics(waves, x, y - eps, z, t).vy;
  const vzP = sampleWaveKinematics(waves, x, y, z + eps, t).vz;
  const vzM = sampleWaveKinematics(waves, x, y, z - eps, t).vz;

  const dvxDx = (vxP - vxM) / (2 * eps);
  const dvyDy = (vyP - vyM) / (2 * eps);
  const dvzDz = (vzP - vzM) / (2 * eps);
  const divV = dvxDx + dvyDy + dvzDz;
  assert.ok(Math.abs(divV) < 1e-4, `Expected incompressible divergence ~0, got ${divV}`);

  // Check irrotationality: dvx/dy - dvy/dx = 0
  const vxYp = sampleWaveKinematics(waves, x, y + eps, z, t).vx;
  const vxYm = sampleWaveKinematics(waves, x, y - eps, z, t).vx;
  const vyXp = sampleWaveKinematics(waves, x + eps, y, z, t).vy;
  const vyXm = sampleWaveKinematics(waves, x - eps, y, z, t).vy;
  const curlZ = (vyXp - vyXm) / (2 * eps) - (vxYp - vxYm) / (2 * eps);
  assert.ok(Math.abs(curlZ) < 1e-4, `Expected irrotational curl_z ~0, got ${curlZ}`);

  // Check local acceleration matches d/dt(v)
  const dt = 1e-4;
  const kNow = sampleWaveKinematics(waves, x, y, z, t);
  const kFwd = sampleWaveKinematics(waves, x, y, z, t + dt);
  const kBwd = sampleWaveKinematics(waves, x, y, z, t - dt);
  assert.ok(Math.abs(kNow.ax - (kFwd.vx - kBwd.vx) / (2 * dt)) < 1e-3);
  assert.ok(Math.abs(kNow.ay - (kFwd.vy - kBwd.vy) / (2 * dt)) < 1e-3);
  assert.ok(Math.abs(kNow.az - (kFwd.vz - kBwd.vz) / (2 * dt)) < 1e-3);
});

test('Hydrophone acoustic field peaks at actual 3D trawler coordinates and visibility guards NaN', () => {
  const plume: OilPlumeState = {
    center: { x: 20, y: -12, z: 20 },
    initialRadius: 8,
    currentRadius: 8,
    intensity: 0,
    litersInitial: 1000,
    litersRemaining: 0,
    litersExtracted: 1000,
  };
  const atDark = sampleWaterField({ x: -32, y: -1, z: -28 }, plume, 0);
  const oldWrong = sampleWaterField({ x: -24, y: -1, z: -20 }, plume, 0);
  assert.ok(atDark.hydrophoneDb > oldWrong.hydrophoneDb, 'Acoustic peak must sit at Dark Trawler (-32, -28)');

  const atMeridian = sampleWaterField({ x: 36, y: -1, z: -26 }, plume, 0);
  const farAway = sampleWaterField({ x: 0, y: -1, z: 40 }, plume, 0);
  assert.ok(atMeridian.hydrophoneDb > farAway.hydrophoneDb + 10);

  assert.ok(Number.isFinite(computeOpticalVisibility(Number.NaN, -5, true)));
});

test('PathBacktrackStack O(1) circular buffer preserves newest LIFO order on wrap-around', () => {
  const stack = new PathBacktrackStack(3, 1.0);
  stack.pushIfMoved({ x: 0, y: 0, z: 0 });
  stack.pushIfMoved({ x: 2, y: 0, z: 0 });
  stack.pushIfMoved({ x: 4, y: 0, z: 0 });
  stack.pushIfMoved({ x: 6, y: 0, z: 0 });
  stack.pushIfMoved({ x: 8, y: 0, z: 0 });

  assert.equal(stack.size(), 3);
  assert.deepEqual(
    stack.toArray().map((p) => p.x),
    [4, 6, 8]
  );
  const out = new Float32Array(9);
  assert.equal(stack.copyToFloat32(out), 3);
  assert.deepEqual([out[0], out[3], out[6]], [4, 6, 8]);
  assert.equal(stack.pop()?.x, 8);
  assert.equal(stack.pop()?.x, 6);
  assert.equal(stack.pop()?.x, 4);
  assert.equal(stack.pop(), undefined);
});

test('ThreatPriorityHeap handles 2000 O(log n) inserts, upserts, and sorted extraction accurately', () => {
  const heap = new ThreatPriorityHeap();
  const n = 2000;
  for (let i = 0; i < n; i++) {
    const p = (i * 73) % 1000;
    heap.upsert(makeThreat(`T-${i}`, p));
  }
  // Upgrade half the nodes monotonically
  for (let i = 0; i < n; i += 2) {
    heap.upsert(makeThreat(`T-${i}`, 1000 + (i % 500)));
  }
  assert.equal(heap.size(), n);
  let prev = Infinity;
  let extracted = 0;
  while (heap.size() > 0) {
    const item = heap.extractMax()!;
    assert.ok(item.priority <= prev, `Heap order violated: ${item.priority} > ${prev}`);
    prev = item.priority;
    extracted++;
  }
  assert.equal(extracted, n);
});

test('DepthController converges consistently under varying frame rates (30Hz vs 60Hz)', () => {
  const run = (fps: number) => {
    const rov = createInitialRovState({ x: 0, y: -8, z: 0 }, 0);
    const ctl = new DepthController();
    ctl.targetDepthM = 18;
    ctl.reset(8);
    const dt = 1 / fps;
    for (let i = 0; i < fps * 14; i++) {
      stepRovPhysics(
        rov,
        { surge: 0, sway: 0, heave: 0, yawCmd: 0, lightsOn: true, skimmerActive: false },
        { x: 0, y: 0, z: 0 },
        i * dt,
        dt,
        SEA_STATE_WAVES.calm,
        ctl
      );
    }
    return -rov.pos.y;
  };
  const d30 = run(30);
  const d60 = run(60);
  assert.ok(Math.abs(d30 - 18) < 0.35 && Math.abs(d60 - 18) < 0.35);
  assert.ok(Math.abs(d30 - d60) < 0.15, `Expected frame-rate invariance: 30Hz=${d30.toFixed(3)} vs 60Hz=${d60.toFixed(3)}`);
});

test('computeSteeringToTarget holds heading without yaw oscillation on long legs and turns', () => {
  // Large 160° turn to survey waypoint under moderate wave/current disturbance
  const rov = createInitialRovState({ x: 0, y: -11.5, z: 4 }, 0.32);
  const wp = { x: 16, y: -15, z: 26 };
  const dt = 1 / 60;
  let minYawErr = Infinity;
  let maxYawErr = -Infinity;
  let maxOvershootRad = 0;
  let settled = false;

  for (let i = 0; i < 60 * 14; i++) {
    const steer = computeSteeringToTarget(rov, wp, 3.8);
    if (steer.distance <= 4.2) break;
    stepRovPhysics(
      rov,
      { ...steer.input, lightsOn: true, skimmerActive: false },
      { x: 0, y: 0, z: -2 },
      i * dt,
      dt,
      SEA_STATE_WAVES.moderate
    );
    const desiredYaw = Math.atan2(-(wp.x - rov.pos.x), -(wp.z - rov.pos.z));
    const err = wrapAngleRad(desiredYaw - rov.yaw);
    if (i * dt >= 5.5) {
      settled = true;
      minYawErr = Math.min(minYawErr, err);
      maxYawErr = Math.max(maxYawErr, err);
    }
    if (err > 0 && i * dt > 1.5) {
      maxOvershootRad = Math.max(maxOvershootRad, Math.abs(err));
    }
  }
  assert.ok(settled, 'Test leg should last past settle window');
  assert.ok(
    (maxYawErr - minYawErr) < (5 * Math.PI) / 180,
    `Expected <5° heading wobble after settling, got ${(((maxYawErr - minYawErr) * 180) / Math.PI).toFixed(2)}°`
  );
  assert.ok(
    maxOvershootRad < (6 * Math.PI) / 180,
    `Expected <6° turn overshoot, got ${((maxOvershootRad * 180) / Math.PI).toFixed(2)}°`
  );
});

test('RTB from spawn arrives cleanly under ocean current with zero spinning or sideways drift', () => {
  const rov = createInitialRovState({ x: 0, y: -11.5, z: 4 }, 0.32);
  const rtbTarget = { x: 0, y: -4.5, z: 3.5 };
  const dt = 1 / 60;
  let arrivedAt = -1;
  let maxDriftX = 0;
  let maxYawRate = 0;

  for (let i = 0; i < 60 * 10; i++) {
    const steer = computeSteeringToTarget(rov, rtbTarget, 2.8);
    if (steer.distance <= 3.0) {
      arrivedAt = i * dt;
      break;
    }
    stepRovPhysics(
      rov,
      { ...steer.input, lightsOn: true, skimmerActive: false },
      { x: 0, y: 0, z: -2 },
      i * dt,
      dt,
      SEA_STATE_WAVES.moderate
    );
    maxDriftX = Math.max(maxDriftX, Math.abs(rov.pos.x));
    maxYawRate = Math.max(maxYawRate, Math.abs(rov.yawVel));
  }
  assert.ok(arrivedAt > 0 && arrivedAt < 8.0, `Expected RTB arrival <8s from spawn, got ${arrivedAt.toFixed(2)}s`);
  assert.ok(maxDriftX < 0.9, `Expected lateral drift <0.9m under current, got ${maxDriftX.toFixed(2)}m`);
  assert.ok(maxYawRate < 0.05, `Expected no yaw spinning at close range, got ${maxYawRate.toFixed(3)} rad/s`);
});

test('extractOilFromPlume ignores negative, zero, NaN dt and invalid extraction rates', () => {
  const plume: OilPlumeState = {
    center: { x: 0, y: -12, z: 0 },
    initialRadius: 10,
    currentRadius: 10,
    intensity: 1,
    litersInitial: 500,
    litersRemaining: 500,
    litersExtracted: 0,
  };
  assert.equal(extractOilFromPlume(plume, -1), 0);
  assert.equal(extractOilFromPlume(plume, 0), 0);
  assert.equal(extractOilFromPlume(plume, Number.NaN), 0);
  assert.equal(extractOilFromPlume(plume, Number.POSITIVE_INFINITY), 0);
  assert.equal(extractOilFromPlume(plume, 1, -10), 0);
  assert.equal(extractOilFromPlume(plume, 1, Number.NaN), 0);
  assert.equal(plume.litersRemaining, 500);
  assert.equal(plume.litersExtracted, 0);
  assert.equal(plume.intensity, 1);
  assert.equal(extractOilFromPlume(plume, 1, 50), 50);
  assert.equal(plume.litersRemaining, 450);
  assert.equal(plume.litersExtracted, 50);
});
