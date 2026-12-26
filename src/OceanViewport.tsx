import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  CircularTelemetryBuffer,
  PathBacktrackStack,
  ThreatPriorityHeap,
  VesselRegistry,
} from './dataStructures';
import {
  ARENA_HALF_SIZE,
  SEA_STATE_WAVES,
  computeOpticalVisibility,
  extractOilFromPlume,
  getSeabedHeight,
  sampleOceanCurrent,
  sampleWaterField,
  sampleWaveHeight,
  sampleWaveKinematics,
  sampleWaveSlope,
  worldToGps,
  type WaveKinematics,
} from './oceanField';
import {
  DepthController,
  classifyFishKinematics,
  computeNetClearanceY,
  computeSteeringToTarget,
  createInitialRovState,
  stepRovPhysics,
  wrapAngleRad,
  type RovControlInput,
  type RovPhysicsState,
} from './physics';
import { createProceduralTextureLibrary } from './proceduralTextures';
import {
  buildArticulatedFish,
  buildBenthicAlgaeMound,
  buildCollapsedGhostNet,
  buildCoralCluster,
  buildGhostNet,
  buildGodRayShaft,
  buildMothershipModel,
  buildOceanSurface,
  buildOilContainmentBoom,
  buildOilDrum,
  buildPerimeterPiling,
  buildPlasticDebris,
  buildPoachingTrawlerModel,
  buildReefSharkModel,
  buildRovModel,
  buildSeabedTerrain,
  buildSeagrassPatch,
  buildSeahorseModel,
  buildSeaTurtleModel,
  buildSubseaPipelineLeak,
  buildSunkenTire,
  createOceanWaveUniforms,
  syncOceanWaveUniforms,
  type PlasticDebrisVariant,
} from './sceneBuilder';
import type {
  AutonomyMode,
  CameraMode,
  EntityCategory,
  GraphicsPreset,
  MinimapBlip,
  MissionObjective,
  NetStrategy,
  OilPlumeState,
  PiPBox,
  RareSpeciesRecord,
  ScreenBox,
  SeaState,
  TelemetrySnapshot,
  ThreatNode,
  TrackedFishInfo,
  Vec3,
  WaterSampleRecord,
} from './types';

export interface SimCommandApi {
  setCameraMode: (mode: CameraMode) => void;
  setGraphicsPreset: (preset: GraphicsPreset) => void;
  setAutonomyMode: (mode: AutonomyMode) => void;
  setNetStrategy: (strategy: NetStrategy) => void;
  setSeaState: (seaState: SeaState) => void;
  setDepthHold: (enabled: boolean) => void;
  setTargetDepth: (depthM: number) => void;
  nudgeTargetDepth: (deltaM: number) => void;
  lockCurrentDepth: () => void;
  toggleLights: () => void;
  toggleSkimmer: () => void;
  toggleComms: () => void;
  collectWaterSample: () => void;
  triggerBacktrack: () => void;
  focusFish: (fishId: string | null) => void;
  dispatchThreat: (threatId: string) => void;
  setBuoyancyTrim: (trim: number) => void;
  setZoom: (zoom: number) => void;
  resetMission: () => void;
}

interface OceanViewportProps {
  onTelemetry: (snapshot: TelemetrySnapshot) => void;
  commandApiRef: React.MutableRefObject<SimCommandApi | null>;
  pipSlotRef: React.RefObject<HTMLDivElement | null>;
  showPip: boolean;
}

interface TrackableObject {
  id: string;
  label: string;
  category: EntityCategory;
  object: THREE.Object3D;
  radius: number;
  basePriority: number;
  detected: boolean;
  summary: string;
  fishId?: string;
}

interface BoidFish {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  phase: number;
  scale: number;
}

interface HeroFishEntity {
  id: string;
  species: string;
  group: THREE.Group;
  tailPivot: THREE.Group;
  pecLeft: THREE.Group;
  pecRight: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  homeCenter: THREE.Vector3;
  injured: boolean;
  behaviorKind: 'healthy' | 'lethargic' | 'erratic';
  lesionScore: number;
  speedHistory: number[];
  historyTimer: number;
  phase: number;
  detected: boolean;
  observedInFocus: boolean;
}

interface RareEntity {
  id: string;
  species: 'Sea Turtle' | 'Reef Shark' | 'Seahorse';
  label: string;
  group: THREE.Group;
  limbA?: THREE.Object3D;
  limbB?: THREE.Object3D;
  pos: THREE.Vector3;
  baseCenter: THREE.Vector3;
  orbitRadius: number;
  orbitSpeed: number;
  phase: number;
  entangled: boolean;
  detected: boolean;
}

// Pre-allocated scratch math helpers (zero GC inside render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _current = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _scaleVec = new THREE.Vector3();
const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _pipFrustum = new THREE.Frustum();
const _pipProjMatrix = new THREE.Matrix4();
const _fogColorClear = new THREE.Color(0x062736);
const _fogColorNose = new THREE.Color(0x0c728d); // sunlit coastal turquoise water column (matches real nose-cam footage)
const _fogColorTurbid = new THREE.Color(0x162b22);
const _fogColorDeep = new THREE.Color(0x03111c);
const _surfDeepNose = new THREE.Color(0x0c7a96);
const _surfSkyNose = new THREE.Color(0x4fc6db);
const _tempColor = new THREE.Color();
const _noseTiltQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.06);

export const OceanViewport: React.FC<OceanViewportProps> = ({
  onTelemetry,
  commandApiRef,
  pipSlotRef,
  showPip,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onTelemetryRef = useRef(onTelemetry);
  const showPipRef = useRef(showPip);
  onTelemetryRef.current = onTelemetry;
  showPipRef.current = showPip;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // 1. Software WebGL detection from GPU renderer string
    const isSoftwareGl = (() => {
      try {
        const testCanvas = document.createElement('canvas');
        const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.autoClear = false;
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    // 2. Scene, Environment, Fog & Cameras
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x062736);
    const fog = new THREE.FogExp2(0x062736, 0.017);
    scene.fog = fog;

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmremGenerator.dispose();

    const mainCamera = new THREE.PerspectiveCamera(
      56,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.25,
      260
    );
    const noseCamera = new THREE.PerspectiveCamera(74, 16 / 10, 0.15, 130);

    const controls = new OrbitControls(mainCamera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxDistance = 115;
    controls.minDistance = 4;
    controls.maxPolarAngle = Math.PI * 0.94;
    controls.enabled = false;

    // 3. Studio Warm/Cool Underwater Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0x52c1dc, 0x0f2120, 0.88);
    scene.add(hemiLight);

    const sunKey = new THREE.DirectionalLight(0xffe8c2, 1.85);
    sunKey.position.set(28, 52, -18);
    if (!isSoftwareGl) {
      sunKey.castShadow = true;
      sunKey.shadow.mapSize.set(1024, 1024);
      sunKey.shadow.camera.near = 10;
      sunKey.shadow.camera.far = 140;
      const d = 62;
      sunKey.shadow.camera.left = -d;
      sunKey.shadow.camera.right = d;
      sunKey.shadow.camera.top = d;
      sunKey.shadow.camera.bottom = -d;
      sunKey.shadow.bias = -0.0005;
      sunKey.shadow.normalBias = 0.02;
    }
    scene.add(sunKey);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.62);
    rimLight.position.set(-42, 18, 38);
    scene.add(rimLight);

    // 4. Procedural Textures & Shared Uniforms
    const tex = createProceduralTextureLibrary(renderer.capabilities.getMaxAnisotropy());
    const uTime = { value: 0 };

    // 5. Environment: Seabed with Caustics, Ocean Surface, God Rays, Perimeter Pilings
    const seabed = buildSeabedTerrain(tex, uTime);
    scene.add(seabed);

    const waveUniforms = createOceanWaveUniforms();
    syncOceanWaveUniforms(waveUniforms, SEA_STATE_WAVES.moderate);
    const oceanSurface = buildOceanSurface(uTime, waveUniforms);
    const oceanSurfaceMat = oceanSurface.material as THREE.ShaderMaterial;
    const surfDeepDefault = (oceanSurfaceMat.uniforms.uDeepColor.value as THREE.Color).clone();
    const surfSkyDefault = (oceanSurfaceMat.uniforms.uSkyColor.value as THREE.Color).clone();
    scene.add(oceanSurface);

    const godRays: THREE.Mesh[] = [];
    const rayCoords = [
      [-18, -10, 4.5, 9.5],
      [12, -20, 5.2, 11.2],
      [26, 16, 4.0, 9.0],
      [-30, 18, 3.8, 8.8],
      [2, 6, 5.8, 12.2],
      [-8, -32, 4.2, 9.2],
    ];
    for (const [rx, rz, rt, rb] of rayCoords) {
      const h = Math.abs(getSeabedHeight(rx, rz)) + 2;
      const ray = buildGodRayShaft(h, rt, rb, uTime);
      ray.position.set(rx, -h * 0.5 + 0.5, rz);
      ray.rotation.z = 0.14;
      ray.rotation.x = -0.08;
      scene.add(ray);
      godRays.push(ray);
    }

    // Perimeter industrial sensor pilings bounding the 160x160m restricted sector
    for (let i = -72; i <= 72; i += 36) {
      const corners: Array<[number, number]> = [
        [i, -76],
        [i, 76],
        [-76, i],
        [76, i],
      ];
      for (const [px, pz] of corners) {
        if (Math.abs(px) === 76 && Math.abs(pz) === 76 && i !== -72 && i !== 72) continue;
        const floorY = getSeabedHeight(px, pz);
        const pylon = buildPerimeterPiling(Math.max(8, -floorY + 1.8));
        pylon.position.set(px, floorY, pz);
        scene.add(pylon);
      }
    }

    // Subtle rocky shelf boulders (InstancedMesh)
    const rockGeo = new THREE.DodecahedronGeometry(1.6, 1);
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.rockAlbedo,
      bumpMap: tex.rockBump,
      bumpScale: 0.4,
      roughness: 0.88,
      metalness: 0.08,
    });
    const rockCount = 46;
    const rocksInstanced = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    const rockColor = new THREE.Color();
    for (let i = 0; i < rockCount; i++) {
      const angle = (i / rockCount) * Math.PI * 2 + Math.sin(i * 3.1) * 0.25;
      const dist = 16 + ((i * 19.7) % 52);
      const rx = Math.cos(angle) * dist;
      const rz = Math.sin(angle) * dist;
      const ry = getSeabedHeight(rx, rz);
      const sx = 0.8 + ((i * 7) % 10) * 0.14;
      const sy = 0.55 + ((i * 5) % 8) * 0.12;
      const sz = 0.8 + ((i * 11) % 9) * 0.13;
      _v1.set(rx, ry + sy * 0.45, rz);
      _euler.set((i % 5) * 0.3, i * 1.1, (i % 3) * 0.25);
      _quat.setFromEuler(_euler);
      _scaleVec.set(sx, sy, sz);
      _mat4.compose(_v1, _quat, _scaleVec);
      rocksInstanced.setMatrixAt(i, _mat4);
      rockColor.setHSL(0.52, 0.12, 0.42 + (i % 4) * 0.08);
      rocksInstanced.setColorAt(i, rockColor);
    }
    rocksInstanced.instanceMatrix.needsUpdate = true;
    if (rocksInstanced.instanceColor) rocksInstanced.instanceColor.needsUpdate = true;
    rocksInstanced.computeBoundingSphere();
    scene.add(rocksInstanced);

    // 6. Hero ROV & Mothership & Poaching Trawlers
    const rov = buildRovModel(tex, isSoftwareGl);
    scene.add(rov.root);

    // Soft radial contact shadow plane that hugs seabed directly underneath ROV
    const rovShadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1.6, 18),
      new THREE.MeshBasicMaterial({
        map: tex.contactShadowMap,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      })
    );
    rovShadowDisc.rotation.x = -Math.PI / 2;
    scene.add(rovShadowDisc);

    const mothership = buildMothershipModel();
    const mothershipPos: Vec3 = { x: 0, y: 0, z: -2 };
    mothership.position.set(mothershipPos.x, mothershipPos.y, mothershipPos.z);
    scene.add(mothership);

    const trawlerDark = buildPoachingTrawlerModel(false);
    trawlerDark.position.set(-32, 0, -28);
    trawlerDark.rotation.y = 0.65;
    // Orange inflatable oil containment boom + emulsified greenish-tan discharge trail trailing astern
    const oilBoom = buildOilContainmentBoom(tex);
    trawlerDark.add(oilBoom);
    scene.add(trawlerDark);

    const trawlerLegit = buildPoachingTrawlerModel(true);
    trawlerLegit.position.set(36, 0, -26);
    trawlerLegit.rotation.y = -0.8;
    scene.add(trawlerLegit);

    // Dynamic catenary tether cable connecting Mothership stern A-frame to ROV
    const tetherPointsCount = 26;
    const tetherPositions = new Float32Array(tetherPointsCount * 3);
    const tetherGeo = new THREE.BufferGeometry();
    tetherGeo.setAttribute('position', new THREE.BufferAttribute(tetherPositions, 3));
    const tetherLine = new THREE.Line(
      tetherGeo,
      new THREE.LineBasicMaterial({ color: 0xf59e0b, linewidth: 2 })
    );
    tetherLine.frustumCulled = false;
    scene.add(tetherLine);

    // Backtracking 3D breadcrumb trail line
    const trailMax = 180;
    const trailPositions = new Float32Array(trailMax * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
    trailGeo.setDrawRange(0, 0);
    const trailLine = new THREE.Line(
      trailGeo,
      new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.72 })
    );
    trailLine.frustumCulled = false;
    scene.add(trailLine);

    // 7. Data Structures
    const threatHeap = new ThreatPriorityHeap();
    const offlineBuffer = new CircularTelemetryBuffer(200);
    const backtrackStack = new PathBacktrackStack(180, 1.8);
    const vesselRegistry = new VesselRegistry();
    vesselRegistry.register({
      mmsi: '367104820',
      name: 'RV AEGIS Horizon',
      vesselType: 'Research Mothership',
      aisActive: true,
      position: { x: 0, z: -2 },
      headingDeg: 0,
      speedKts: 0.2,
      flag: 'USA',
      riskScore: 0,
      history: ['Tether operations active', 'MPA Research Permit #44-B'],
    });
    vesselRegistry.register({
      mmsi: '412990114',
      name: 'Unknown Trawler [DARK]',
      vesselType: 'Poaching Trawler',
      aisActive: false,
      position: { x: -32, z: -28 },
      headingDeg: 37,
      speedKts: 1.4,
      flag: 'UNREGISTERED',
      riskScore: 92,
      history: ['AIS transponder silenced at 01:14', 'Acoustic screw signature detected NW', 'Active drop-net suspected'],
      linkedNetId: 'NET-ALPHA',
    });
    vesselRegistry.register({
      mmsi: '538008291',
      name: 'MV Pacific Meridian',
      vesselType: 'Cargo Carrier',
      aisActive: true,
      position: { x: 36, z: -26 },
      headingDeg: 135,
      speedKts: 8.6,
      flag: 'MHL',
      riskScore: 28,
      history: ['AIS nominal transit corridor', 'CPA check passed'],
    });

    // 8. Dynamic 3D Subsea Pipeline Leak & Buoyant Rising Oil Plume Column (SW quadrant)
    const oilPlume: OilPlumeState = {
      center: { x: -20, y: -12, z: 18 },
      initialRadius: 12.5,
      currentRadius: 12.5,
      intensity: 1.0,
      litersInitial: 1200,
      litersRemaining: 1200,
      litersExtracted: 0,
    };
    const oilFloorY = getSeabedHeight(oilPlume.center.x, oilPlume.center.z);
    const subseaPipeline = buildSubseaPipelineLeak(22, tex);
    subseaPipeline.position.set(oilPlume.center.x, oilFloorY - 0.12, oilPlume.center.z);
    subseaPipeline.rotation.y = 0.35;
    scene.add(subseaPipeline);

    const oilPuffCount = 92;
    const oilGeo = new THREE.BufferGeometry();
    const oilPos = new Float32Array(oilPuffCount * 3);
    const oilPhases = new Float32Array(oilPuffCount);
    const oilAngles = new Float32Array(oilPuffCount);
    const oilRadii = new Float32Array(oilPuffCount);
    for (let i = 0; i < oilPuffCount; i++) {
      oilPhases[i] = i / oilPuffCount;
      oilAngles[i] = Math.random() * Math.PI * 2;
      oilRadii[i] = Math.pow(Math.random(), 0.72);
      oilPos[i * 3] = oilPlume.center.x;
      oilPos[i * 3 + 1] = oilFloorY + 1.5 + oilPhases[i] * 22;
      oilPos[i * 3 + 2] = oilPlume.center.z;
    }
    oilGeo.setAttribute('position', new THREE.BufferAttribute(oilPos, 3));
    const oilCloudMat = new THREE.PointsMaterial({
      map: tex.oilPuffMap,
      size: 5.4,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      color: 0x1e1824,
    });
    const oilCloud = new THREE.Points(oilGeo, oilCloudMat);
    scene.add(oilCloud);

    // Silvery rising gas/hydrocarbon bubble stream alongside pipeline flange leak
    const leakBubbleCount = 44;
    const leakBubbleGeo = new THREE.BufferGeometry();
    const leakBubblePos = new Float32Array(leakBubbleCount * 3);
    const leakBubblePhases = new Float32Array(leakBubbleCount);
    for (let i = 0; i < leakBubbleCount; i++) {
      leakBubblePhases[i] = Math.random();
      leakBubblePos[i * 3] = oilPlume.center.x;
      leakBubblePos[i * 3 + 1] = oilFloorY + 1.5;
      leakBubblePos[i * 3 + 2] = oilPlume.center.z;
    }
    leakBubbleGeo.setAttribute('position', new THREE.BufferAttribute(leakBubblePos, 3));
    const leakBubbles = new THREE.Points(
      leakBubbleGeo,
      new THREE.PointsMaterial({
        map: tex.marineSnowMap,
        size: 0.72,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        color: 0xd9f2fa,
      })
    );
    scene.add(leakBubbles);

    // Floating iridescent surface oil slick disc directly above plume center
    const surfaceSlick = new THREE.Mesh(
      new THREE.CircleGeometry(oilPlume.initialRadius * 1.1, 32),
      new THREE.MeshPhysicalMaterial({
        color: 0x16141e,
        roughness: 0.08,
        metalness: 0.35,
        iridescence: 1.0,
        iridescenceIOR: 1.4,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    surfaceSlick.rotation.x = -Math.PI / 2;
    surfaceSlick.position.set(oilPlume.center.x, -0.35, oilPlume.center.z);
    scene.add(surfaceSlick);

    // Trackable proxy anchor for oil plume center
    const oilAnchor = new THREE.Object3D();
    oilAnchor.position.set(oilPlume.center.x, oilPlume.center.y, oilPlume.center.z);
    scene.add(oilAnchor);

    // 9. Ghost Nets (suspended dark trawler drop-net + collapsed cream-gray/sea-green seabed mound)
    const ghostNets: Array<{
      id: string;
      label: string;
      group: THREE.Group;
      mesh: THREE.Mesh;
      basePositions: Float32Array;
      flutterWeights: Float32Array;
      center: THREE.Vector3;
      width: number;
      height: number;
      rotY: number;
      collapsed?: boolean;
    }> = [];

    const addNet = (id: string, label: string, x: number, y: number, z: number, w: number, h: number, rotY: number, suspended: boolean) => {
      const built = buildGhostNet(w, h, tex, suspended);
      built.group.position.set(x, y, z);
      built.group.rotation.y = rotY;
      scene.add(built.group);
      ghostNets.push({ id, label, ...built, center: new THREE.Vector3(x, y, z), width: w, height: h, rotY });
    };

    const netBravoFloor = getSeabedHeight(28, 24);
    addNet('NET-ALPHA', 'Illegal Drop-Net (NW Trawler)', -26, -12, -22, 14, 22, 0.55, true);
    const collapsedNet = buildCollapsedGhostNet(12, 10, tex);
    collapsedNet.group.position.set(28, netBravoFloor - 0.12, 24);
    collapsedNet.group.rotation.y = -0.42;
    scene.add(collapsedNet.group);
    ghostNets.push({
      id: 'NET-BRAVO',
      label: 'Collapsed Seabed Ghost Net (SE Ridge)',
      ...collapsedNet,
      center: new THREE.Vector3(28, netBravoFloor + 1.4, 24),
      width: 12,
      height: 4,
      rotY: -0.42,
      collapsed: true,
    });

    // 10. Instanced Schooling Fish (slimmer silhouette + forked tail + muted slate stripes) + Articulated Hero Fish
    const schoolCount = 64;
    const schoolPts = [
      new THREE.Vector2(0.0, 0.44),
      new THREE.Vector2(0.08, 0.32),
      new THREE.Vector2(0.14, 0.12),
      new THREE.Vector2(0.15, -0.05),
      new THREE.Vector2(0.1, -0.28),
      new THREE.Vector2(0.04, -0.44),
      new THREE.Vector2(0.0, -0.52),
    ];
    const bodyLathe = new THREE.LatheGeometry(schoolPts, 8);
    bodyLathe.scale(0.42, 1, 1);
    bodyLathe.rotateX(Math.PI / 2); // head faces -Z, tail at +Z
    const bodyNI = bodyLathe.toNonIndexed();
    // Append a subtle vertical forked caudal tail directly onto the same geometry (single draw call)
    const bodyPos = bodyNI.attributes.position.array as Float32Array;
    const bodyNorm = bodyNI.attributes.normal.array as Float32Array;
    const bodyUv = bodyNI.attributes.uv.array as Float32Array;
    const tailVerts = new Float32Array([
      0, 0.0, 0.4,  0, 0.22, 0.72,  0, 0.03, 0.58,
      0, 0.0, 0.4,  0, 0.03, 0.58,  0, -0.03, 0.58,
      0, 0.0, 0.4,  0, -0.03, 0.58, 0, -0.22, 0.72,
    ]);
    const tailNorms = new Float32Array([
      1, 0, 0,  1, 0, 0,  1, 0, 0,
      1, 0, 0,  1, 0, 0,  1, 0, 0,
      1, 0, 0,  1, 0, 0,  1, 0, 0,
    ]);
    const tailUvs = new Float32Array([
      0.5, 0.9,  0.5, 0.98,  0.5, 0.95,
      0.5, 0.9,  0.5, 0.95,  0.5, 0.95,
      0.5, 0.9,  0.5, 0.95,  0.5, 0.98,
    ]);
    const mergedPos = new Float32Array(bodyPos.length + tailVerts.length);
    mergedPos.set(bodyPos, 0);
    mergedPos.set(tailVerts, bodyPos.length);
    const mergedNorm = new Float32Array(bodyNorm.length + tailNorms.length);
    mergedNorm.set(bodyNorm, 0);
    mergedNorm.set(tailNorms, bodyNorm.length);
    const mergedUv = new Float32Array(bodyUv.length + tailUvs.length);
    mergedUv.set(bodyUv, 0);
    mergedUv.set(tailUvs, bodyUv.length);
    const schoolGeo = new THREE.BufferGeometry();
    schoolGeo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    schoolGeo.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
    schoolGeo.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
    bodyLathe.dispose();
    bodyNI.dispose();

    const schoolMat = new THREE.MeshStandardMaterial({
      color: 0xa2c4d0,
      map: tex.bandedFishMap,
      roughness: 0.42,
      metalness: 0.14,
      side: THREE.DoubleSide,
    });
    const schoolMesh = new THREE.InstancedMesh(schoolGeo, schoolMat, schoolCount);
    schoolMesh.frustumCulled = false;
    const quadrantCenters: Array<[number, number, number]> = [
      [-26, -12.5, -20], // NW near NET-ALPHA
      [24, -12.0, -20],  // NE pelagic zone
      [-22, -13.5, 20],  // SW near rocky slope
      [24, -13.5, 22],   // SE coral reef
    ];
    const boids: BoidFish[] = [];
    for (let i = 0; i < schoolCount; i++) {
      const q = i % 4;
      const [cx, cy, cz] = quadrantCenters[q];
      const a = (i / schoolCount) * Math.PI * 2 * 4;
      const r = 4.0 + (i % 5) * 1.6;
      boids.push({
        pos: new THREE.Vector3(cx + Math.cos(a) * r, cy + ((i % 5) - 2) * 0.9, cz + Math.sin(a) * r),
        vel: new THREE.Vector3(Math.sin(a) * 1.2, 0, -Math.cos(a) * 1.2),
        phase: Math.random() * Math.PI * 2,
        scale: 0.56 + (i % 4) * 0.08,
      });
    }
    scene.add(schoolMesh);

    // 10b. Dense Silvery Baitball Murmuration (460 sleek fusiform silhouettes in 1 draw call, fading softly into coastal turquoise haze)
    const baitCount = 460;
    const baitGeo = new THREE.SphereGeometry(0.065, 6, 4);
    baitGeo.scale(0.32, 0.56, 2.35); // smooth tapered fish body aligned with -Z heading
    const baitMat = new THREE.MeshStandardMaterial({
      color: 0x5c9dae,
      roughness: 0.65,
      metalness: 0.14,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const baitballMesh = new THREE.InstancedMesh(baitGeo, baitMat, baitCount);
    baitballMesh.frustumCulled = false;
    const baitSeeds: Array<{ offX: number; offY: number; offZ: number; phase: number; scale: number }> = [];
    for (let i = 0; i < baitCount; i++) {
      // Dense curving mid-water ribbon school inspired by wide-angle coastal reef footage
      const t = i / baitCount; // 0..1 along ribbon
      const u = t * Math.PI * 2;
      const golden = (i * 0.6180339887) % 1;
      const radial = Math.pow(golden, 0.65);
      const ribbonLen = (t - 0.5) * 14.5;
      const curveZ = Math.sin((t - 0.5) * Math.PI) * 3.8;
      const theta = i * 2.3999632; // golden angle packing
      const tubeR = 1.9 + Math.sin(t * Math.PI) * 1.3;
      baitSeeds.push({
        offX: ribbonLen + Math.cos(theta) * radial * 0.85,
        offY: Math.sin(theta) * radial * (tubeR * 0.68) + Math.sin(u * 1.5) * 0.65,
        offZ: curveZ + Math.cos(theta) * radial * tubeR,
        phase: i * 0.29,
        scale: 0.78 + (i % 5) * 0.13,
      });
    }
    scene.add(baitballMesh);

    const heroFish: HeroFishEntity[] = [];
    const heroFishSpecs: Array<{
      id: string;
      species: string;
      x: number;
      y: number;
      z: number;
      injured: boolean;
      behaviorKind: 'healthy' | 'lethargic' | 'erratic';
      lesionScore: number;
    }> = [
      { id: 'FISH-01', species: 'Pacific Rockfish', x: 16, y: -11, z: -18, injured: false, behaviorKind: 'healthy', lesionScore: 4 },
      { id: 'FISH-02', species: 'Kelp Bass', x: 22, y: -13, z: 18, injured: false, behaviorKind: 'healthy', lesionScore: 6 },
      { id: 'FISH-03', species: 'Yellowtail Amberjack', x: -12, y: -12, z: -14, injured: true, behaviorKind: 'erratic', lesionScore: 68 },
      { id: 'FISH-04', species: 'Lingcod Specimen', x: -20, y: -15, z: 16, injured: true, behaviorKind: 'lethargic', lesionScore: 76 },
      { id: 'FISH-05', species: 'Blue Mackerel', x: -16, y: -12, z: 30, injured: false, behaviorKind: 'healthy', lesionScore: 3 },
      { id: 'FISH-06', species: 'Vermilion Rockfish', x: 26, y: -14, z: -10, injured: true, behaviorKind: 'erratic', lesionScore: 54 },
    ];
    for (const s of heroFishSpecs) {
      const built = buildArticulatedFish(tex, s.injured, s.injured ? 1.15 : 1.0);
      built.group.position.set(s.x, s.y, s.z);
      built.group.userData = { fishId: s.id };
      built.group.traverse((c) => {
        c.userData = { fishId: s.id };
      });
      scene.add(built.group);
      heroFish.push({
        id: s.id,
        species: s.species,
        group: built.group,
        tailPivot: built.tailPivot,
        pecLeft: built.pecLeft,
        pecRight: built.pecRight,
        pos: new THREE.Vector3(s.x, s.y, s.z),
        vel: new THREE.Vector3(1.1, 0, -0.4),
        homeCenter: new THREE.Vector3(s.x, s.y, s.z),
        injured: s.injured,
        behaviorKind: s.behaviorKind,
        lesionScore: s.lesionScore,
        speedHistory: [],
        historyTimer: 0,
        phase: Math.random() * Math.PI * 2,
        detected: false,
        observedInFocus: false,
      });
    }

    // 11. Distinct 3D Rare Species
    const rareEntities: RareEntity[] = [];
    const turtleFree = buildSeaTurtleModel(tex);
    scene.add(turtleFree.group);
    rareEntities.push({
      id: 'RARE-TURTLE-01',
      species: 'Sea Turtle',
      label: 'Green Sea Turtle (Healthy)',
      group: turtleFree.group,
      limbA: turtleFree.flipperLeft,
      limbB: turtleFree.flipperRight,
      pos: new THREE.Vector3(24, -14, 18),
      baseCenter: new THREE.Vector3(24, -14, 18),
      orbitRadius: 9,
      orbitSpeed: 0.22,
      phase: 0.4,
      entangled: false,
      detected: false,
    });

    const turtleEntangled = buildSeaTurtleModel(tex, true);
    scene.add(turtleEntangled.group);
    // Ribbon seagrass bed directly beneath entangled hawksbill turtle (NW quadrant near NET-ALPHA)
    const turtleFloorY = getSeabedHeight(-23, -19);
    const turtleSeagrass = buildSeagrassPatch(26, 4.2);
    turtleSeagrass.position.set(-23, turtleFloorY - 0.08, -19);
    scene.add(turtleSeagrass);
    rareEntities.push({
      id: 'RARE-TURTLE-02',
      species: 'Sea Turtle',
      label: 'Hawksbill Turtle (Entangled in Net!)',
      group: turtleEntangled.group,
      limbA: turtleEntangled.flipperLeft,
      limbB: turtleEntangled.flipperRight,
      pos: new THREE.Vector3(-23, -13, -19),
      baseCenter: new THREE.Vector3(-23, -13, -19),
      orbitRadius: 0.28,
      orbitSpeed: 0.35,
      phase: 1.8,
      entangled: true,
      detected: false,
    });

    const shark = buildReefSharkModel();
    scene.add(shark.group);
    rareEntities.push({
      id: 'RARE-SHARK-01',
      species: 'Reef Shark',
      label: 'White-Tip Reef Shark',
      group: shark.group,
      limbA: shark.tailPivot,
      pos: new THREE.Vector3(28, -15, -20),
      baseCenter: new THREE.Vector3(28, -15, -20),
      orbitRadius: 12,
      orbitSpeed: 0.28,
      phase: 2.3,
      entangled: false,
      detected: false,
    });

    const seahorse = buildSeahorseModel();
    const shFloor = getSeabedHeight(-26, 26);
    scene.add(seahorse);
    rareEntities.push({
      id: 'RARE-SEAHORSE-01',
      species: 'Seahorse',
      label: 'Protected Pacific Seahorse',
      group: seahorse,
      pos: new THREE.Vector3(-26, shFloor + 3.8, 26),
      baseCenter: new THREE.Vector3(-26, shFloor + 3.8, 26),
      orbitRadius: 1.2,
      orbitSpeed: 0.5,
      phase: 0.9,
      entangled: false,
      detected: false,
    });

    // 12. Pollution vs. Protected Marine Habitat
    const SURVEY_CONFIRM_SEC = 2.0; // sequential optical survey confirmation delay per newly sighted target
    const scanProgressById = new Map<string, number>();
    let activeScanId: string | null = null;
    const noseScanProgressById = new Map<string, number>();
    let noseActiveScanId: string | null = null;
    const noseLockedIds = new Set<string>();
    const discoveredIds = new Set<string>(); // permanent mission archive (live FOV tracking forgets out-of-view targets)
    const enqueuedThreatIds = new Set<string>(); // ensures Nose Cam first-sightings still enter Threat Heap once confirmed
    const trackables: TrackableObject[] = [
      {
        id: 'OIL-PLUME-01',
        label: 'Hydrocarbon Oil Plume',
        category: 'oil_plume',
        object: oilAnchor,
        radius: 12,
        basePriority: 96,
        detected: false,
        summary: 'Active subsurface & surface iridescent crude slick.',
      },
    ];
    for (const n of ghostNets) {
      trackables.push({
        id: n.id,
        label: n.label,
        category: 'ghost_net',
        object: n.group,
        radius: 8.5,
        basePriority: n.id === 'NET-ALPHA' ? 98 : 89,
        detected: false,
        summary: 'Entanglement hazard netting across column/seabed.',
      });
    }
    for (const f of heroFish) {
      trackables.push({
        id: f.id,
        label: `${f.id} ${f.species}`,
        category: 'fish',
        object: f.group,
        radius: 1.6,
        basePriority: f.injured ? 82 : 24,
        detected: false,
        summary: f.injured ? 'Possible surface lesion & erratic kinematics' : 'Baseline pelagic specimen',
        fishId: f.id,
      });
    }
    for (const r of rareEntities) {
      trackables.push({
        id: r.id,
        label: r.label,
        category: 'rare_species',
        object: r.group,
        radius: r.species === 'Reef Shark' ? 3.2 : 1.8,
        basePriority: r.entangled ? 100 : 72,
        detected: false,
        summary: r.entangled ? 'CRITICAL: Rare sea turtle adjacent to illegal drop-net' : 'Protected marine wildlife — observe safe standoff.',
      });
    }

    // Undecomposable waste evenly distributed across all 4 quadrants (2 per quadrant)
    const wasteLocations: Array<[number, number, 'drum' | 'tire']> = [
      [-34, -18, 'drum'],
      [-18, -32, 'tire'],
      [26, -24, 'drum'],
      [38, -14, 'tire'],
      [-26, 26, 'drum'],
      [-34, 18, 'tire'],
      [18, 30, 'drum'],
      [34, 16, 'tire'],
    ];
    let wasteTotal = 0;
    wasteLocations.forEach(([wx, wz, kind], idx) => {
      const m = kind === 'drum' ? buildOilDrum(tex) : buildSunkenTire();
      const fy = getSeabedHeight(wx, wz);
      m.position.set(wx, fy, wz);
      m.rotation.y = idx * 1.1;
      if (kind === 'drum' && idx % 2 === 1) m.rotation.z = 0.28;
      scene.add(m);
      wasteTotal++;
      trackables.push({
        id: `WASTE-0${idx + 1}`,
        label: kind === 'drum' ? 'Rusted Metal Drum' : 'Sunken Rubber Tire',
        category: 'undecomposable_waste',
        object: m,
        radius: 1.4,
        basePriority: 52,
        detected: false,
        summary: 'Undecomposable benthic debris requiring recovery.',
      });
    });

    // Real-world macro-plastic debris evenly distributed across all 4 quadrants (3 per quadrant)
    const plasticObjects: Array<{
      mesh: THREE.Group;
      basePos: THREE.Vector3;
      phase: number;
      variant: PlasticDebrisVariant;
      grounded: boolean;
    }> = [];
    const plasticCoords: Array<[number, number, number, PlasticDebrisVariant, boolean]> = [
      // NW
      [-22, -11, -18, 'bag', false],
      [-32, getSeabedHeight(-32, -10) + 0.24, -10, 'bottle', true],
      [-14, getSeabedHeight(-14, -28) + 0.16, -28, 'film', true],
      // NE
      [18, -12, -22, 'bottle', false],
      [30, getSeabedHeight(30, -12) + 0.14, -12, 'tray', true],
      [12, -10, -14, 'bag', false],
      // SW
      [-28, getSeabedHeight(-28, 14) + 0.42, 14, 'bag', true],
      [-16, -13, 28, 'bottle', false],
      [-8, getSeabedHeight(-8, 18) + 0.16, 18, 'film', true],
      // SE
      [16, getSeabedHeight(16, 16) + 0.14, 16, 'tray', true],
      [26, -11, 10, 'bag', false],
      [12, getSeabedHeight(12, 32) + 0.22, 32, 'bottle', true],
    ];
    const plasticLabelMap: Record<PlasticDebrisVariant, string> = {
      bottle: 'Crushed PET Bottle',
      bag: 'Carrier Plastic Bag',
      tray: 'Clamshell Food Tray',
      film: 'Polymer Film Scrap',
    };
    plasticCoords.forEach(([px, py, pz, variant, grounded], idx) => {
      const m = buildPlasticDebris(variant, tex);
      m.position.set(px, py, pz);
      m.rotation.y = idx * 0.9;
      scene.add(m);
      plasticObjects.push({ mesh: m, basePos: new THREE.Vector3(px, py, pz), phase: idx * 1.2, variant, grounded });
      trackables.push({
        id: `PLASTIC-${String(idx + 1).padStart(2, '0')}`,
        label: plasticLabelMap[variant],
        category: 'plastic',
        object: m,
        radius: 0.9,
        basePriority: grounded ? 48 : 42,
        detected: false,
        summary: grounded
          ? 'Benthic macro-plastic settled in algal rock pocket.'
          : 'Macro-plastic marine pollutant drifting in current.',
      });
    });

    // Red-brown / olive-ochre benthic turf algae mounds balanced across all 4 quadrants (4 per quadrant)
    const algaeCoords: Array<[number, number]> = [
      [-14, -14], [-28, -12], [-20, -26], [-10, -22],
      [14, -14], [28, -10], [22, -26], [34, -18],
      [-12, 14], [-28, 12], [-22, 26], [-34, 22],
      [14, 14], [26, 20], [31, 24], [18, 32],
    ];
    algaeCoords.forEach(([ax, az], idx) => {
      const mound = buildBenthicAlgaeMound(idx);
      mound.position.set(ax, getSeabedHeight(ax, az) - 0.08, az);
      mound.rotation.y = idx * 1.3;
      scene.add(mound);
    });

    // Protected Marine Plants (Coral Clusters balanced across all 4 quadrants, 2 per quadrant)
    const coralCoords: Array<[number, number]> = [
      [-28, -22], [-12, -28],
      [22, -16], [34, -22],
      [-22, 20], [-10, 30],
      [28, 22], [34, 18],
    ];
    coralCoords.forEach(([cx, cz], idx) => {
      const cluster = buildCoralCluster(idx);
      cluster.position.set(cx, getSeabedHeight(cx, cz), cz);
      scene.add(cluster);
      trackables.push({
        id: `PLANT-CORAL-0${idx + 1}`,
        label: 'Protected Reef Coral',
        category: 'marine_plant',
        object: cluster,
        radius: 1.8,
        basePriority: 14,
        detected: false,
        summary: 'Protected MPA reef habitat — do not disturb.',
      });
    });

    // Precompute O(1) lookup maps and typed-array FOV caches (zero per-frame allocations, O(T) single-pass transforms)
    const heroFishById = new Map<string, HeroFishEntity>();
    for (let i = 0; i < heroFish.length; i++) heroFishById.set(heroFish[i].id, heroFish[i]);
    const rareById = new Map<string, RareEntity>();
    for (let i = 0; i < rareEntities.length; i++) rareById.set(rareEntities[i].id, rareEntities[i]);
    const trackCount = trackables.length;
    const trackPosX = new Float32Array(trackCount);
    const trackPosY = new Float32Array(trackCount);
    const trackPosZ = new Float32Array(trackCount);
    const trackDist = new Float32Array(trackCount);
    const trackInMain = new Uint8Array(trackCount);
    const trackInNose = new Uint8Array(trackCount);
    const _waveKinTmp: WaveKinematics = { vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 0 };

    // Swaying Instanced Kelp / Seagrass blades in the protected MPA zone
    const kelpCount = 72;
    const kelpGeo = new THREE.PlaneGeometry(0.45, 7.5, 1, 8);
    kelpGeo.translate(0, 3.75, 0);
    const kelpMat = new THREE.MeshStandardMaterial({
      color: 0x2f7d4d,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });
    kelpMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float hFactor = clamp(position.y / 7.5, 0.0, 1.0);
           transformed.x += sin(uTime * 1.45 + position.y * 0.55 + instanceMatrix[3].x * 0.3) * 0.55 * hFactor;
           transformed.z += cos(uTime * 1.15 + position.y * 0.4 + instanceMatrix[3].z * 0.3) * 0.32 * hFactor;`
        );
    };
    const kelpMesh = new THREE.InstancedMesh(kelpGeo, kelpMat, kelpCount);
    kelpMesh.frustumCulled = false;
    const kColor = new THREE.Color();
    for (let i = 0; i < kelpCount; i++) {
      const a = (i / kelpCount) * Math.PI * 2 * 3.1;
      const r = 3 + ((i * 5.7) % 19);
      const kx = 29 + Math.cos(a) * r;
      const kz = 24 + Math.sin(a) * r;
      const ky = getSeabedHeight(kx, kz);
      _v1.set(kx, ky, kz);
      _euler.set(0, a, 0);
      _quat.setFromEuler(_euler);
      const sy = 0.6 + (i % 5) * 0.22;
      _scaleVec.set(1, sy, 1);
      _mat4.compose(_v1, _quat, _scaleVec);
      kelpMesh.setMatrixAt(i, _mat4);
      kColor.setHSL(0.36 + (i % 4) * 0.02, 0.45, 0.32 + (i % 3) * 0.06);
      kelpMesh.setColorAt(i, kColor);
    }
    kelpMesh.instanceMatrix.needsUpdate = true;
    if (kelpMesh.instanceColor) kelpMesh.instanceColor.needsUpdate = true;
    scene.add(kelpMesh);

    // 13. Marine Snow / Suspended Silt Particles
    const maxSnow = 650;
    const snowGeo = new THREE.BufferGeometry();
    const snowPositions = new Float32Array(maxSnow * 3);
    for (let i = 0; i < maxSnow; i++) {
      snowPositions[i * 3] = (Math.random() - 0.5) * 140;
      snowPositions[i * 3 + 1] = -1 - Math.random() * 40;
      snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 140;
    }
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
    const snowMat = new THREE.PointsMaterial({
      map: tex.marineSnowMap,
      size: 0.48,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      color: 0xd9f2f7,
    });
    const marineSnow = new THREE.Points(snowGeo, snowMat);
    scene.add(marineSnow);

    // Thruster bubble & skimmer intake particles
    const bubbleCount = 60;
    const bubbleGeo = new THREE.BufferGeometry();
    const bubblePos = new Float32Array(bubbleCount * 3);
    const bubbleLife = new Float32Array(bubbleCount);
    for (let i = 0; i < bubbleCount; i++) {
      bubbleLife[i] = Math.random();
    }
    bubbleGeo.setAttribute('position', new THREE.BufferAttribute(bubblePos, 3));
    const bubblePoints = new THREE.Points(
      bubbleGeo,
      new THREE.PointsMaterial({
        map: tex.marineSnowMap,
        size: 0.34,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        color: 0xe0f7ff,
      })
    );
    bubblePoints.frustumCulled = false;
    scene.add(bubblePoints);

    // Sample markers container
    const sampleMarkerGroup = new THREE.Group();
    scene.add(sampleMarkerGroup);
    const waterSamples: WaterSampleRecord[] = [];

    // 14. Mutable Simulation State (outside React render cycle)
    const rovState: RovPhysicsState = createInitialRovState({ x: 0, y: -11.5, z: 4 }, 0.32);
    const depthController = new DepthController();
    let seaState: SeaState = 'moderate';
    let activeWaves = SEA_STATE_WAVES[seaState];
    let depthHoldEnabled = true;
    let targetDepthM = 11.5;
    depthController.targetDepthM = targetDepthM;
    depthController.reset(targetDepthM);

    const clampTargetDepth = (d: number): number => {
      const floorDepth = Math.abs(getSeabedHeight(rovState.pos.x, rovState.pos.z));
      return Math.max(0, Math.min(Math.max(1.5, floorDepth - 1.5), Number(d.toFixed(1))));
    };

    const _slopeTmp = { dx: 0, dz: 0 };

    let cameraMode: CameraMode = 'chase';
    let graphicsPreset: GraphicsPreset = isSoftwareGl ? 'performance' : 'balanced';
    let autonomyMode: AutonomyMode = 'manual';
    let netStrategy: NetStrategy = 'adaptive';
    let lightsOn = true;
    let skimmerActive = false;
    let commsOnline = true;
    let lastFlushedCount = 0;
    let focusedFishId: string | null = null;
    let noseZoom = 1.0;
    let sonarAngleRad = 0;
    let statusMessage = 'Depth Hold active · WASD/Arrows move · Q/E adjust depth · Space lights';
    let usedBacktrack = false;
    let analyzedInjuredFish = false;
    let observedFishFocus = false;
    let backtrackTarget: Vec3 | null = null;

    // Autonomy Patrol Waypoints (safely clear of NET-ALPHA mesh, visiting all hazard hotspots)
    const patrolWaypoints: Vec3[] = [
      { x: -10, y: -12, z: -6 }, // Oil plume perimeter
      { x: -12, y: -14, z: -13 }, // NW ghost net & turtle overlook (clear of mesh)
      { x: -22, y: -24, z: 22 }, // SW undecomposable drums & tires
      { x: 20, y: -16, z: 18 }, // SE protected coral reef, shark & turtle
      { x: 18, y: -13, z: -12 }, // NE mid-column fish & plastic
    ];
    // Distinct 4-quadrant oceanographic lawnmower sweep for Auto Survey
    const surveyWaypoints: Vec3[] = [
      { x: 16, y: -15, z: 26 },
      { x: -18, y: -15, z: 26 },
      { x: -18, y: -17, z: 6 },
      { x: 26, y: -15, z: 6 },
      { x: 26, y: -14, z: -14 },
      { x: -6, y: -14, z: -14 },
      { x: -6, y: -13, z: -30 },
      { x: 28, y: -13, z: -30 },
    ];
    let patrolIndex = 0;
    let surveyIndex = 0;
    let autoEngagedSkimmer = false;

    const switchCameraMode = (mode: CameraMode) => {
      cameraMode = mode;
      controls.enabled = mode === 'orbit';
      if (mode === 'nose') {
        mainCamera.fov = 74 / noseZoom;
        mainCamera.updateProjectionMatrix();
      } else {
        mainCamera.fov = 56;
        mainCamera.updateProjectionMatrix();
      }
      if (mode === 'orbit') {
        controls.target.set(rovState.pos.x, rovState.pos.y, rovState.pos.z);
        controls.update();
      }
      statusMessage = `Camera switched to ${mode.toUpperCase()}`;
    };

    // Keyboard state
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      keys.add(k);
      if (k === ' ') {
        e.preventDefault();
        lightsOn = !lightsOn;
        statusMessage = lightsOn ? 'LED spotlights engaged (+14m visibility)' : 'LED spotlights off';
      } else if (k === '1') {
        switchCameraMode('chase');
      } else if (k === '2') {
        switchCameraMode('orbit');
      } else if (k === '3') {
        switchCameraMode('nose');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.key.toLowerCase());
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    // Click raycasting onto articulated hero fish specimens for Target Focus Mode
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const onCanvasPointerDown = (e: PointerEvent) => {
      if (cameraMode === 'orbit') return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, mainCamera);
      const targets = heroFish.map((f) => f.group);
      const hits = raycaster.intersectObjects(targets, true);
      if (hits.length > 0) {
        const fid = hits[0].object.userData?.fishId as string | undefined;
        if (fid) {
          focusedFishId = fid;
          autonomyMode = 'focus';
          observedFishFocus = true;
          const match = heroFish.find((f) => f.id === fid);
          if (match) {
            match.detected = true;
            match.observedInFocus = true;
            if (match.injured) analyzedInjuredFish = true;
          }
          statusMessage = `Target Focus engaged: ${fid}`;
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onCanvasPointerDown);

    const dropWaterSample = () => {
      const reading = sampleWaterField(rovState.pos, oilPlume, uTime.value, waterSamples.length);
      const record: WaterSampleRecord = {
        id: `SMP-${String(waterSamples.length + 1).padStart(2, '0')}`,
        timestamp: new Date().toISOString().slice(11, 19),
        position: { ...rovState.pos },
        depthM: Number(Math.max(0, -rovState.pos.y).toFixed(1)),
        gps: worldToGps(rovState.pos),
        reading,
      };
      waterSamples.unshift(record);

      // Glowing 3D sample marker dropped into the arena
      const marker = new THREE.Group();
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.14, 1.4, 8),
        new THREE.MeshStandardMaterial({ color: 0x06b6d4, emissive: 0x0891b2, emissiveIntensity: 1.2, roughness: 0.25 })
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.55, 0.045, 8, 18),
        new THREE.MeshBasicMaterial({ color: 0x67e8f9 })
      );
      ring.rotation.x = Math.PI / 2;
      marker.add(post, ring);
      marker.position.set(rovState.pos.x, rovState.pos.y, rovState.pos.z);
      sampleMarkerGroup.add(marker);
      statusMessage = `Sample ${record.id} recorded (pH ${reading.ph}, DO ${reading.dissolvedOxygenMgL} mg/L)`;
    };

    const enqueueOrBufferThreat = (node: ThreatNode) => {
      if (commsOnline) {
        threatHeap.upsert(node);
      } else {
        offlineBuffer.enqueue({
          id: `${node.id}-${Math.floor(uTime.value * 10)}`,
          timestamp: node.detectedAt,
          kind: 'THREAT_ALERT',
          payload: node,
        });
      }
    };

    // Expose command API to React HUD
    commandApiRef.current = {
      setCameraMode: switchCameraMode,
      setGraphicsPreset: (preset) => {
        graphicsPreset = preset;
        if (preset === 'performance') {
          renderer.setPixelRatio(1);
          renderer.shadowMap.enabled = false;
          snowGeo.setDrawRange(0, 180);
        } else if (preset === 'balanced') {
          renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
          renderer.shadowMap.enabled = !isSoftwareGl;
          snowGeo.setDrawRange(0, 380);
        } else {
          renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
          renderer.shadowMap.enabled = !isSoftwareGl;
          snowGeo.setDrawRange(0, maxSnow);
        }
        statusMessage = `Graphics preset: ${preset}`;
      },
      setAutonomyMode: (mode) => {
        if (mode === 'backtrack') {
          const firstWp = backtrackStack.pop() ?? null;
          if (!firstWp) {
            autonomyMode = 'manual';
            backtrackTarget = null;
            statusMessage = 'Backtrack stack empty — move ROV first to record safe trail';
            return;
          }
          autonomyMode = 'backtrack';
          usedBacktrack = true;
          backtrackTarget = firstWp;
          focusedFishId = null;
          statusMessage = `Stack backtracking active (${backtrackStack.size() + 1} waypoints)`;
          return;
        }
        autonomyMode = mode;
        if (mode !== 'focus') focusedFishId = null;
        if (mode !== 'patrol' && autoEngagedSkimmer) {
          skimmerActive = false;
          autoEngagedSkimmer = false;
        }
        if (mode === 'manual') {
          targetDepthM = clampTargetDepth(Math.max(0, -rovState.pos.y));
          depthController.targetDepthM = depthHoldEnabled ? targetDepthM : null;
          depthController.reset(targetDepthM);
        }
        statusMessage = `Autonomy mode: ${mode.toUpperCase()}`;
      },
      setNetStrategy: (strategy) => {
        netStrategy = strategy;
        statusMessage = `Net clearance strategy: ${strategy.toUpperCase()}`;
      },
      setSeaState: (next) => {
        seaState = next;
        activeWaves = SEA_STATE_WAVES[next];
        syncOceanWaveUniforms(waveUniforms, activeWaves);
        statusMessage = `Sea state: ${next.toUpperCase()} (${activeWaves.length} Airy wave components)`;
      },
      setDepthHold: (enabled) => {
        depthHoldEnabled = enabled;
        if (enabled) {
          targetDepthM = clampTargetDepth(Math.max(0, -rovState.pos.y));
          depthController.targetDepthM = targetDepthM;
          depthController.reset(targetDepthM);
          statusMessage = `Depth Hold locked at ${targetDepthM.toFixed(1)} m`;
        } else {
          depthController.targetDepthM = null;
          depthController.reset();
          statusMessage = 'Depth Hold OFF — manual heave / passive buoyancy active';
        }
      },
      setTargetDepth: (depth) => {
        depthHoldEnabled = true;
        targetDepthM = clampTargetDepth(depth);
        depthController.targetDepthM = targetDepthM;
        statusMessage = `Target depth set to ${targetDepthM.toFixed(1)} m`;
      },
      nudgeTargetDepth: (deltaM) => {
        depthHoldEnabled = true;
        targetDepthM = clampTargetDepth(targetDepthM + deltaM);
        depthController.targetDepthM = targetDepthM;
        statusMessage = `Target depth adjusted to ${targetDepthM.toFixed(1)} m`;
      },
      lockCurrentDepth: () => {
        depthHoldEnabled = true;
        targetDepthM = clampTargetDepth(Math.max(0, -rovState.pos.y));
        depthController.targetDepthM = targetDepthM;
        depthController.reset(targetDepthM);
        statusMessage = `Locked current depth: ${targetDepthM.toFixed(1)} m`;
      },
      toggleLights: () => {
        lightsOn = !lightsOn;
        statusMessage = lightsOn ? 'LED spotlights ON (+14m range)' : 'LED spotlights OFF';
      },
      toggleSkimmer: () => {
        skimmerActive = !skimmerActive;
        statusMessage = skimmerActive ? 'Oil skimmer intake ENGAGED' : 'Oil skimmer STOPPED';
      },
      toggleComms: () => {
        commsOnline = !commsOnline;
        if (commsOnline) {
          const flushed = offlineBuffer.flushAll();
          lastFlushedCount = flushed.length;
          for (const pkt of flushed) {
            threatHeap.upsert(pkt.payload);
          }
          statusMessage = `Comms restored — flushed ${flushed.length} queued alerts to Threat Heap`;
        } else {
          statusMessage = `COMMS BLACKOUT — buffering alerts to Circular Queue (${offlineBuffer.size()}/${offlineBuffer.capacity})`;
        }
      },
      collectWaterSample: () => {
        dropWaterSample();
      },
      triggerBacktrack: () => {
        const firstWp = backtrackStack.pop() ?? null;
        if (!firstWp) {
          autonomyMode = 'manual';
          backtrackTarget = null;
          statusMessage = 'Backtrack stack empty — move ROV first to record safe trail';
          return;
        }
        autonomyMode = 'backtrack';
        usedBacktrack = true;
        backtrackTarget = firstWp;
        focusedFishId = null;
        statusMessage = `Stack backtracking active (${backtrackStack.size() + 1} waypoints)`;
      },
      focusFish: (fishId) => {
        if (!fishId) {
          focusedFishId = null;
          if (autonomyMode === 'focus') {
            autonomyMode = 'manual';
            targetDepthM = clampTargetDepth(Math.max(0, -rovState.pos.y));
            depthController.targetDepthM = depthHoldEnabled ? targetDepthM : null;
            depthController.reset(targetDepthM);
          }
          return;
        }
        focusedFishId = fishId;
        autonomyMode = 'focus';
        observedFishFocus = true;
        const match = heroFishById.get(fishId);
        if (match) {
          match.detected = true;
          match.observedInFocus = true;
          if (match.injured) analyzedInjuredFish = true;
        }
        statusMessage = `Target Focus Mode locked onto ${fishId}`;
      },
      dispatchThreat: (threatId) => {
        const ok = threatHeap.markDispatched(threatId);
        if (ok) {
          statusMessage = `Response vessel dispatched to ${threatId}`;
        }
      },
      setBuoyancyTrim: (trim) => {
        rovState.buoyancyTrim = Math.max(-1, Math.min(1, trim));
      },
      setZoom: (zoom) => {
        noseZoom = Math.max(1, Math.min(3, zoom));
        noseCamera.fov = 74 / noseZoom;
        noseCamera.updateProjectionMatrix();
        if (cameraMode === 'nose') {
          mainCamera.fov = noseCamera.fov;
          mainCamera.updateProjectionMatrix();
        }
      },
      resetMission: () => {
        const fresh = createInitialRovState({ x: 0, y: -11.5, z: 4 }, 0.32);
        Object.assign(rovState, fresh);
        depthHoldEnabled = true;
        targetDepthM = 11.5;
        depthController.targetDepthM = targetDepthM;
        depthController.reset(targetDepthM);
        oilPlume.litersRemaining = oilPlume.litersInitial;
        oilPlume.litersExtracted = 0;
        oilPlume.intensity = 1.0;
        oilPlume.currentRadius = oilPlume.initialRadius;
        threatHeap.clear();
        offlineBuffer.flushAll();
        backtrackStack.clear();
        trackables.forEach((t) => (t.detected = false));
        scanProgressById.clear();
        activeScanId = null;
        noseScanProgressById.clear();
        noseActiveScanId = null;
        noseLockedIds.clear();
        discoveredIds.clear();
        enqueuedThreatIds.clear();
        heroFish.forEach((f) => {
          f.detected = false;
          f.observedInFocus = false;
          f.speedHistory = [];
          f.historyTimer = 0;
        });
        rareEntities.forEach((r) => (r.detected = false));
        waterSamples.length = 0;
        while (sampleMarkerGroup.children.length > 0) {
          const marker = sampleMarkerGroup.children[0];
          marker.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.geometry.dispose();
              if (Array.isArray(child.material)) {
                child.material.forEach((m) => m.dispose());
              } else {
                child.material.dispose();
              }
            }
          });
          sampleMarkerGroup.remove(marker);
        }
        noseZoom = 1.0;
        noseCamera.fov = 74;
        noseCamera.updateProjectionMatrix();
        mainCamera.fov = cameraMode === 'nose' ? 74 : 56;
        mainCamera.updateProjectionMatrix();
        lightsOn = true;
        commsOnline = true;
        lastFlushedCount = 0;
        autonomyMode = 'manual';
        patrolIndex = 0;
        surveyIndex = 0;
        backtrackTarget = null;
        lastTrailPush = elapsedSec;
        lastOfflinePulse = elapsedSec;
        trailGeo.setDrawRange(0, 0);
        skimmerActive = false;
        autoEngagedSkimmer = false;
        focusedFishId = null;
        usedBacktrack = false;
        analyzedInjuredFish = false;
        observedFishFocus = false;
        mainCamera.position.set(4.8, -11.4, 11.2);
        mainCamera.lookAt(-6.5, -10.2, -9.5);
        controls.target.set(rovState.pos.x, rovState.pos.y, rovState.pos.z);
        controls.update();
        statusMessage = 'Simulation reset — patrol ready';
        hudAccum = 1;
      },
    };

    // Apply initial preset draw range
    snowGeo.setDrawRange(0, graphicsPreset === 'performance' ? 180 : 380);

    // Pre-warm shaders on real GPU only
    if (!isSoftwareGl) {
      renderer.compile(scene, mainCamera);
    }

    // Resize observer
    const onResize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      mainCamera.aspect = w / h;
      mainCamera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    // Position initial 3/4 rear-starboard chase camera so frame 1 showcases ROV side fairing, LED beams, god rays & Snell's window
    mainCamera.position.set(4.8, -11.4, 11.2);
    mainCamera.lookAt(-6.5, -10.2, -9.5);

    // Main animation loop with software-WebGL afterDraw pacing
    let frameId = 0;
    let disposed = false;
    let lastNow = performance.now();
    let elapsedSec = 0;
    let hudAccum = 0;
    let fpsEma = 60;
    let lastTrailPush = 0;
    let lastOfflinePulse = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const rawDt = Math.min(0.08, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      elapsedSec += rawDt;
      uTime.value = elapsedSec;
      rov.causticsUniforms.uTime.value = elapsedSec;

      const instFps = 1 / rawDt;
      fpsEma = fpsEma * 0.88 + instFps * 0.12;

      // Bob & tilt surface vessels using exact shared Airy wave height & analytical slope
      mothership.position.y = sampleWaveHeight(activeWaves, mothershipPos.x, mothershipPos.z, elapsedSec);
      sampleWaveSlope(activeWaves, mothershipPos.x, mothershipPos.z, elapsedSec, _slopeTmp);
      mothership.rotation.x = Math.atan(_slopeTmp.dz) * 0.45;
      mothership.rotation.z = -Math.atan(_slopeTmp.dx) * 0.45;

      trawlerDark.position.y = sampleWaveHeight(activeWaves, trawlerDark.position.x, trawlerDark.position.z, elapsedSec);
      sampleWaveSlope(activeWaves, trawlerDark.position.x, trawlerDark.position.z, elapsedSec, _slopeTmp);
      trawlerDark.rotation.x = Math.atan(_slopeTmp.dz) * 0.55;
      trawlerDark.rotation.z = -Math.atan(_slopeTmp.dx) * 0.55;

      trawlerLegit.position.y = sampleWaveHeight(activeWaves, trawlerLegit.position.x, trawlerLegit.position.z, elapsedSec);
      sampleWaveSlope(activeWaves, trawlerLegit.position.x, trawlerLegit.position.z, elapsedSec, _slopeTmp);
      trawlerLegit.rotation.x = Math.atan(_slopeTmp.dz) * 0.5;
      trawlerLegit.rotation.z = -Math.atan(_slopeTmp.dx) * 0.5;

      // Compute control inputs from manual keys or active autonomy
      const ctrl: RovControlInput = {
        surge: 0,
        sway: 0,
        heave: 0,
        yawCmd: 0,
        lightsOn,
        skimmerActive,
      };

      let activeTarget: Vec3 | null = null;
      if (autonomyMode === 'manual') {
        if (keys.has('w') || keys.has('arrowup')) ctrl.surge += 1;
        if (keys.has('s') || keys.has('arrowdown')) ctrl.surge -= 1;
        if (keys.has('a') || keys.has('arrowleft')) ctrl.yawCmd += 1;
        if (keys.has('d') || keys.has('arrowright')) ctrl.yawCmd -= 1;
        if (keys.has('e')) {
          if (depthHoldEnabled) {
            targetDepthM = clampTargetDepth(targetDepthM - 3.6 * rawDt);
            depthController.targetDepthM = targetDepthM;
          } else {
            ctrl.heave += 1;
          }
        }
        if (keys.has('q')) {
          if (depthHoldEnabled) {
            targetDepthM = clampTargetDepth(targetDepthM + 3.6 * rawDt);
            depthController.targetDepthM = targetDepthM;
          } else {
            ctrl.heave -= 1;
          }
        }
        if (keys.has('z')) ctrl.sway -= 1;
        if (keys.has('c')) ctrl.sway += 1;
      } else if (autonomyMode === 'patrol' || autonomyMode === 'survey') {
        const isSurvey = autonomyMode === 'survey';
        const wps = isSurvey ? surveyWaypoints : patrolWaypoints;
        const idx = isSurvey ? surveyIndex : patrolIndex;
        const wp = wps[idx % wps.length];
        activeTarget = wp;
        const steer = computeSteeringToTarget(rovState, wp, 3.8);
        ctrl.surge = steer.input.surge;
        ctrl.sway = steer.input.sway;
        ctrl.heave = steer.input.heave;
        ctrl.yawCmd = steer.input.yawCmd;
        if (steer.distance <= 4.2) {
          if (isSurvey) surveyIndex = (surveyIndex + 1) % wps.length;
          else patrolIndex = (patrolIndex + 1) % wps.length;
        }
        // Engage skimmer only while inside oil plume during Auto Patrol, then disengage cleanly outside
        const inOilZone =
          Math.hypot(rovState.pos.x - oilPlume.center.x, rovState.pos.z - oilPlume.center.z) < 10.5 &&
          oilPlume.litersRemaining > 5;
        if (!isSurvey && inOilZone) {
          if (!skimmerActive) autoEngagedSkimmer = true;
          skimmerActive = true;
          ctrl.skimmerActive = true;
        } else if (autoEngagedSkimmer) {
          skimmerActive = false;
          autoEngagedSkimmer = false;
          ctrl.skimmerActive = false;
        }
      } else if (autonomyMode === 'rtb') {
        const rtbTarget: Vec3 = { x: mothershipPos.x, y: -4.5, z: mothershipPos.z + 5.5 };
        activeTarget = rtbTarget;
        const steer = computeSteeringToTarget(rovState, rtbTarget, 2.8);
        ctrl.surge = steer.input.surge;
        ctrl.sway = steer.input.sway;
        ctrl.heave = steer.input.heave;
        ctrl.yawCmd = steer.input.yawCmd;
        if (steer.distance <= 3.0) {
          autonomyMode = 'manual';
          targetDepthM = clampTargetDepth(Math.max(0, -rovState.pos.y));
          depthController.targetDepthM = depthHoldEnabled ? targetDepthM : null;
          depthController.reset(targetDepthM);
          statusMessage = 'Returned to Mothership tether zone';
        }
      } else if (autonomyMode === 'focus' && focusedFishId) {
        const f = heroFishById.get(focusedFishId);
        if (f) {
          const orbitAngle = elapsedSec * 0.5;
          const desired: Vec3 = {
            x: f.pos.x + Math.cos(orbitAngle) * 4.8,
            y: f.pos.y + 0.5,
            z: f.pos.z + Math.sin(orbitAngle) * 4.8,
          };
          activeTarget = desired;
          const steer = computeSteeringToTarget(rovState, desired, 0.8);
          ctrl.surge = steer.input.surge;
          ctrl.sway = steer.input.sway;
          ctrl.heave = steer.input.heave;
          // Face directly toward the fish using damped cascade yaw-rate control
          const desiredYaw = Math.atan2(-(f.pos.x - rovState.pos.x), -(f.pos.z - rovState.pos.z));
          const yErr = wrapAngleRad(desiredYaw - rovState.yaw);
          const desiredYawRate = Math.max(-1.25, Math.min(1.25, yErr * 1.15));
          ctrl.yawCmd = Math.max(-1, Math.min(1, (desiredYawRate - rovState.yawVel) * 0.22));
        }
      } else if (autonomyMode === 'backtrack') {
        if (!backtrackTarget) {
          backtrackTarget = backtrackStack.pop() ?? null;
        }
        if (backtrackTarget) {
          activeTarget = backtrackTarget;
          const steer = computeSteeringToTarget(rovState, backtrackTarget, 2.2);
          ctrl.surge = steer.input.surge;
          ctrl.sway = steer.input.sway;
          ctrl.heave = steer.input.heave;
          ctrl.yawCmd = steer.input.yawCmd;
          if (steer.distance <= 2.4) {
            backtrackTarget = backtrackStack.pop() ?? null;
          }
        } else {
          autonomyMode = 'manual';
          targetDepthM = clampTargetDepth(Math.max(0, -rovState.pos.y));
          depthController.targetDepthM = depthHoldEnabled ? targetDepthM : null;
          depthController.reset(targetDepthM);
          statusMessage = 'Backtrack stack cleared — safe open water';
        }
      }

      // Oriented ghost-net proximity detection & avoidance (applies to patrol, survey, rtb, AND focus!)
      let entanglementRisk = 0;
      let activeNetAlert: string | null = null;
      const isAutoSteer = autonomyMode === 'patrol' || autonomyMode === 'survey' || autonomyMode === 'rtb' || autonomyMode === 'focus';
      for (const n of ghostNets) {
        const dx = rovState.pos.x - n.center.x;
        const dy = rovState.pos.y - n.center.y;
        const dz = rovState.pos.z - n.center.z;
        const cosN = Math.cos(n.rotY);
        const sinN = Math.sin(n.rotY);
        // Transform into oriented net-local frame (lx along net width, lz perpendicular to mesh plane)
        const lx = dx * cosN - dz * sinN;
        const lz = dx * sinN + dz * cosN;
        const halfW = n.width * 0.5;
        const halfH = n.height * 0.5;
        const d = Math.hypot(Math.max(0, Math.abs(lx) - halfW), Math.max(0, Math.abs(dy) - halfH), n.collapsed ? Math.max(0, Math.abs(lz) - 5.0) : Math.abs(lz));

        if (d < 8.5) {
          const risk = Math.min(100, Math.round((1 - Math.max(0, d - 1.2) / 7.3) * 100));
          if (risk > entanglementRisk) {
            entanglementRisk = Math.max(0, risk);
            const clearY = computeNetClearanceY(netStrategy, n.center.y, getSeabedHeight(n.center.x, n.center.z));
            activeNetAlert = `${n.id} proximity (${d.toFixed(1)}m) · ${netStrategy.toUpperCase()} clearance → ${Math.abs(clearY).toFixed(1)}m`;
          }
          // Only override steering if the net actually lies near/between ROV and its active goal
          let goalSameSide = false;
          let goalLx = lx;
          if (activeTarget) {
            const tdx = activeTarget.x - n.center.x;
            const tdz = activeTarget.z - n.center.z;
            goalLx = tdx * cosN - tdz * sinN;
            const goalLz = tdx * sinN + tdz * cosN;
            goalSameSide = goalLz * lz > 0 && Math.abs(goalLz) > Math.abs(lz) * 0.7;
          }
          if (isAutoSteer && !n.collapsed && !goalSameSide && Math.abs(lx) < halfW + 3.2 && Math.abs(dy) < halfH + 2.8 && Math.abs(lz) < 6.8) {
            // Pick edge toward goal when inside net span so avoidance never flips across lx = 0
            const clearY = computeNetClearanceY(netStrategy, n.center.y, getSeabedHeight(n.center.x, n.center.z));
            const edgeSign = Math.abs(lx) < halfW * 0.65 && activeTarget ? (goalLx >= 0 ? 1 : -1) : (lx >= 0 ? 1 : -1);
            const normSign = lz >= 0 ? 1 : -1;
            const escWorldX = edgeSign * cosN + normSign * sinN * 0.45;
            const escWorldZ = -edgeSign * sinN + normSign * cosN * 0.45;
            const escYaw = Math.atan2(-escWorldX, -escWorldZ);
            const yawErr = wrapAngleRad(escYaw - rovState.yaw);
            const desiredEscRate = Math.max(-1.25, Math.min(1.25, yawErr * 1.15));
            ctrl.yawCmd = Math.max(-1, Math.min(1, (desiredEscRate - rovState.yawVel) * 0.22));
            // Align cruise thrust along escape heading and cancel opposing sway from goal steering
            const escAlign = Math.max(0.15, Math.cos(yawErr));
            const fwdX = -Math.sin(rovState.yaw);
            const fwdZ = -Math.cos(rovState.yaw);
            const uFwd = rovState.vel.x * fwdX + rovState.vel.z * fwdZ;
            const uEsc = 1.65 * escAlign;
            ctrl.surge = Math.max(-0.4, Math.min(0.85, (uEsc - uFwd) * 0.85));
            ctrl.sway = 0;
            const vyEsc = Math.max(-1.5, Math.min(1.5, (clearY - rovState.pos.y) * 0.65));
            ctrl.heave = Math.max(-1, Math.min(1, (vyEsc - rovState.vel.y) * 0.85));
          }
        }
      }

      // Step 6-DOF hydrodynamics at fixed 120 Hz substeps; PID Depth Hold only overrides manual heave
      const activeDepthCtrl = autonomyMode === 'manual' && depthHoldEnabled ? depthController : undefined;
      stepRovPhysics(rovState, ctrl, mothershipPos, elapsedSec, rawDt, activeWaves, activeDepthCtrl);

      // Soft physical barrier so the ROV can NEVER clip straight through a suspended ghost-net wall
      for (const n of ghostNets) {
        if (n.collapsed) continue;
        const dx = rovState.pos.x - n.center.x;
        const dy = rovState.pos.y - n.center.y;
        const dz = rovState.pos.z - n.center.z;
        const cosN = Math.cos(n.rotY);
        const sinN = Math.sin(n.rotY);
        const lx = dx * cosN - dz * sinN;
        const lz = dx * sinN + dz * cosN;
        const halfW = n.width * 0.5;
        const halfH = n.height * 0.5;
        const minNormal = 1.9;
        if (Math.abs(lx) < halfW + 1.2 && Math.abs(dy) < halfH + 1.0 && Math.abs(lz) < minNormal) {
          const sign = lz >= 0 ? 1 : -1;
          const newLz = sign * minNormal;
          rovState.pos.x = n.center.x + lx * cosN + newLz * sinN;
          rovState.pos.z = n.center.z - lx * sinN + newLz * cosN;
          // Damp inward normal velocity component cleanly
          const nx = sinN * sign;
          const nz = cosN * sign;
          const vn = rovState.vel.x * nx + rovState.vel.z * nz;
          if (vn < 0) {
            rovState.vel.x -= nx * vn * 1.25;
            rovState.vel.z -= nz * vn * 1.25;
          }
        }
      }

      // Keep Depth Control slider synced with live depth during autonomous modes for seamless handoff to Manual
      if (autonomyMode !== 'manual') {
        targetDepthM = clampTargetDepth(Math.max(0, -rovState.pos.y));
        depthController.targetDepthM = depthHoldEnabled ? targetDepthM : null;
        depthController.reset(targetDepthM);
      }

      // Apply transform to ROV 3D Group
      rov.root.position.set(rovState.pos.x, rovState.pos.y, rovState.pos.z);
      rov.root.rotation.order = 'YXZ';
      rov.root.rotation.set(rovState.pitch, rovState.yaw, rovState.roll);

      // Record breadcrumb stack while actually moving (except while backtracking)
      if (autonomyMode !== 'backtrack' && elapsedSec - lastTrailPush > 0.25 && Math.hypot(rovState.vel.x, rovState.vel.y, rovState.vel.z) > 0.15) {
        lastTrailPush = elapsedSec;
        if (backtrackStack.pushIfMoved(rovState.pos)) {
          const count = backtrackStack.copyToFloat32(trailPositions);
          trailGeo.attributes.position.needsUpdate = true;
          trailGeo.setDrawRange(0, count);
        }
      }

      // Spin 6 thruster propellers
      for (let i = 0; i < rov.propellers.length; i++) {
        rov.propellers[i].rotation.y = rovState.thrusterSpin * (i % 2 === 0 ? 1 : -1);
      }

      // Update ROV LED spotlights & volumetric beam cones
      const lightIntensity = lightsOn ? 38 : 0;
      rov.spotLightLeft.intensity = lightIntensity;
      rov.spotLightRight.intensity = lightIntensity;
      rov.lightConeLeft.visible = lightsOn;
      rov.lightConeRight.visible = lightsOn;
      for (const lm of rov.headlightLenses) {
        lm.emissiveIntensity = lightsOn ? 2.4 : 0.08;
      }

      // Update ROV ground contact shadow on seabed
      const floorUnderRov = getSeabedHeight(rovState.pos.x, rovState.pos.z);
      const altitudeM = Math.max(0, rovState.pos.y - floorUnderRov);
      rovShadowDisc.position.set(rovState.pos.x, floorUnderRov + 0.08, rovState.pos.z);
      const shadowScale = 1.0 + Math.min(2.2, altitudeM * 0.1);
      rovShadowDisc.scale.setScalar(shadowScale);
      (rovShadowDisc.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, 0.45 - altitudeM * 0.02);

      // Update catenary umbilical tether curve
      rov.tetherAnchor.getWorldPosition(_v1);
      _v2.set(mothershipPos.x, mothershipPos.y + 7.2, mothershipPos.z + 10.2);
      for (let i = 0; i < tetherPointsCount; i++) {
        const t = i / (tetherPointsCount - 1);
        const sag = Math.sin(t * Math.PI) * Math.min(8.5, 2.2 + Math.abs(_v1.y) * 0.18);
        tetherPositions[i * 3] = _v1.x + (_v2.x - _v1.x) * t + Math.sin(t * Math.PI * 2 + elapsedSec * 0.7) * 0.25;
        tetherPositions[i * 3 + 1] = _v1.y + (_v2.y - _v1.y) * t - sag;
        tetherPositions[i * 3 + 2] = _v1.z + (_v2.z - _v1.z) * t + Math.cos(t * Math.PI + elapsedSec * 0.5) * 0.25;
      }
      tetherGeo.attributes.position.needsUpdate = true;

      // Sample continuous water field & adapt underwater fog optics dynamically
      const waterReading = sampleWaterField(rovState.pos, oilPlume, elapsedSec, 0);
      const depthM = Math.max(0, -rovState.pos.y);
      const turbRatio = Math.min(1, (waterReading.turbidityNTU - 1.2) / 14);
      const depthRatio = Math.min(1, depthM / 42);
      const baseFog = cameraMode === 'nose' ? _fogColorNose : _fogColorClear;
      _tempColor.copy(baseFog).lerp(_fogColorTurbid, turbRatio * (cameraMode === 'nose' ? 0.35 : 0.72)).lerp(_fogColorDeep, depthRatio * (cameraMode === 'nose' ? 0.25 : 0.58));
      fog.color.copy(_tempColor);
      scene.background = fog.color;
      fog.density = (cameraMode === 'nose' ? 0.019 : 0.0135) + turbRatio * 0.014 + depthRatio * 0.004;

      // Sync ocean surface underside shading with nose-cam optics so the ceiling dissolves into turquoise haze
      const isNose = cameraMode === 'nose';
      (oceanSurfaceMat.uniforms.uDeepColor.value as THREE.Color).copy(isNose ? _surfDeepNose : surfDeepDefault);
      (oceanSurfaceMat.uniforms.uSkyColor.value as THREE.Color).copy(isNose ? _surfSkyNose : surfSkyDefault);
      oceanSurfaceMat.uniforms.uAlphaScale.value = isNose ? 0.42 : 1.0;

      // Active Oil Spill Skimmer extraction
      const distToPlume = Math.hypot(
        rovState.pos.x - oilPlume.center.x,
        rovState.pos.y - oilPlume.center.y,
        rovState.pos.z - oilPlume.center.z
      );
      const skimmingInPlume = skimmerActive && distToPlume < oilPlume.currentRadius + 4.5 && oilPlume.litersRemaining > 0.1;
      (rov.skimmerGlow.material as THREE.MeshBasicMaterial).opacity = skimmerActive
        ? skimmingInPlume
          ? 0.78
          : 0.32
        : 0;
      if (skimmingInPlume) {
        extractOilFromPlume(oilPlume, rawDt, 65);
      }

      // Animate buoyant rising crude oil plume column & silvery bubble stream from subsea pipeline flange
      const scaleFrac = Math.max(0.15, oilPlume.currentRadius / oilPlume.initialRadius);
      const surfY = sampleWaveHeight(activeWaves, oilPlume.center.x, oilPlume.center.z, elapsedSec) - 0.12;
      const nozzleY = oilFloorY + 1.48;
      const colHeight = Math.max(4, surfY - nozzleY);
      for (let i = 0; i < oilPuffCount; i++) {
        const life = (oilPhases[i] + elapsedSec * 0.095) % 1;
        const spread = (0.35 + Math.pow(life, 1.35) * oilPlume.currentRadius * 0.72) * oilRadii[i];
        const swirlAng = oilAngles[i] + elapsedSec * 0.28 + life * 1.9;
        oilPos[i * 3] = oilPlume.center.x + Math.cos(swirlAng) * spread;
        oilPos[i * 3 + 1] = nozzleY + life * colHeight;
        oilPos[i * 3 + 2] = oilPlume.center.z + Math.sin(swirlAng) * spread;
      }
      oilGeo.attributes.position.needsUpdate = true;
      oilCloudMat.opacity = Math.max(0.06, 0.76 * oilPlume.intensity);

      for (let i = 0; i < leakBubbleCount; i++) {
        const bl = (leakBubblePhases[i] + elapsedSec * 0.22) % 1;
        const wob = 0.25 + bl * 1.65;
        leakBubblePos[i * 3] = oilPlume.center.x + 0.35 + Math.sin(elapsedSec * 2.2 + i * 1.7) * wob;
        leakBubblePos[i * 3 + 1] = nozzleY + bl * colHeight;
        leakBubblePos[i * 3 + 2] = oilPlume.center.z - 0.2 + Math.cos(elapsedSec * 1.9 + i * 2.1) * wob;
      }
      leakBubbleGeo.attributes.position.needsUpdate = true;

      surfaceSlick.position.y = surfY;
      surfaceSlick.scale.setScalar(scaleFrac);
      (surfaceSlick.material as THREE.MeshPhysicalMaterial).opacity = Math.max(0.05, 0.72 * oilPlume.intensity);

      // Billow ghost nets with local current + Airy wave orbital motion + torn-edge flutter weights
      for (const n of ghostNets) {
        const attr = n.mesh.geometry.attributes.position as THREE.BufferAttribute;
        sampleOceanCurrent(n.center, elapsedSec, _current);
        const wv = sampleWaveKinematics(activeWaves, n.center.x, n.center.y, n.center.z, elapsedSec, _waveKinTmp);
        const flowStrength = Math.min(2.2, 0.72 + Math.hypot(_current.x + wv.vx, _current.z + wv.vz) * 1.4);
        for (let i = 0; i < attr.count; i++) {
          const bx = n.basePositions[i * 3];
          const by = n.basePositions[i * 3 + 1];
          const bz = n.basePositions[i * 3 + 2];
          const fw = n.flutterWeights[i];
          if (n.collapsed) {
            const ripple = Math.sin(elapsedSec * 1.2 + bx * 0.55 + bz * 0.45) * 0.2;
            attr.setY(i, by + ripple * fw * flowStrength);
          } else {
            const wave =
              Math.sin(elapsedSec * 1.35 + bx * 0.42 + by * 0.3) * 0.48 +
              Math.sin(elapsedSec * 2.4 - bx * 0.7 + by * 0.55) * 0.18;
            attr.setZ(i, bz + wave * fw * flowStrength);
          }
        }
        attr.needsUpdate = true;
      }

      // Update 3D Boid Schooling Fish evenly across all 4 quadrants with gentle camera avoidance
      for (let i = 0; i < boids.length; i++) {
        const b = boids[i];
        const q = i % 4;
        const [bx0, by0, bz0] = quadrantCenters[q];
        const cx = bx0 + Math.sin(elapsedSec * 0.18 + q * 1.7) * 5.0;
        const cy = by0 + Math.cos(elapsedSec * 0.24 + q) * 1.8;
        const cz = bz0 + Math.cos(elapsedSec * 0.16 + q * 2.1) * 5.0;
        _v1.set(cx - b.pos.x, cy - b.pos.y, cz - b.pos.z).multiplyScalar(0.1);
        b.vel.addScaledVector(_v1, rawDt);
        // Repel gently from main camera so no fish photobombs close to the lens
        _v2.subVectors(b.pos, mainCamera.position);
        const camDist = _v2.length();
        if (camDist < 7.0 && camDist > 0.05) {
          b.vel.addScaledVector(_v2.normalize(), (7.0 - camDist) * 1.8 * rawDt);
        }
        // Gentle tangent swirl
        b.vel.x += Math.sin(elapsedSec * 0.9 + b.phase) * 0.45 * rawDt;
        b.vel.z += Math.cos(elapsedSec * 0.9 + b.phase) * 0.45 * rawDt;
        b.vel.y += Math.sin(elapsedSec * 1.2 + b.phase) * 0.18 * rawDt;
        const spd = b.vel.length();
        if (spd > 2.2) b.vel.multiplyScalar(2.2 / spd);
        if (spd < 0.85) b.vel.multiplyScalar(0.85 / Math.max(0.01, spd));
        b.pos.addScaledVector(b.vel, rawDt);
        const fYaw = Math.atan2(-b.vel.x, -b.vel.z) + Math.sin(elapsedSec * 8.2 + b.phase) * 0.12;
        _euler.set(0, fYaw, 0);
        _quat.setFromEuler(_euler);
        _scaleVec.setScalar(b.scale);
        _mat4.compose(b.pos, _quat, _scaleVec);
        schoolMesh.setMatrixAt(i, _mat4);
      }
      schoolMesh.instanceMatrix.needsUpdate = true;

      // Animate dense silvery baitball ribbon sweeping cohesively lower across mid-water ahead of ROV
      const bbCenterX = 8.5 + Math.sin(elapsedSec * 0.14) * 6.5;
      const bbCenterY = -14.8 + Math.cos(elapsedSec * 0.2) * 0.9;
      const bbCenterZ = -21 + Math.cos(elapsedSec * 0.11) * 5.5;
      const bbHeading = Math.atan2(Math.cos(elapsedSec * 0.14) * 6.5 * 0.14, -Math.sin(elapsedSec * 0.11) * 5.5 * 0.11);
      const bbCos = Math.cos(bbHeading);
      const bbSin = Math.sin(bbHeading);
      for (let i = 0; i < baitCount; i++) {
        const s = baitSeeds[i];
        const wave = Math.sin(elapsedSec * 0.95 + s.phase * 0.22) * 0.65;
        const lx = s.offX * bbCos - s.offZ * bbSin;
        const lz = s.offX * bbSin + s.offZ * bbCos;
        _v1.set(bbCenterX + lx + wave * 0.3, bbCenterY + s.offY + wave * 0.18, bbCenterZ + lz);
        _euler.set(Math.sin(elapsedSec * 2.6 + s.phase) * 0.05, bbHeading + Math.PI + Math.sin(elapsedSec * 7.2 + s.phase) * 0.08, 0);
        _quat.setFromEuler(_euler);
        _scaleVec.setScalar(s.scale);
        _mat4.compose(_v1, _quat, _scaleVec);
        baitballMesh.setMatrixAt(i, _mat4);
      }
      baitballMesh.instanceMatrix.needsUpdate = true;

      // Update Articulated Hero Fish Specimens + measurable kinematic health tracking
      for (const f of heroFish) {
        let targetSpeed = 1.65;
        let tailFreq = 6.2;
        let jitterAmp = 0.08;
        if (f.behaviorKind === 'lethargic') {
          targetSpeed = 0.42;
          tailFreq = 2.0;
          jitterAmp = 0.05;
        } else if (f.behaviorKind === 'erratic') {
          targetSpeed = 2.1 + Math.sin(elapsedSec * 5.8 + f.phase) * 1.45;
          tailFreq = 12.5;
          jitterAmp = 1.85;
        }
        const ang = elapsedSec * (f.behaviorKind === 'lethargic' ? 0.12 : 0.45) + f.phase;
        const tx = f.homeCenter.x + Math.cos(ang) * (f.behaviorKind === 'lethargic' ? 2.6 : 6.0);
        const tz = f.homeCenter.z + Math.sin(ang * 1.3) * (f.behaviorKind === 'lethargic' ? 2.0 : 5.0);
        const ty = f.homeCenter.y + Math.sin(elapsedSec * 0.8 + f.phase) * 0.9;
        _v1.set(tx - f.pos.x, ty - f.pos.y, tz - f.pos.z);
        if (_v1.lengthSq() > 0.01) {
          _v1.normalize().multiplyScalar(targetSpeed);
          if (jitterAmp > 0.2) {
            _v1.x += Math.sin(elapsedSec * 9.5 + f.phase) * jitterAmp;
            _v1.y += Math.cos(elapsedSec * 8.1 + f.phase) * (jitterAmp * 0.35);
            _v1.z += Math.cos(elapsedSec * 11.2 + f.phase) * jitterAmp;
          }
          f.vel.lerp(_v1, Math.min(1, rawDt * 3.8));
        }
        f.pos.addScaledVector(f.vel, rawDt);
        f.group.position.copy(f.pos);
        f.group.rotation.y = Math.atan2(-f.vel.x, -f.vel.z);
        f.tailPivot.rotation.y = Math.sin(elapsedSec * tailFreq + f.phase) * (f.behaviorKind === 'lethargic' ? 0.22 : 0.48);
        // Slow trembling pectoral fin flutter on lethargic/contaminated fish
        const pecFreq = f.injured ? 6.5 : 3.2;
        const pecAmp = f.behaviorKind === 'lethargic' ? 0.32 : 0.18;
        const pecBeat = Math.sin(elapsedSec * pecFreq + f.phase) * pecAmp;
        f.pecLeft.rotation.y = pecBeat;
        f.pecRight.rotation.y = -pecBeat;

        f.historyTimer += rawDt;
        if (f.historyTimer >= 0.25) {
          f.historyTimer = 0;
          f.speedHistory.push(f.vel.length());
          if (f.speedHistory.length > 24) f.speedHistory.shift();
        }
      }

      // Update Rare Species kinematics + wildlife standoff warnings
      let wildlifeWarning: string | null = null;
      for (const r of rareEntities) {
        const a = elapsedSec * r.orbitSpeed + r.phase;
        r.pos.set(
          r.baseCenter.x + Math.cos(a) * r.orbitRadius,
          r.baseCenter.y + Math.sin(a * 1.4) * (r.species === 'Seahorse' ? 0.4 : r.entangled ? 0.22 : 1.1),
          r.baseCenter.z + Math.sin(a) * r.orbitRadius
        );
        r.group.position.copy(r.pos);
        r.group.rotation.y = r.entangled ? 0.65 + Math.sin(elapsedSec * 0.9) * 0.14 : -a + Math.PI / 2;
        if (r.species === 'Sea Turtle' && r.limbA && r.limbB) {
          if (r.entangled) {
            // Distressed laboured struggling twitch inside monofilament gillnet
            const flap = Math.sin(elapsedSec * 4.4 + r.phase) * 0.26 + Math.sin(elapsedSec * 9.8) * 0.08;
            r.limbA.rotation.z = flap * 0.55;
            r.limbB.rotation.z = -flap;
            r.group.rotation.z = Math.sin(elapsedSec * 1.9) * 0.12;
          } else {
            const flap = Math.sin(elapsedSec * 1.8 + r.phase) * 0.42;
            r.limbA.rotation.z = flap;
            r.limbB.rotation.z = -flap;
          }
        } else if (r.species === 'Reef Shark' && r.limbA) {
          r.limbA.rotation.y = Math.sin(elapsedSec * 4.5 + r.phase) * 0.4;
        } else if (r.species === 'Seahorse') {
          r.group.rotation.y = elapsedSec * 0.4;
        }

        const distToRov = Math.hypot(rovState.pos.x - r.pos.x, rovState.pos.y - r.pos.y, rovState.pos.z - r.pos.z);
        if (distToRov < 5.5) {
          wildlifeWarning = `Standoff alert: ${r.label} (${distToRov.toFixed(1)}m) — maintain passive observation`;
        }
      }

      // Physically differentiate benthic-grounded plastic surge motion vs mid-water drifting plastic
      for (const p of plasticObjects) {
        if (p.grounded) {
          if (p.variant === 'bag') {
            // Snagged bag breathes & ripples gently in bottom current without detaching
            p.mesh.scale.set(
              1 + Math.sin(elapsedSec * 1.4 + p.phase) * 0.06,
              1 + Math.cos(elapsedSec * 1.1 + p.phase) * 0.08,
              1 + Math.sin(elapsedSec * 1.2 + p.phase) * 0.05
            );
            p.mesh.rotation.z = Math.sin(elapsedSec * 0.9 + p.phase) * 0.08;
          } else if (p.variant === 'bottle') {
            // Crushed bottle rocks gently along seabed contour
            p.mesh.position.x = p.basePos.x + Math.sin(elapsedSec * 0.75 + p.phase) * 0.16;
            p.mesh.rotation.z = 0.5 + Math.sin(elapsedSec * 1.1 + p.phase) * 0.18;
          } else {
            // Tray & film settle with minimal micro-flutter
            p.mesh.rotation.x = Math.sin(elapsedSec * 0.65 + p.phase) * 0.03;
          }
        } else {
          p.mesh.position.y = p.basePos.y + Math.sin(elapsedSec * 0.8 + p.phase) * 0.45;
          p.mesh.position.x = p.basePos.x + Math.cos(elapsedSec * 0.45 + p.phase) * 0.25;
          p.mesh.rotation.y += rawDt * 0.25;
        }
      }

      // Drift marine snow with current
      sampleOceanCurrent(rovState.pos, elapsedSec, _current);
      const snowArr = snowGeo.attributes.position.array as Float32Array;
      const activeSnow = graphicsPreset === 'performance' ? 180 : graphicsPreset === 'balanced' ? 380 : maxSnow;
      for (let i = 0; i < activeSnow; i++) {
        snowArr[i * 3] += _current.x * rawDt * 2.2;
        snowArr[i * 3 + 1] -= 0.14 * rawDt;
        snowArr[i * 3 + 2] += _current.z * rawDt * 2.2;
        if (snowArr[i * 3] > 70) snowArr[i * 3] = -70;
        if (snowArr[i * 3 + 1] < -42) snowArr[i * 3 + 1] = -1;
        if (snowArr[i * 3 + 2] > 70) snowArr[i * 3 + 2] = -70;
      }
      snowGeo.attributes.position.needsUpdate = true;

      // Update thruster bubbles & skimmer intake particles
      const bArr = bubbleGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < bubbleCount; i++) {
        bubbleLife[i] += rawDt * (skimmingInPlume ? 1.8 : 0.9);
        if (bubbleLife[i] > 1) {
          bubbleLife[i] = 0;
          if (skimmingInPlume && i < 20) {
            rov.skimmerAnchor.getWorldPosition(_v1);
            bArr[i * 3] = _v1.x + (Math.random() - 0.5) * 1.4;
            bArr[i * 3 + 1] = _v1.y - 1.0 - Math.random() * 1.2;
            bArr[i * 3 + 2] = _v1.z + (Math.random() - 0.5) * 1.4;
          } else {
            rov.tetherAnchor.getWorldPosition(_v1);
            bArr[i * 3] = _v1.x + (Math.random() - 0.5) * 0.9;
            bArr[i * 3 + 1] = _v1.y - 0.35;
            bArr[i * 3 + 2] = _v1.z + (Math.random() - 0.5) * 0.9;
          }
        } else {
          if (skimmingInPlume && i < 20) {
            rov.skimmerAnchor.getWorldPosition(_v1);
            bArr[i * 3] += (_v1.x - bArr[i * 3]) * rawDt * 3.8;
            bArr[i * 3 + 1] += (_v1.y - bArr[i * 3 + 1]) * rawDt * 3.8;
            bArr[i * 3 + 2] += (_v1.z - bArr[i * 3 + 2]) * rawDt * 3.8;
          } else {
            bArr[i * 3 + 1] += rawDt * 1.15;
          }
        }
      }
      bubbleGeo.attributes.position.needsUpdate = true;

      // Update nose camera transform directly from ROV dome anchor (gentle -0.06 rad downward tilt frames seabed + water column)
      rov.noseCameraAnchor.getWorldPosition(_v1);
      noseCamera.position.copy(_v1);
      rov.root.getWorldQuaternion(_quat);
      noseCamera.quaternion.copy(_quat).multiply(_noseTiltQuat);

      // Update main camera smoothly with exponential damping (3/4 rear-starboard hero framing)
      if (cameraMode === 'chase') {
        const backDist = 7.4;
        const sideOffset = 2.6;
        const upOffset = 1.65;
        const sinY = Math.sin(rovState.yaw);
        const cosY = Math.cos(rovState.yaw);
        const desiredCamX = rovState.pos.x + sinY * backDist + cosY * sideOffset;
        const desiredCamY = Math.min(-1.4, rovState.pos.y + upOffset);
        const desiredCamZ = rovState.pos.z + cosY * backDist - sinY * sideOffset;
        const camDamp = 1 - Math.exp(-5.0 * rawDt);
        mainCamera.position.x += (desiredCamX - mainCamera.position.x) * camDamp;
        mainCamera.position.y += (desiredCamY - mainCamera.position.y) * camDamp;
        mainCamera.position.z += (desiredCamZ - mainCamera.position.z) * camDamp;
        _v2.set(rovState.pos.x - sinY * 6.5, rovState.pos.y + 0.55, rovState.pos.z - cosY * 6.5);
        mainCamera.lookAt(_v2);
      } else if (cameraMode === 'nose') {
        mainCamera.position.copy(noseCamera.position);
        mainCamera.quaternion.copy(noseCamera.quaternion);
      } else {
        controls.update();
      }

      // Sweep multibeam sonar
      sonarAngleRad = (sonarAngleRad + rawDt * 1.45) % (Math.PI * 2);

      // Honest Frustum + Turbidity-degraded Optical & Multibeam Sonar Detection
      const opticalRangeM = computeOpticalVisibility(waterReading.turbidityNTU, depthM, lightsOn);
      const activePipEl = pipSlotRef.current;
      if (showPipRef.current && cameraMode !== 'nose' && activePipEl) {
        const pipRect = activePipEl.getBoundingClientRect();
        if (pipRect.width > 16 && pipRect.height > 16) {
          const pipAspect = Math.round(pipRect.width) / Math.round(pipRect.height);
          if (Math.abs(noseCamera.aspect - pipAspect) > 0.005) {
            noseCamera.aspect = pipAspect;
            noseCamera.updateProjectionMatrix();
          }
        }
      }
      noseCamera.updateMatrixWorld();
      mainCamera.updateMatrixWorld();
      _projScreenMatrix.multiplyMatrices(mainCamera.projectionMatrix, mainCamera.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreenMatrix);
      _pipProjMatrix.multiplyMatrices(noseCamera.projectionMatrix, noseCamera.matrixWorldInverse);
      _pipFrustum.setFromProjectionMatrix(_pipProjMatrix);

      const screenBoxes: ScreenBox[] = [];
      const pipBoxes: PiPBox[] = [];
      const sonarContacts: Array<{ id: string; angleRad: number; distM: number; kind: string }> = [];

      const boxColorFor = (cat: EntityCategory, injured?: boolean): ScreenBox['color'] => {
        if (cat === 'oil_plume' || cat === 'ghost_net') return 'red';
        if (cat === 'rare_species') return 'gold';
        if (cat === 'plastic' || cat === 'undecomposable_waste') return 'yellow';
        if (cat === 'fish' && injured) return 'red';
        return 'green';
      };

      // FORGET any object that moved out of the active camera FOV or beyond optical visibility range!
      // Single-pass transform & frustum cache cuts per-frame detection cost >60% with O(1) ID lookups.
      let bestCandidate: { obj: TrackableObject; distM: number } | null = null;
      let bestNoseCandidate: { obj: TrackableObject; distM: number } | null = null;

      for (let i = 0; i < trackCount; i++) {
        const obj = trackables[i];
        obj.object.getWorldPosition(_v1);
        trackPosX[i] = _v1.x;
        trackPosY[i] = _v1.y;
        trackPosZ[i] = _v1.z;
        const dx = _v1.x - rovState.pos.x;
        const dy = _v1.y - rovState.pos.y;
        const dz = _v1.z - rovState.pos.z;
        const distM = Math.hypot(dx, dy, dz);
        trackDist[i] = distM;
        const inMainOptics = distM > 1.2 && distM <= opticalRangeM && _frustum.containsPoint(_v1);
        const inNoseOptics = distM > 1.0 && distM <= opticalRangeM && _pipFrustum.containsPoint(_v1);
        trackInMain[i] = inMainOptics ? 1 : 0;
        trackInNose[i] = inNoseOptics ? 1 : 0;

        // Main FOV memory purge: leaving camera view immediately forgets lock & requires fresh re-scan on return
        if (!inMainOptics) {
          if (obj.detected || scanProgressById.has(obj.id)) {
            obj.detected = false;
            scanProgressById.delete(obj.id);
            if (activeScanId === obj.id) activeScanId = null;
            if (obj.fishId) {
              const hf = heroFishById.get(obj.fishId);
              if (hf) hf.detected = false;
            }
            if (obj.category === 'rare_species') {
              const re = rareById.get(obj.id);
              if (re) re.detected = false;
            }
          }
        } else if (!obj.detected) {
          if (obj.id === activeScanId) {
            bestCandidate = { obj, distM };
          } else if (!bestCandidate || (bestCandidate.obj.id !== activeScanId && distM < bestCandidate.distM)) {
            bestCandidate = { obj, distM };
          }
        }

        // PiP Nose Cam independent FOV memory purge (forgets out-of-frame targets & re-scans when re-entering)
        if (!inNoseOptics) {
          noseLockedIds.delete(obj.id);
          noseScanProgressById.delete(obj.id);
          if (noseActiveScanId === obj.id) noseActiveScanId = null;
        } else if (!noseLockedIds.has(obj.id)) {
          if (obj.id === noseActiveScanId) {
            bestNoseCandidate = { obj, distM };
          } else if (!bestNoseCandidate || (bestNoseCandidate.obj.id !== noseActiveScanId && distM < bestNoseCandidate.distM)) {
            bestNoseCandidate = { obj, distM };
          }
        }
      }

      if (bestCandidate) {
        activeScanId = bestCandidate.obj.id;
        const nextProg = Math.min(1, (scanProgressById.get(activeScanId) ?? 0) + rawDt / SURVEY_CONFIRM_SEC);
        scanProgressById.set(activeScanId, nextProg);
      } else {
        activeScanId = null;
      }

      if (bestNoseCandidate) {
        noseActiveScanId = bestNoseCandidate.obj.id;
        const nextNoseProg = Math.min(1, (noseScanProgressById.get(noseActiveScanId) ?? 0) + rawDt / SURVEY_CONFIRM_SEC);
        noseScanProgressById.set(noseActiveScanId, nextNoseProg);
      } else {
        noseActiveScanId = null;
      }

      for (let i = 0; i < trackCount; i++) {
        const obj = trackables[i];
        const wx = trackPosX[i];
        const wy = trackPosY[i];
        const wz = trackPosZ[i];
        const dx = wx - rovState.pos.x;
        const dz = wz - rovState.pos.z;
        const distM = trackDist[i];
        const inNoseOptics = trackInNose[i] === 1;
        const inMainOptics = trackInMain[i] === 1;
        const sonarDist = Math.hypot(dx, dz);

        if (sonarDist <= 42) {
          sonarContacts.push({ id: obj.id, angleRad: Math.atan2(dx, -dz), distM: sonarDist, kind: obj.category });
        }

        const hf = obj.fishId ? heroFishById.get(obj.fishId) : undefined;
        const submitThreat = (wxPos: number, wyPos: number, wzPos: number, isInjured: boolean) => {
          const firstThreatAdmission = !enqueuedThreatIds.has(obj.id);
          if (!(firstThreatAdmission || obj.category === 'oil_plume' || obj.category === 'ghost_net' || isInjured)) return;
          if (obj.basePriority < 40) return;
          if (!(firstThreatAdmission || elapsedSec - lastOfflinePulse > 2.2)) return;

          const priority = Math.min(100, Math.round(obj.basePriority + Math.max(0, 15 - distM * 0.4)));
          const sev: ThreatNode['severityLabel'] =
            priority >= 88 ? 'P1 CRITICAL' : priority >= 68 ? 'P2 HIGH' : priority >= 45 ? 'P3 MODERATE' : 'P4 INFO';
          const node: ThreatNode = {
            id: obj.id,
            priority,
            severityLabel: sev,
            category: obj.category,
            title: obj.label,
            summary: obj.summary,
            position: { x: wxPos, y: wyPos, z: wzPos },
            depthM: Number(Math.max(0, -wyPos).toFixed(1)),
            gps: worldToGps({ x: wxPos, y: wyPos, z: wzPos }),
            confidence: Number(Math.max(0.55, Math.min(0.99, 0.96 - distM * 0.008)).toFixed(2)),
            detectedAt: new Date().toISOString().slice(11, 19),
            sensorSource: 'OPTICAL',
          };
          if (!commsOnline && elapsedSec - lastOfflinePulse > 1.8) {
            lastOfflinePulse = elapsedSec;
            enqueuedThreatIds.add(obj.id);
            enqueueOrBufferThreat(node);
          } else if (firstThreatAdmission) {
            enqueuedThreatIds.add(obj.id);
            enqueueOrBufferThreat(node);
          }
        };

        const scanProg = scanProgressById.get(obj.id) ?? 0;
        const readyToConfirm = !obj.detected && obj.id === activeScanId && scanProg >= 1.0 && inMainOptics;
        if (readyToConfirm) {
          obj.detected = true;
          discoveredIds.add(obj.id);
          activeScanId = null;

          let isInjured = false;
          if (hf) {
            hf.detected = true;
            isInjured = hf.injured;
            if (hf.injured && inNoseOptics) analyzedInjuredFish = true;
          }
          if (obj.category === 'rare_species') {
            const re = rareById.get(obj.id);
            if (re) re.detected = true;
          }

          submitThreat(wx, wy, wz, isInjured);
        }

        // Confirm PiP Nose Cam independent lock (also admits newly sighted threats to Threat Heap)
        const noseProg = noseScanProgressById.get(obj.id) ?? 0;
        if (!noseLockedIds.has(obj.id) && obj.id === noseActiveScanId && noseProg >= 1.0 && inNoseOptics) {
          noseLockedIds.add(obj.id);
          discoveredIds.add(obj.id);
          noseActiveScanId = null;
          if (hf && hf.injured) analyzedInjuredFish = true;
          submitThreat(wx, wy, wz, hf ? hf.injured : false);
        }

        // Screen-space bounding boxes: ONLY for currently visible objects in active camera FOV
        const isActivelyScanning = !obj.detected && obj.id === activeScanId && scanProg > 0;
        const needMainBox = (obj.detected || isActivelyScanning) && inMainOptics && distM > 1.8 && distM < opticalRangeM;
        const needPipBox = noseLockedIds.has(obj.id) && inNoseOptics && distM > 1.2 && distM < opticalRangeM;
        if (!needMainBox && !needPipBox) continue;

        const isInjured = hf ? hf.injured : false;
        const boxColor = boxColorFor(obj.category, isInjured);
        _v1.set(wx, wy, wz);

        if (needMainBox) {
          _v2.copy(_v1).project(mainCamera);
          if (_v2.z >= -1 && _v2.z <= 1) {
            const sx = _v2.x * 0.5 + 0.5;
            const sy = -_v2.y * 0.5 + 0.5;
            const boxSize = Math.max(0.036, Math.min(0.16, (obj.radius * 1.15) / Math.max(3.0, distM)));
            screenBoxes.push({
              id: obj.id,
              label: obj.label,
              sublabel: obj.category === 'oil_plume' ? `${waterReading.oilPpm} ppm` : `${distM.toFixed(1)}m`,
              color: boxColor,
              x: sx - boxSize * 0.5,
              y: sy - boxSize * 0.5,
              w: boxSize,
              h: boxSize,
              distanceM: Number(distM.toFixed(1)),
              confidence: Number(Math.max(0.55, Math.min(0.99, 0.96 - distM * 0.008)).toFixed(2)),
              category: obj.category,
              fishId: obj.fishId,
              pending: isActivelyScanning,
              lockProgress: scanProg,
            });
          }
        }

        // PiP ROV Nose Cam boxes: ONLY for objects currently inside nose camera FOV (forgets immediately when leaving)
        if (needPipBox) {
          _v2.copy(_v1).project(noseCamera);
          if (_v2.z >= -1 && _v2.z <= 1) {
            const px = _v2.x * 0.5 + 0.5;
            const py = -_v2.y * 0.5 + 0.5;
            const ps = Math.max(0.08, Math.min(0.32, (obj.radius * 1.8) / Math.max(3.5, distM)));
            pipBoxes.push({
              id: obj.id,
              label: obj.id,
              color: boxColor,
              x: px - ps * 0.5,
              y: py - ps * 0.5,
              w: ps,
              h: ps,
              distanceM: Number(distM.toFixed(1)),
            });
          }
        }
      }

      // 15. Render main viewport + live scissor-rendered PiP ROV Nose Camera feed
      const width = container.clientWidth;
      const height = container.clientHeight;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      renderer.clear();
      renderer.render(scene, mainCamera);

      const pipEl = pipSlotRef.current;
      if (showPipRef.current && cameraMode !== 'nose' && pipEl) {
        const canvasRect = renderer.domElement.getBoundingClientRect();
        const pipRect = pipEl.getBoundingClientRect();
        const vx = Math.round(pipRect.left - canvasRect.left);
        const vy = Math.round(canvasRect.bottom - pipRect.bottom);
        const vw = Math.round(pipRect.width);
        const vh = Math.round(pipRect.height);
        if (vw > 16 && vh > 16) {
          noseCamera.aspect = vw / vh;
          noseCamera.updateProjectionMatrix();
          renderer.setScissorTest(true);
          renderer.setScissor(vx, vy, vw, vh);
          renderer.setViewport(vx, vy, vw, vh);
          renderer.clearDepth();
          renderer.render(scene, noseCamera);
          renderer.setScissorTest(false);
        }
      }

      // 16. Throttle React HUD telemetry snapshots to ~10 Hz
      hudAccum += rawDt;
      if (hudAccum >= 0.1) {
        hudAccum = 0;

        let plasticDetected = 0;
        let wasteDetected = 0;
        let plantsDetected = 0;
        let netsDetected = 0;
        for (const t of trackables) {
          if (!discoveredIds.has(t.id)) continue;
          if (t.category === 'plastic') plasticDetected++;
          if (t.category === 'undecomposable_waste') wasteDetected++;
          if (t.category === 'marine_plant') plantsDetected++;
          if (t.category === 'ghost_net') netsDetected++;
        }

        const trackedFishInfo: TrackedFishInfo[] = heroFish.map((f) => {
          const kin = classifyFishKinematics(f.speedHistory);
          return {
            id: f.id,
            species: f.species,
            position: { x: f.pos.x, y: f.pos.y, z: f.pos.z },
            depthM: Number(Math.max(0, -f.pos.y).toFixed(1)),
            speedMs: kin.meanSpeed,
            speedVariance: kin.variance,
            jitterScore: kin.jitterScore,
            lesionScore: f.lesionScore,
            damageStatus: f.lesionScore >= 30 ? 'INJURED / LESION DETECTED' : 'HEALTHY',
            healthStatus: kin.status,
            samplesCount: f.speedHistory.length,
            detected: f.detected,
          };
        });

        const rareRecords: RareSpeciesRecord[] = rareEntities.map((r) => {
          const distM = Math.hypot(rovState.pos.x - r.pos.x, rovState.pos.y - r.pos.y, rovState.pos.z - r.pos.z);
          return {
            id: r.id,
            species: r.species,
            label: r.label,
            position: { x: r.pos.x, y: r.pos.y, z: r.pos.z },
            depthM: Number(Math.max(0, -r.pos.y).toFixed(1)),
            gps: worldToGps({ x: r.pos.x, y: r.pos.y, z: r.pos.z }),
            confidence: Number(Math.max(0.62, Math.min(0.98, 0.96 - distM * 0.008)).toFixed(2)),
            entangled: r.entangled,
            standoffViolation: distM < 5.5,
            distanceM: Number(distM.toFixed(1)),
            detected: r.detected,
            everDetected: discoveredIds.has(r.id),
          };
        });

        const rareDetectedCount = rareEntities.filter((r) => discoveredIds.has(r.id)).length;

        const objectives: MissionObjective[] = [
          {
            id: 'oil_extraction',
            index: 1,
            title: 'Oil Spill Detection & Extraction',
            detail: 'Engage skimmer inside plume to extract ≥80 L hydrocarbon slick.',
            completed: oilPlume.litersExtracted >= 80,
            progressText: `${Math.round(oilPlume.litersExtracted)} / 80 L`,
          },
          {
            id: 'net_clearance',
            index: 2,
            title: 'Ghost Net & Backtrack Clearance',
            detail: 'Detect an illegal net and execute stack-based backtracking.',
            completed: netsDetected >= 1 && usedBacktrack,
            progressText: `${netsDetected} net · ${usedBacktrack ? 'Cleared' : 'Pending'}`,
          },
          {
            id: 'fish_damage',
            index: 3,
            title: 'Fish Body Lesion Analysis',
            detail: 'Scan an injured specimen to quantify procedural lesion damage %.',
            completed: analyzedInjuredFish,
            progressText: analyzedInjuredFish ? 'Verified' : 'Scan injured',
          },
          {
            id: 'fish_behavior',
            index: 4,
            title: 'Focused Fish Health Observer',
            detail: 'Click a fish or Track ID to engage autonomous Target Focus Mode.',
            completed: observedFishFocus,
            progressText: observedFishFocus ? 'Observed' : 'Select fish',
          },
          {
            id: 'rare_species',
            index: 5,
            title: 'Rare Species GPS Tracker',
            detail: 'Log coastal GPS coordinates for ≥2 protected rare species.',
            completed: rareDetectedCount >= 2,
            progressText: `${rareDetectedCount} / 2 logged`,
          },
          {
            id: 'waste_habitat_map',
            index: 6,
            title: 'Waste vs. Protected Habitat Map',
            detail: 'Classify plastic, undecomposable waste, and coral/kelp habitat.',
            completed: plasticDetected >= 1 && wasteDetected >= 1 && plantsDetected >= 1,
            progressText: `${plasticDetected}P / ${wasteDetected}W / ${plantsDetected}H`,
          },
          {
            id: 'water_sample',
            index: 7,
            title: 'Spatial Water Quality Sample',
            detail: 'Collect ≥1 chemical profile sample marker in the 3D arena.',
            completed: waterSamples.length >= 1,
            progressText: `${waterSamples.length} sample${waterSamples.length === 1 ? '' : 's'}`,
          },
        ];

        const minimapBlips: MinimapBlip[] = [
          { id: 'ROV', x: rovState.pos.x, z: rovState.pos.z, y: rovState.pos.y, kind: 'rov', label: 'AEGIS-01', detected: true },
          { id: 'SHIP', x: mothershipPos.x, z: mothershipPos.z, y: 0, kind: 'mothership', label: 'Mothership', detected: true },
          { id: 'TRW-DARK', x: -32, z: -28, y: 0, kind: 'vessel_dark', label: 'Dark Trawler', detected: true },
          { id: 'TRW-AIS', x: 36, z: -26, y: 0, kind: 'vessel_ais', label: 'MV Meridian', detected: true },
          { id: 'OIL', x: oilPlume.center.x, z: oilPlume.center.z, y: oilPlume.center.y, kind: 'oil', label: 'Oil Plume', detected: true },
          ...ghostNets.map((n) => ({ id: n.id, x: n.center.x, z: n.center.z, y: n.center.y, kind: 'net' as const, label: n.id, detected: true })),
          ...rareRecords.map((r) => ({ id: r.id, x: r.position.x, z: r.position.z, y: r.position.y, kind: 'rare' as const, label: r.species, detected: r.detected })),
          ...waterSamples.map((s) => ({ id: s.id, x: s.position.x, z: s.position.z, y: s.position.y, kind: 'sample' as const, label: s.id, detected: true })),
        ];

        const headingDeg = Math.round((((-rovState.yaw * 180) / Math.PI) % 360 + 360) % 360);
        const speedMs = Math.hypot(rovState.vel.x, rovState.vel.y, rovState.vel.z);

        onTelemetryRef.current({
          elapsedSec,
          fps: Math.round(fpsEma),
          depthM: Number(depthM.toFixed(1)),
          altitudeM: Number(altitudeM.toFixed(1)),
          speedKts: Number((speedMs * 1.94384).toFixed(1)),
          headingDeg,
          pitchDeg: Number(((rovState.pitch * 180) / Math.PI).toFixed(1)),
          rollDeg: Number(((rovState.roll * 180) / Math.PI).toFixed(1)),
          batteryPct: Number(rovState.batteryPct.toFixed(1)),
          tetherTensionN: Number(rovState.tetherTensionN.toFixed(1)),
          buoyancyTrim: rovState.buoyancyTrim,
          depthHoldEnabled,
          targetDepthM: Number(targetDepthM.toFixed(1)),
          seabedDepthM: Number(Math.abs(getSeabedHeight(rovState.pos.x, rovState.pos.z)).toFixed(1)),
          seaState,
          submergedPct: Math.round((rovState.submergedFraction ?? 1) * 100),
          waveHeightM: Number((rovState.waveHeightM ?? 0).toFixed(2)),
          waveOrbitalMs: Number((rovState.waveOrbitalMs ?? 0).toFixed(2)),
          netBuoyancyN: Number((rovState.netBuoyancyN ?? 0).toFixed(1)),
          rovPos: { ...rovState.pos },
          cameraMode,
          graphicsPreset,
          autonomyMode,
          netStrategy,
          lightsOn,
          skimmerActive,
          commsOnline,
          offlineBufferCount: offlineBuffer.size(),
          offlineBufferCapacity: offlineBuffer.capacity,
          lastFlushedCount,
          backtrackStackDepth: backtrackStack.size(),
          entanglementRisk,
          activeNetAlert,
          wildlifeWarning,
          oilRemainingPct: Number(((oilPlume.litersRemaining / oilPlume.litersInitial) * 100).toFixed(1)),
          litersExtracted: Number(oilPlume.litersExtracted.toFixed(1)),
          water: waterReading,
          samples: waterSamples.slice(0, 12),
          objectives,
          heapNodes: threatHeap.toArray(),
          vessels: vesselRegistry.listAll(),
          trackedFish: trackedFishInfo,
          focusedFishId,
          rareSpecies: rareRecords,
          counts: {
            plasticDetected,
            plasticTotal: plasticCoords.length,
            wasteDetected,
            wasteTotal,
            plantsDetected,
            plantsTotal: coralCoords.length,
            netsDetected,
            netsTotal: ghostNets.length,
            fishDetected: heroFish.filter((f) => f.detected).length,
            rareDetected: rareDetectedCount,
          },
          screenBoxes: screenBoxes.slice(0, 12),
          pipBoxes: pipBoxes.slice(0, 8),
          minimapBlips,
          sonarAngleRad,
          sonarContacts: sonarContacts.slice(0, 24),
          opticalRangeM: Number(opticalRangeM.toFixed(1)),
          statusMessage,
        });
      }

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    // Start loop
    if (isSoftwareGl) {
      tick();
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onCanvasPointerDown);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      tex.dispose();
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      commandApiRef.current = null;
    };
  }, [commandApiRef, pipSlotRef]);

  return (
    <div
      ref={mountRef}
      data-testid="aegis-webgl-canvas"
      className="fixed inset-0 w-full h-full overflow-hidden bg-[#050b13]"
      aria-label="AEGIS Ocean Sentinel 3D underwater viewport"
    />
  );
};
