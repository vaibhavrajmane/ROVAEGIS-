import * as THREE from 'three';
import { getSeabedHeight } from './oceanField';
import type { TextureLibrary } from './proceduralTextures';

export interface BuiltRov {
  root: THREE.Group;
  propellers: THREE.Object3D[];
  spotLightLeft: THREE.SpotLight;
  spotLightRight: THREE.SpotLight;
  lightConeLeft: THREE.Mesh;
  lightConeRight: THREE.Mesh;
  noseCameraAnchor: THREE.Object3D;
  tetherAnchor: THREE.Object3D;
  skimmerAnchor: THREE.Object3D;
  skimmerGlow: THREE.Mesh;
  headlightLenses: THREE.MeshStandardMaterial[];
  causticsUniforms: { uTime: { value: number } };
}

export function buildRovModel(tex: TextureLibrary, isSoftwareGl: boolean): BuiltRov {
  const root = new THREE.Group();
  root.name = 'AEGIS_BlueROV2';

  const causticsUniforms = { uTime: { value: 0 } };

  // Yellow syntactic-foam upper buoyancy block with subtle animated caustic projection
  const foamMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.rovShellAlbedo,
    roughness: 0.42,
    metalness: 0.08,
  });
  foamMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = causticsUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPosRov;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvWorldPosRov = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vWorldPosRov;')
      .replace(
        '#include <dithering_fragment>',
        `float c1 = sin(vWorldPosRov.x * 1.45 + uTime * 1.9 + sin(vWorldPosRov.z * 1.2 + uTime));
         float c2 = cos(vWorldPosRov.z * 1.55 - uTime * 1.6 + cos(vWorldPosRov.x * 1.1));
         float caust = pow(clamp(c1 * c2 * 0.5 + 0.5, 0.0, 1.0), 4.0);
         gl_FragColor.rgb += vec3(0.18, 0.36, 0.40) * caust * 0.38;
         #include <dithering_fragment>`
      );
  };

  // Primary silhouette: beveled syntactic foam fairing
  const fairingShape = new THREE.Shape();
  fairingShape.moveTo(-0.55, -0.22);
  fairingShape.lineTo(0.55, -0.22);
  fairingShape.quadraticCurveTo(0.68, -0.22, 0.68, 0.04);
  fairingShape.lineTo(0.52, 0.24);
  fairingShape.lineTo(-0.52, 0.24);
  fairingShape.quadraticCurveTo(-0.68, 0.04, -0.55, -0.22);
  const fairingGeo = new THREE.ExtrudeGeometry(fairingShape, {
    depth: 1.28,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 3,
  });
  fairingGeo.center();
  const fairing = new THREE.Mesh(fairingGeo, foamMat);
  fairing.position.set(0, 0.24, 0.02);
  fairing.castShadow = !isSoftwareGl;
  fairing.receiveShadow = true;
  root.add(fairing);

  // Matte black anodized frame & side rails (roughness 0.72, metalness 0.72)
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x161d26,
    roughness: 0.72,
    metalness: 0.72,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x3b4958,
    roughness: 0.26,
    metalness: 0.88,
  });
  const accentOrangeMat = new THREE.MeshStandardMaterial({
    color: 0xea580c,
    roughness: 0.38,
    metalness: 0.15,
  });

  // Twin side skid plates & bottom rails
  for (const side of [-1, 1]) {
    const skidBottom = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 1.48), frameMat);
    skidBottom.position.set(side * 0.52, -0.34, 0);
    skidBottom.castShadow = !isSoftwareGl;
    root.add(skidBottom);

    const upperRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 1.42), frameMat);
    upperRail.position.set(side * 0.56, 0.04, 0);
    root.add(upperRail);

    for (const zOff of [-0.52, 0.0, 0.52]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.42, 0.07), frameMat);
      strut.position.set(side * 0.54, -0.15, zOff);
      root.add(strut);
    }
  }

  // Center brushed titanium pressure enclosure cylinder
  const hullTube = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.18, 24), titaniumMat);
  hullTube.rotation.x = Math.PI / 2;
  hullTube.position.set(0, -0.02, 0.02);
  hullTube.castShadow = !isSoftwareGl;
  root.add(hullTube);

  // Lower battery enclosure cylinder
  const battTube = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.96, 18), frameMat);
  battTube.rotation.x = Math.PI / 2;
  battTube.position.set(0, -0.24, 0.05);
  root.add(battTube);

  // Front camera acrylic dome + interior lens assembly
  const interiorLensRing = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 0.12, 20), frameMat);
  interiorLensRing.rotation.x = Math.PI / 2;
  interiorLensRing.position.set(0, -0.02, -0.58);
  root.add(interiorLensRing);

  const lensGlass = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 16, 16),
    new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x082f49,
      emissiveIntensity: 0.45,
      roughness: 0.08,
      metalness: 0.9,
    })
  );
  lensGlass.position.set(0, -0.02, -0.64);
  root.add(lensGlass);

  const acrylicDomeMat = new THREE.MeshPhysicalMaterial({
    color: 0xcffafe,
    roughness: 0.05,
    metalness: 0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.49,
    transparent: true,
    opacity: isSoftwareGl ? 0.36 : 0.42,
    transmission: isSoftwareGl ? 0 : 0.72,
    thickness: 0.25,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.23, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.55), acrylicDomeMat);
  dome.rotation.x = -Math.PI / 2;
  dome.position.set(0, -0.02, -0.54);
  dome.renderOrder = 5;
  root.add(dome);

  // 6 Ducted Thrusters (4 horizontal vectored + 2 vertical)
  const propellers: THREE.Object3D[] = [];
  const ductGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.18, 16, 1, true);
  const rimGeo = new THREE.TorusGeometry(0.16, 0.018, 8, 18);
  const bladeGeo = new THREE.BoxGeometry(0.24, 0.035, 0.014);
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.32, metalness: 0.4 });

  const addThruster = (x: number, y: number, z: number, vertical: boolean, yawAngle: number) => {
    const tGroup = new THREE.Group();
    tGroup.position.set(x, y, z);
    if (!vertical) {
      tGroup.rotation.x = Math.PI / 2;
      tGroup.rotation.z = yawAngle;
    }
    const duct = new THREE.Mesh(ductGeo, frameMat);
    const rimA = new THREE.Mesh(rimGeo, titaniumMat);
    rimA.rotation.x = Math.PI / 2;
    rimA.position.y = 0.09;
    const rimB = rimA.clone();
    rimB.position.y = -0.09;
    tGroup.add(duct, rimA, rimB);

    const propHub = new THREE.Group();
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.09, 10), titaniumMat);
    propHub.add(hub);
    for (let b = 0; b < 3; b++) {
      const blade = new THREE.Mesh(bladeGeo, bladeMat);
      blade.rotation.y = (b * Math.PI * 2) / 3;
      blade.rotation.x = 0.45;
      propHub.add(blade);
    }
    tGroup.add(propHub);
    root.add(tGroup);
    propellers.push(propHub);
  };

  addThruster(-0.46, 0.0, -0.46, false, -0.55);
  addThruster(0.46, 0.0, -0.46, false, 0.55);
  addThruster(-0.46, 0.0, 0.46, false, 0.55);
  addThruster(0.46, 0.0, 0.46, false, -0.55);
  addThruster(-0.48, 0.14, 0.0, true, 0);
  addThruster(0.48, 0.14, 0.0, true, 0);

  // Articulated ventral oil-skimmer intake manifold
  const skimmerGroup = new THREE.Group();
  skimmerGroup.position.set(0, -0.36, -0.25);
  const skimmerBody = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.16, 16), titaniumMat);
  const skimmerRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.02, 8, 16), accentOrangeMat);
  skimmerRing.rotation.x = Math.PI / 2;
  skimmerRing.position.y = -0.07;
  const skimmerGlow = new THREE.Mesh(
    new THREE.CircleGeometry(0.14, 16),
    new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  skimmerGlow.rotation.x = Math.PI / 2;
  skimmerGlow.position.y = -0.085;
  skimmerGroup.add(skimmerBody, skimmerRing, skimmerGlow);
  root.add(skimmerGroup);

  const skimmerAnchor = new THREE.Object3D();
  skimmerAnchor.position.set(0, -0.46, -0.25);
  root.add(skimmerAnchor);

  // Articulated water-sampler probe boom
  const probeArm = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.58, 10), titaniumMat);
  probeArm.rotation.x = Math.PI / 2 - 0.35;
  probeArm.position.set(0.32, -0.28, -0.55);
  const probeTip = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.14, 12), accentOrangeMat);
  probeTip.rotation.x = Math.PI / 2 - 0.35;
  probeTip.position.set(0.32, -0.38, -0.82);
  root.add(probeArm, probeTip);

  // Top recovery antenna / beacon mast
  const beaconMast = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.28, 8), frameMat);
  beaconMast.position.set(0, 0.62, 0.42);
  const beaconBulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 10, 10),
    new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    })
  );
  beaconBulb.position.set(0, 0.78, 0.42);
  root.add(beaconMast, beaconBulb);

  // Dual LED spotlight pods + volumetric light cones
  const headlightLenses: THREE.MeshStandardMaterial[] = [];
  const createLightPod = (xPos: number) => {
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.16, 14), frameMat);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(xPos, 0.24, -0.68);
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0xbaf2ff,
      emissiveIntensity: 2.2,
      roughness: 0.1,
    });
    headlightLenses.push(lensMat);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.068, 14), lensMat);
    lens.position.set(xPos, 0.24, -0.765);
    lens.rotation.y = Math.PI;
    root.add(pod, lens);
  };
  createLightPod(-0.42);
  createLightPod(0.42);

  // Volumetric LED spotlight beam cones
  const coneGeo = new THREE.ConeGeometry(4.2, 18.0, 20, 1, true);
  coneGeo.translate(0, -9.0, 0);
  coneGeo.rotateX(Math.PI / 2);
  const coneMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xbae6fd) },
      uOpacity: { value: 0.24 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        float fadeLen = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
        float edge = pow(abs(dot(normalize(vNormal), normalize(vViewPos))), 1.4);
        float alpha = fadeLen * edge * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const lightConeLeft = new THREE.Mesh(coneGeo, coneMat);
  lightConeLeft.position.set(-0.42, 0.24, -0.76);
  const lightConeRight = new THREE.Mesh(coneGeo, coneMat.clone());
  lightConeRight.position.set(0.42, 0.24, -0.76);
  root.add(lightConeLeft, lightConeRight);

  // Real dynamic SpotLights mounted on ROV nose
  const spotLightLeft = new THREE.SpotLight(0xd8f3ff, 34, 48, Math.PI / 5.2, 0.58, 1.35);
  spotLightLeft.position.set(-0.42, 0.24, -0.76);
  spotLightLeft.target.position.set(-0.6, -0.6, -16);
  const spotLightRight = new THREE.SpotLight(0xd8f3ff, 34, 48, Math.PI / 5.2, 0.58, 1.35);
  spotLightRight.position.set(0.42, 0.24, -0.76);
  spotLightRight.target.position.set(0.6, -0.6, -16);
  root.add(spotLightLeft, spotLightLeft.target, spotLightRight, spotLightRight.target);

  // Camera & tether anchors
  const noseCameraAnchor = new THREE.Object3D();
  noseCameraAnchor.position.set(0, -0.02, -0.78);
  root.add(noseCameraAnchor);

  const tetherAnchor = new THREE.Object3D();
  tetherAnchor.position.set(0, 0.48, 0.56);
  root.add(tetherAnchor);

  return {
    root,
    propellers,
    spotLightLeft,
    spotLightRight,
    lightConeLeft,
    lightConeRight,
    noseCameraAnchor,
    tetherAnchor,
    skimmerAnchor,
    skimmerGlow,
    headlightLenses,
    causticsUniforms,
  };
}

export function buildMothershipModel(): THREE.Group {
  const ship = new THREE.Group();
  ship.name = 'AEGIS_Mothership';

  const hullMat = new THREE.MeshStandardMaterial({ color: 0x162b42, roughness: 0.55, metalness: 0.35 });
  const redKeelMat = new THREE.MeshStandardMaterial({ color: 0x8a2c26, roughness: 0.65, metalness: 0.15 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8, metalness: 0.15 });
  const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xdbe4ec, roughness: 0.48, metalness: 0.1 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.9 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.4, metalness: 0.2 });

  // Lower keel (visible from underwater looking up!)
  const keel = new THREE.Mesh(new THREE.BoxGeometry(8.2, 2.2, 22), redKeelMat);
  keel.position.set(0, -0.8, 0);
  ship.add(keel);

  // Upper hull & tapered bow
  const hull = new THREE.Mesh(new THREE.BoxGeometry(9.0, 2.0, 20), hullMat);
  hull.position.set(0, 1.1, 0.5);
  ship.add(hull);

  const bow = new THREE.Mesh(new THREE.ConeGeometry(4.5, 6.5, 4), hullMat);
  bow.rotation.x = -Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 0.8, -12.2);
  bow.scale.set(1.4, 1, 0.55);
  ship.add(bow);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.2, 20.5), deckMat);
  deck.position.set(0, 2.2, 0.5);
  ship.add(deck);

  // Bridge superstructure
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(6.8, 4.2, 7.6), bridgeMat);
  cabin.position.set(0, 4.3, -2.5);
  ship.add(cabin);

  const windows = new THREE.Mesh(new THREE.BoxGeometry(7.0, 1.1, 5.2), glassMat);
  windows.position.set(0, 5.2, -3.5);
  ship.add(windows);

  // Radar mast
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 5.2, 10), bridgeMat);
  mast.position.set(0, 8.8, -2.2);
  const radarBar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.24, 0.3), orangeMat);
  radarBar.position.set(0, 11.2, -2.2);
  ship.add(mast, radarBar);

  // Stern A-frame tether deployment crane
  const leftLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 6.0, 8), orangeMat);
  leftLeg.position.set(-2.8, 4.8, 9.8);
  leftLeg.rotation.x = 0.25;
  const rightLeg = leftLeg.clone();
  rightLeg.position.x = 2.8;
  const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.4, 0.4), orangeMat);
  crossBeam.position.set(0, 7.6, 10.6);
  ship.add(leftLeg, rightLeg, crossBeam);

  // Lifeboat pod
  const boat = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 2.2, 6, 10), orangeMat);
  boat.rotation.x = Math.PI / 2;
  boat.position.set(3.8, 3.3, 2.2);
  ship.add(boat);

  return ship;
}

export function buildPoachingTrawlerModel(aisOn: boolean): THREE.Group {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({
    color: aisOn ? 0x2c3f4d : 0x232429,
    roughness: 0.72,
    metalness: 0.28,
  });
  const rustTrim = new THREE.MeshStandardMaterial({ color: 0x5c2b21, roughness: 0.82, metalness: 0.2 });
  const cabinMat = new THREE.MeshStandardMaterial({ color: aisOn ? 0xcbd5e1 : 0x64748b, roughness: 0.65 });

  const keel = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.8, 14.5), rustTrim);
  keel.position.y = -0.6;
  const hull = new THREE.Mesh(new THREE.BoxGeometry(6.2, 1.6, 13.5), hullMat);
  hull.position.y = 0.9;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.0, 4.8), cabinMat);
  cabin.position.set(0, 3.0, -2.2);
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 8.2, 8), rustTrim);
  boom.rotation.x = 0.85;
  boom.position.set(0, 3.8, 4.6);
  g.add(keel, hull, cabin, boom);

  // Subtle warning beacon if dark vessel
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 10, 10),
    new THREE.MeshBasicMaterial({ color: aisOn ? 0x38bdf8 : 0xef4444 })
  );
  beacon.position.set(0, 4.9, -2.2);
  g.add(beacon);

  return g;
}

export function buildGhostNet(
  width: number,
  height: number,
  tex: TextureLibrary,
  suspendedFromTop: boolean
): { group: THREE.Group; mesh: THREE.Mesh; basePositions: Float32Array; flutterWeights: Float32Array } {
  const group = new THREE.Group();
  const geo = new THREE.PlaneGeometry(width, height, 20, 14);
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const flutterWeights = new Float32Array(posAttr.count);

  // Pre-bake organic catenary drape & slight belly bulge like real waterlogged trawler netting
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const nx = x / (width * 0.5); // -1..1
    const ny = (y + height * 0.5) / height; // 0 bottom .. 1 top
    const topSag = (1 - nx * nx) * -0.95 * ny;
    const belly = Math.sin((1 - ny) * Math.PI * 0.9) * Math.cos(nx * Math.PI * 0.48) * 1.15;
    posAttr.setY(i, y + topSag);
    posAttr.setZ(i, belly);

    // Stronger flutter near torn middle & loose bottom skirt, anchored along headrope
    const distTear = Math.hypot(nx + 0.04, ny - 0.47);
    const tearBoost = distTear < 0.45 ? 0.55 * (1 - distTear / 0.45) : 0;
    flutterWeights[i] = Math.min(1.4, (1 - ny * 0.85) + tearBoost);
  }
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.ghostNetTornMap,
    transparent: true,
    opacity: 0.96,
    alphaTest: 0.22,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0.08,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = false;
  group.add(mesh);

  const basePositions = new Float32Array(posAttr.array);

  // Weathered dark rope headrope matching catenary sag
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x3b443e, roughness: 0.92 });
  const ropePts: THREE.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const nx = -1 + (i / 12) * 2;
    const sag = (1 - nx * nx) * -0.95;
    ropePts.push(new THREE.Vector3(nx * width * 0.5, height * 0.5 + sag, 0));
  }
  const ropeCurve = new THREE.CatmullRomCurve3(ropePts);
  const rope = new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, 16, 0.08, 7, false), ropeMat);
  group.add(rope);

  // Muted weathered terracotta cork floats (realistic submerged tone, not neon orange)
  const floatMat = new THREE.MeshStandardMaterial({ color: 0x9c5534, roughness: 0.72, metalness: 0.06 });
  const numFloats = Math.max(5, Math.floor(width / 2.3));
  for (let i = 0; i < numFloats; i++) {
    const t = 0.06 + (i / (numFloats - 1)) * 0.88;
    const pt = ropeCurve.getPoint(t);
    const f = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.3, 10), floatMat);
    f.rotation.z = Math.PI / 2;
    f.position.copy(pt);
    group.add(f);
  }

  // Heavy weathered dark ribbed buoy/ballast bundle seen at top-right corner of real trawler drop-net
  if (suspendedFromTop) {
    const buoyGroup = new THREE.Group();
    const buoyMat = new THREE.MeshStandardMaterial({ color: 0x262f38, roughness: 0.74, metalness: 0.25 });
    const strapMat = new THREE.MeshStandardMaterial({ color: 0x161c22, roughness: 0.92 });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(1.45, 16, 12), buoyMat);
    sphere.scale.set(1.18, 0.86, 1.05);
    buoyGroup.add(sphere);
    for (let k = 0; k < 4; k++) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.055, 6, 18), strapMat);
      band.rotation.y = (k / 4) * Math.PI;
      band.scale.set(1.18, 0.86, 1.05);
      buoyGroup.add(band);
    }
    buoyGroup.position.set(width * 0.28, height * 0.52, 0.4);
    group.add(buoyGroup);
  } else {
    // Weighted lead sinkers + frayed trailing bottom cords on seabed ghost nets
    const weightMat = new THREE.MeshStandardMaterial({ color: 0x26313c, roughness: 0.62, metalness: 0.72 });
    for (let i = 0; i < 5; i++) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.34, 8), weightMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(-width * 0.44 + (i / 4) * width * 0.88, -height * 0.5, 0.2);
      group.add(w);
    }
  }

  return { group, mesh, basePositions, flutterWeights };
}

export function buildArticulatedFish(tex: TextureLibrary, injured: boolean, scale = 1): {
  group: THREE.Group;
  tailPivot: THREE.Group;
  pecLeft: THREE.Group;
  pecRight: THREE.Group;
} {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: injured ? tex.injuredFishMap : tex.healthyFishMap,
    roughness: injured ? 0.44 : 0.34,
    metalness: 0.14,
  });
  const finMat = new THREE.MeshStandardMaterial({
    color: injured ? 0x6f5b3a : 0x7dd3fc, // dark bronze fins on contaminated specimen
    roughness: 0.48,
    transparent: true,
    opacity: injured ? 0.88 : 0.82,
    side: THREE.DoubleSide,
  });

  // Streamlined fish body via LatheGeometry
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.95),
    new THREE.Vector2(0.16, 0.72),
    new THREE.Vector2(0.28, 0.35),
    new THREE.Vector2(0.32, 0.0),
    new THREE.Vector2(0.26, -0.45),
    new THREE.Vector2(0.12, -0.85),
    new THREE.Vector2(0.0, -1.05),
  ];
  const bodyGeo = new THREE.LatheGeometry(pts, 14);
  bodyGeo.scale(0.56, 1.0, 1.0); // laterally compressed
  bodyGeo.rotateX(Math.PI / 2); // head faces -Z
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);

  // Eyes (with golden iris ring on dark olive-brown injured specimens)
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.08, metalness: 0.5 });
  const irisMat = new THREE.MeshStandardMaterial({
    color: injured ? 0xd9a838 : 0xb8d4e0,
    roughness: 0.25,
    metalness: 0.2,
  });
  for (const s of [-1, 1]) {
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.056, 8, 8), irisMat);
    iris.scale.set(0.45, 1, 1);
    iris.position.set(s * 0.132, 0.085, -0.63);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), pupilMat);
    pupil.scale.set(0.5, 1, 1);
    pupil.position.set(s * 0.146, 0.085, -0.635);
    group.add(iris, pupil);
  }

  // Raised 3D ulcerated red/pink bump ringed by swollen slate-blue-gray necrotic collar (forehead/dorsal crown)
  if (injured) {
    const lesionGroup = new THREE.Group();
    lesionGroup.position.set(0, 0.23, -0.39);
    lesionGroup.rotation.x = -0.38;
    const collarMat = new THREE.MeshStandardMaterial({ color: 0x627484, roughness: 0.62, metalness: 0.05 });
    const bumpMat = new THREE.MeshStandardMaterial({
      color: 0xc93b3b,
      emissive: 0x3b0b0b,
      emissiveIntensity: 0.35,
      roughness: 0.38,
    });
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.042, 8, 16), collarMat);
    collar.rotation.x = Math.PI / 2;
    collar.scale.set(0.95, 1.25, 0.72);
    const ulcer = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10), bumpMat);
    ulcer.scale.set(0.9, 0.72, 1.18);
    ulcer.position.y = 0.032;
    const rawCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.048, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xe87373, roughness: 0.28 })
    );
    rawCore.position.set(0, 0.068, -0.01);
    lesionGroup.add(collar, ulcer, rawCore);
    group.add(lesionGroup);
  }

  // Dorsal & articulated pectoral fins (allows trembling pectoral animation on lethargic injured fish)
  const dorsalGeo = new THREE.ConeGeometry(0.26, 0.5, 4);
  dorsalGeo.scale(0.15, 1.0, 1.5);
  const dorsal = new THREE.Mesh(dorsalGeo, finMat);
  dorsal.position.set(0, 0.34, 0.06);
  dorsal.rotation.x = 0.55;
  group.add(dorsal);

  const makePec = (s: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * 0.16, -0.05, -0.22);
    const fin = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.22), finMat);
    fin.position.set(s * 0.16, 0, 0.05);
    fin.rotation.y = s * 0.9;
    fin.rotation.x = 0.25;
    pivot.add(fin);
    group.add(pivot);
    return pivot;
  };
  const pecLeft = makePec(-1);
  const pecRight = makePec(1);

  // Articulated tail pivot
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0, 0.95);
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.lineTo(0.55, 0.42);
  tailShape.quadraticCurveTo(0.28, 0, 0.55, -0.42);
  tailShape.closePath();
  const tailGeo = new THREE.ShapeGeometry(tailShape);
  tailGeo.rotateY(Math.PI / 2);
  const tail = new THREE.Mesh(tailGeo, finMat);
  tailPivot.add(tail);
  group.add(tailPivot);

  group.scale.setScalar(scale);
  return { group, tailPivot, pecLeft, pecRight };
}

export function buildSeaTurtleModel(tex: TextureLibrary, entangled = false): {
  group: THREE.Group;
  flipperLeft: THREE.Object3D;
  flipperRight: THREE.Object3D;
} {
  const group = new THREE.Group();
  const shellMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.turtleShellMap,
    roughness: 0.56,
    metalness: 0.08,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.turtleSkinMap,
    roughness: 0.72,
    metalness: 0.04,
  });

  // Domed carapace
  const shellGeo = new THREE.SphereGeometry(1.15, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56);
  shellGeo.scale(0.86, 0.42, 1.18);
  const shell = new THREE.Mesh(shellGeo, shellMat);
  shell.position.y = -0.04;
  group.add(shell);

  // Plastron underside
  const bellyGeo = new THREE.SphereGeometry(1.02, 16, 8);
  bellyGeo.scale(0.82, 0.16, 1.08);
  const belly = new THREE.Mesh(bellyGeo, new THREE.MeshStandardMaterial({ color: 0xc2b28a, roughness: 0.78 }));
  belly.position.y = -0.14;
  group.add(belly);

  // Neck + Hawksbill/Green head
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.25, 0.42, 10), skinMat);
  neck.rotation.x = Math.PI / 2;
  neck.position.set(0, 0.0, -1.24);
  group.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), skinMat);
  head.scale.set(0.84, 0.78, 1.25);
  head.position.set(0, 0.03, -1.52);
  group.add(head);

  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x0b0f14, roughness: 0.12 });
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 8), eyeMat);
    eye.position.set(s * 0.2, 0.09, -1.68);
    group.add(eye);
  }

  // Flippers
  const makeFlipper = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.85, -0.05, -0.58);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.1, 0.5), skinMat);
    blade.position.set(side * 0.65, 0, 0.12);
    blade.rotation.y = side * -0.26;
    pivot.add(blade);
    group.add(pivot);
    return pivot;
  };
  const flipperLeft = makeFlipper(-1);
  const flipperRight = makeFlipper(1);

  // Rear flippers
  for (const s of [-1, 1]) {
    const rear = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.45), skinMat);
    rear.position.set(s * 0.52, -0.1, 1.22);
    rear.rotation.y = s * 0.45;
    group.add(rear);
  }

  // Pale translucent greenish-tan monofilament gillnet snarl around head, neck & front flippers
  if (entangled) {
    const monoMat = new THREE.MeshStandardMaterial({
      color: 0xaabfa8,
      roughness: 0.48,
      metalness: 0.05,
      transparent: true,
      opacity: 0.84,
    });
    const veilMat = new THREE.MeshStandardMaterial({
      color: 0xc2d4b8,
      map: tex.collapsedNetMap,
      alphaTest: 0.14,
      transparent: true,
      opacity: 0.62,
      roughness: 0.65,
      side: THREE.DoubleSide,
    });

    // Tight constricting loops binding neck & front carapace edge
    const neckLoops = [
      { pos: [0, 0.02, -1.24] as const, rot: [0.22, 0.3, 0.15] as const, r: 0.32, t: 0.026 },
      { pos: [0.05, 0.06, -1.36] as const, rot: [-0.3, 0.55, 0.4] as const, r: 0.36, t: 0.022 },
      { pos: [-0.04, 0.02, -1.48] as const, rot: [0.65, -0.25, 0.1] as const, r: 0.34, t: 0.02 },
    ];
    for (const lp of neckLoops) {
      const loop = new THREE.Mesh(new THREE.TorusGeometry(lp.r, lp.t, 6, 18), monoMat);
      loop.position.set(lp.pos[0], lp.pos[1], lp.pos[2]);
      loop.rotation.set(lp.rot[0], lp.rot[1], lp.rot[2]);
      group.add(loop);
    }

    // Snagged diagonal monofilament cords spanning across head, shell rim & front flippers
    const strandCurves = [
      [new THREE.Vector3(-0.24, 0.28, -1.55), new THREE.Vector3(0.45, 0.24, -1.05), new THREE.Vector3(1.18, 0.04, -0.58)],
      [new THREE.Vector3(0.26, 0.22, -1.5), new THREE.Vector3(-0.42, 0.28, -0.98), new THREE.Vector3(-1.12, 0.02, -0.54)],
      [new THREE.Vector3(-0.98, 0.08, -0.62), new THREE.Vector3(-0.1, 0.46, -0.45), new THREE.Vector3(0.95, 0.12, -0.35)],
      [new THREE.Vector3(0.2, -0.18, -1.32), new THREE.Vector3(0.95, -0.12, -0.82), new THREE.Vector3(1.42, -0.02, -0.3)],
      [new THREE.Vector3(-0.2, -0.16, -1.25), new THREE.Vector3(-0.8, 0.05, -0.78), new THREE.Vector3(-1.35, -0.06, -0.22)],
    ];
    for (const sc of strandCurves) {
      const curve = new THREE.CatmullRomCurve3(sc);
      group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.022, 5, false), monoMat));
    }

    // Draped translucent gillnet veil wrapping front-right flipper & neck
    const veilGeo = new THREE.PlaneGeometry(2.15, 1.45, 8, 6);
    const vp = veilGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < vp.count; i++) {
      const vx = vp.getX(i);
      const vy = vp.getY(i);
      vp.setZ(i, Math.sin(vx * 2.8) * 0.18 + Math.cos(vy * 3.1) * 0.16);
    }
    veilGeo.computeVertexNormals();
    const veil = new THREE.Mesh(veilGeo, veilMat);
    veil.position.set(0.28, 0.14, -1.08);
    veil.rotation.set(0.75, -0.32, 0.25);
    group.add(veil);
  }

  return { group, flipperLeft, flipperRight };
}

/**
 * Narrow dark-green ribbon seagrass meadow patch (habitat below entangled turtle).
 */
export function buildSeagrassPatch(count = 22, radius = 3.6): THREE.Group {
  const g = new THREE.Group();
  const bladeMat = new THREE.MeshStandardMaterial({
    color: 0x2f5a33,
    roughness: 0.78,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < count; i++) {
    const a = (i * 2.3999) % (Math.PI * 2);
    const r = Math.sqrt((i + 0.5) / count) * radius;
    const h = 1.1 + (i % 4) * 0.45;
    const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.14, h, 1, 4), bladeMat);
    const bp = blade.geometry.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < bp.count; k++) {
      const t = Math.max(0, Math.min(1, (bp.getY(k) + h * 0.5) / h));
      bp.setZ(k, Math.pow(t, 1.8) * 0.28);
      bp.setX(k, bp.getX(k) * (1 - t * 0.55));
    }
    blade.geometry.computeVertexNormals();
    blade.position.set(Math.cos(a) * r, h * 0.45, Math.sin(a) * r);
    blade.rotation.y = a;
    g.add(blade);
  }
  return g;
}

/**
 * Corroded algae/barnacle-encrusted subsea steel pipeline with bolted flange leak collar.
 */
export function buildSubseaPipelineLeak(length: number, tex: TextureLibrary): THREE.Group {
  const g = new THREE.Group();
  const pipeMat = new THREE.MeshStandardMaterial({
    color: 0x5c685e,
    map: tex.rockAlbedo,
    bumpMap: tex.rockBump,
    bumpScale: 0.25,
    roughness: 0.82,
    metalness: 0.48,
  });
  const rustMat = new THREE.MeshStandardMaterial({
    color: 0x6b3a24,
    roughness: 0.88,
    metalness: 0.36,
  });
  const algaeMat = new THREE.MeshStandardMaterial({ color: 0x3f5434, roughness: 0.94 });

  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.7, length, 16), pipeMat);
  pipe.rotation.z = Math.PI / 2;
  pipe.position.y = 0.75;
  g.add(pipe);

  // Concrete seabed mounting saddles
  const saddleMat = new THREE.MeshStandardMaterial({ color: 0x4b555a, roughness: 0.92 });
  for (const sx of [-length * 0.32, length * 0.32]) {
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.92, 1.95), saddleMat);
    saddle.position.set(sx, 0.42, 0);
    g.add(saddle);
  }

  // Heavy corroded bolted flange collar right at leak source (local x=0)
  const flangeMat = new THREE.MeshStandardMaterial({ color: 0x3d302a, roughness: 0.74, metalness: 0.62 });
  for (const fx of [-0.22, 0.22]) {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.98, 0.98, 0.22, 18), flangeMat);
    ring.rotation.z = Math.PI / 2;
    ring.position.set(fx, 0.75, 0);
    g.add(ring);
  }
  for (let b = 0; b < 8; b++) {
    const ba = (b / 8) * Math.PI * 2;
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.66, 6), rustMat);
    bolt.rotation.z = Math.PI / 2;
    bolt.position.set(0, 0.75 + Math.cos(ba) * 0.84, Math.sin(ba) * 0.84);
    g.add(bolt);
  }

  // Ruptured dark oil nozzle rim on top of flange seam
  const crack = new THREE.Mesh(
    new THREE.TorusGeometry(0.24, 0.065, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0x0b0d12, roughness: 0.35 })
  );
  crack.position.set(0, 1.48, 0);
  crack.rotation.x = Math.PI / 2;
  g.add(crack);

  // Encrusted algae/barnacle lumps along pipeline shoulders
  for (let k = -3; k <= 3; k++) {
    if (k === 0) continue;
    const patch = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28 + Math.abs(k % 2) * 0.14, 0), algaeMat);
    patch.scale.set(1.5, 0.55, 1.1);
    patch.position.set(k * 2.1, 1.32, (k % 2 === 0 ? 1 : -1) * 0.26);
    g.add(patch);
  }

  return g;
}

/**
 * Curved orange inflatable oil containment boom + wispy greenish-tan emulsified surface discharge trail.
 */
export function buildOilContainmentBoom(tex: TextureLibrary): THREE.Group {
  const g = new THREE.Group();
  const boomMat = new THREE.MeshStandardMaterial({ color: 0xd94e28, roughness: 0.48, metalness: 0.06 });
  const skirtMat = new THREE.MeshStandardMaterial({ color: 0x2f251e, roughness: 0.88, side: THREE.DoubleSide });

  // S-curved containment boom loop trailing astern flush from trawler stern corners (+Z = 7.15)
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-2.5, 0.08, 7.15),
    new THREE.Vector3(-3.8, 0.08, 10.6),
    new THREE.Vector3(-1.3, 0.1, 13.8),
    new THREE.Vector3(1.8, 0.08, 12.6),
    new THREE.Vector3(3.2, 0.08, 9.8),
    new THREE.Vector3(2.5, 0.08, 7.15),
  ]);
  const boomTube = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.36, 8, false), boomMat);
  g.add(boomTube);

  // Dark underwater skirt membrane hanging tangent along the float boom curve
  const skirtPts = curve.getPoints(24);
  for (let i = 0; i < skirtPts.length - 1; i++) {
    const p0 = skirtPts[i];
    const p1 = skirtPts[i + 1];
    const segLen = p0.distanceTo(p1) + 0.04;
    const seg = new THREE.Mesh(new THREE.PlaneGeometry(segLen, 0.85), skirtMat);
    seg.position.set((p0.x + p1.x) * 0.5, -0.36, (p0.z + p1.z) * 0.5);
    seg.rotation.y = -Math.atan2(p1.z - p0.z, p1.x - p0.x);
    g.add(seg);
  }

  // Pale murky greenish-tan emulsified discharge trail drifting astern downwind
  const trailMat = new THREE.MeshBasicMaterial({
    map: tex.sedimentPlumeMap,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(6.5 + t * 9.5, 6.0 + t * 8.5), trailMat);
    disc.rotation.x = -Math.PI / 2;
    disc.rotation.z = i * 0.7;
    disc.position.set(-t * 4.2 + Math.sin(i * 1.4) * 1.1, 0.04, 12.2 + t * 18.5);
    g.add(disc);
  }

  return g;
}

/**
 * Collapsed heaped seabed ghost net mound (weathered cream-gray / sea-green cordage + silt biofilm fuzz).
 */
export function buildCollapsedGhostNet(
  width: number,
  depth: number,
  tex: TextureLibrary
): {
  group: THREE.Group;
  mesh: THREE.Mesh;
  basePositions: Float32Array;
  flutterWeights: Float32Array;
} {
  const group = new THREE.Group();

  // Rocky algae-covered benthic mound underneath
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x455046,
    map: tex.rockAlbedo,
    bumpMap: tex.rockBump,
    bumpScale: 0.3,
    roughness: 0.94,
  });
  const algaeMat = new THREE.MeshStandardMaterial({ color: 0x46682c, roughness: 0.92 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const r = (i % 2 === 0 ? 1.8 : 2.9);
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4 + (i % 3) * 0.45, 1), i % 2 === 0 ? rockMat : algaeMat);
    rock.scale.set(1.45, 0.52, 1.18);
    rock.position.set(Math.cos(a) * r, 0.38, Math.sin(a) * r * 0.8);
    rock.rotation.set(i * 0.3, a, 0.15);
    group.add(rock);
  }

  // Draped heaped canopy sheet (keeps mesh/basePositions/flutterWeights compatible with billowing loop)
  const geo = new THREE.PlaneGeometry(width, depth, 18, 14);
  geo.rotateX(-Math.PI / 2);
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const basePositions = new Float32Array(posAttr.array.length);
  const flutterWeights = new Float32Array(posAttr.count);
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const nx = x / (width * 0.5);
    const nz = z / (depth * 0.5);
    const r2 = nx * nx + nz * nz;
    const mound = Math.max(0, 1 - r2 * 0.88) * 2.15;
    const wrinkle = Math.sin(x * 1.1 + z * 0.8) * 0.28 + Math.cos(x * 0.7 - z * 1.2) * 0.22;
    const y = 0.22 + mound + wrinkle * Math.max(0.15, 1 - r2 * 0.6);
    posAttr.setY(i, y);
    basePositions[i * 3] = x;
    basePositions[i * 3 + 1] = y;
    basePositions[i * 3 + 2] = z;
    // Edges and upper loose tufts flutter softly in benthic surge
    flutterWeights[i] = Math.min(1, Math.max(0.15, 0.22 + (1 - Math.abs(mound - 1.1)) * 0.35));
  }
  geo.computeVertexNormals();

  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0xd4d9ca,
    map: tex.collapsedNetMap,
    alphaTest: 0.14,
    transparent: true,
    opacity: 0.94,
    roughness: 0.88,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, canopyMat);
  group.add(mesh);

  // Layered 3D twisted cordage loops in cream-gray and faded sea-green
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xc2c4b4, roughness: 0.9 });
  const seaGreenMat = new THREE.MeshStandardMaterial({ color: 0x5c9688, roughness: 0.86 });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = 1.1 + (i % 4) * 0.95;
    const pts = [
      new THREE.Vector3(Math.cos(a) * r, 0.55, Math.sin(a) * r * 0.75),
      new THREE.Vector3(Math.cos(a + 0.7) * (r * 0.68), 1.85 + (i % 3) * 0.42, Math.sin(a + 0.5) * r * 0.5),
      new THREE.Vector3(Math.cos(a + 1.4) * (r * 0.92), 0.72, Math.sin(a + 1.2) * r * 0.8),
    ];
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.055 + (i % 2) * 0.025, 5, false),
      i % 3 === 0 ? seaGreenMat : creamMat
    );
    group.add(tube);
  }

  // Corroded steel rebar/anchor stake poking through collapsed webbing
  const stake = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.13, 2.8, 7),
    new THREE.MeshStandardMaterial({ color: 0x4b3b30, roughness: 0.82, metalness: 0.58 })
  );
  stake.position.set(-0.6, 1.55, -0.35);
  stake.rotation.set(0.14, 0, -0.2);
  group.add(stake);

  // Pale fluffy biofilm/silt clumps clinging to mound top
  const fuzzMat = new THREE.MeshStandardMaterial({
    color: 0xd9dece,
    roughness: 0.98,
    transparent: true,
    opacity: 0.56,
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.35;
    const f = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45 + (i % 2) * 0.25, 1), fuzzMat);
    f.scale.set(1.3, 0.48, 1.1);
    f.position.set(Math.cos(a) * (1.2 + (i % 3) * 0.65), 1.65 + (i % 2) * 0.35, Math.sin(a) * 1.15);
    group.add(f);
  }

  return { group, mesh, basePositions, flutterWeights };
}

export function buildReefSharkModel(): { group: THREE.Group; tailPivot: THREE.Group } {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x5d7282, roughness: 0.38, metalness: 0.15 });
  const bellyMat = new THREE.MeshStandardMaterial({ color: 0xc9d7df, roughness: 0.45, metalness: 0.1 });

  const pts = [
    new THREE.Vector2(0.0, 2.5),
    new THREE.Vector2(0.28, 1.9),
    new THREE.Vector2(0.52, 0.8),
    new THREE.Vector2(0.58, -0.2),
    new THREE.Vector2(0.42, -1.4),
    new THREE.Vector2(0.2, -2.5),
    new THREE.Vector2(0.0, -3.1),
  ];
  const bodyGeo = new THREE.LatheGeometry(pts, 18);
  bodyGeo.scale(0.84, 1, 0.78);
  bodyGeo.rotateX(-Math.PI / 2); // snout faces -Z
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);

  // Pale underside stripe
  const under = new THREE.Mesh(new THREE.SphereGeometry(0.46, 12, 10), bellyMat);
  under.scale.set(0.8, 0.42, 3.6);
  under.position.set(0, -0.2, 0.0);
  group.add(under);

  // Prominent dorsal fin
  const dorsalShape = new THREE.Shape();
  dorsalShape.moveTo(0, 0);
  dorsalShape.lineTo(0.85, 0);
  dorsalShape.quadraticCurveTo(0.45, 0.85, 0.15, 1.05);
  dorsalShape.closePath();
  const dorsalGeo = new THREE.ExtrudeGeometry(dorsalShape, { depth: 0.08, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02 });
  dorsalGeo.rotateY(Math.PI / 2);
  const dorsal = new THREE.Mesh(dorsalGeo, bodyMat);
  dorsal.position.set(-0.04, 0.34, -0.25);
  group.add(dorsal);

  // Pectoral fins
  for (const s of [-1, 1]) {
    const pec = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 0.56), bodyMat);
    pec.position.set(s * 0.92, -0.22, -0.45);
    pec.rotation.y = s * -0.45;
    pec.rotation.z = s * -0.18;
    group.add(pec);
  }

  // Tail pivot
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0, 2.75);
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.lineTo(0.95, 1.15);
  tailShape.lineTo(0.42, 0.05);
  tailShape.lineTo(0.75, -0.78);
  tailShape.closePath();
  const tailGeo = new THREE.ShapeGeometry(tailShape);
  tailGeo.rotateY(Math.PI / 2);
  const tail = new THREE.Mesh(tailGeo, bodyMat);
  tail.material.side = THREE.DoubleSide;
  tailPivot.add(tail);
  group.add(tailPivot);

  return { group, tailPivot };
}

export function buildSeahorseModel(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xe6a139, roughness: 0.52, metalness: 0.12 });
  const crestMat = new THREE.MeshStandardMaterial({ color: 0xfde047, roughness: 0.42 });

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -1.1, 0.25),
    new THREE.Vector3(0, -1.35, 0.0),
    new THREE.Vector3(0, -1.0, -0.18),
    new THREE.Vector3(0, -0.35, -0.05),
    new THREE.Vector3(0, 0.32, 0.14),
    new THREE.Vector3(0, 0.85, 0.0),
    new THREE.Vector3(0, 1.02, -0.32),
  ]);
  const body = new THREE.Mesh(new THREE.TubeGeometry(curve, 22, 0.18, 10, false), mat);
  g.add(body);

  const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.52, 8), mat);
  snout.rotation.x = Math.PI / 2 - 0.15;
  snout.position.set(0, 0.96, -0.58);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.36, 0.26), crestMat);
  fin.position.set(0, 0.25, 0.34);
  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.28, 6), crestMat);
  crown.position.set(0, 1.18, 0.02);
  g.add(snout, fin, crown);

  g.scale.setScalar(1.35);
  return g;
}

export function buildOilDrum(tex: TextureLibrary): THREE.Group {
  const g = new THREE.Group();
  const drumMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.rustDrumAlbedo,
    roughness: 0.78,
    metalness: 0.62,
  });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x3b2c26, roughness: 0.85, metalness: 0.55 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 1.72, 16), drumMat);
  body.position.y = 0.86;
  const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.59, 0.04, 8, 18), rimMat);
  r1.rotation.x = Math.PI / 2;
  r1.position.y = 0.06;
  const r2 = r1.clone();
  r2.position.y = 0.58;
  const r3 = r1.clone();
  r3.position.y = 1.14;
  const r4 = r1.clone();
  r4.position.y = 1.66;
  g.add(body, r1, r2, r3, r4);
  return g;
}

export function buildSunkenTire(): THREE.Group {
  const g = new THREE.Group();
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.92, metalness: 0.05 });
  const tire = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.26, 12, 22), rubber);
  tire.rotation.x = Math.PI / 2;
  tire.position.y = 0.26;
  g.add(tire);
  return g;
}

export type PlasticDebrisVariant = 'bottle' | 'bag' | 'tray' | 'film';

export function buildPlasticDebris(
  variant: PlasticDebrisVariant,
  tex?: TextureLibrary
): THREE.Group {
  const g = new THREE.Group();
  if (variant === 'bottle') {
    // Crushed ribbed clear PET water bottle with pinched waist, blue cap & micro-bubble glint
    const petMat = new THREE.MeshPhysicalMaterial({
      color: 0xdff4ff,
      roughness: 0.14,
      metalness: 0.05,
      transparent: true,
      opacity: 0.54,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
      side: THREE.DoubleSide,
    });
    const capMat = new THREE.MeshStandardMaterial({ color: 0x1d68c4, roughness: 0.36 });
    const profile = [
      new THREE.Vector2(0.0, -0.44),
      new THREE.Vector2(0.18, -0.42),
      new THREE.Vector2(0.22, -0.34),
      new THREE.Vector2(0.19, -0.24),
      new THREE.Vector2(0.22, -0.14),
      new THREE.Vector2(0.14, -0.02), // crushed waist pinch
      new THREE.Vector2(0.21, 0.12),
      new THREE.Vector2(0.19, 0.22),
      new THREE.Vector2(0.21, 0.3),
      new THREE.Vector2(0.1, 0.43), // shoulder
      new THREE.Vector2(0.085, 0.51), // neck
      new THREE.Vector2(0.085, 0.55),
    ];
    const bodyGeo = new THREE.LatheGeometry(profile, 14);
    bodyGeo.scale(1.08, 1.0, 0.72); // flattened crushed silhouette
    const body = new THREE.Mesh(bodyGeo, petMat);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.09, 12), capMat);
    cap.position.y = 0.57;

    // Subtle trapped silvery air-bubble specular dots inside bottle
    const bubbleMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.58 });
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), bubbleMat);
      b.position.set((i - 1.5) * 0.055, -0.18 + i * 0.11, 0.12);
      g.add(b);
    }
    g.add(body, cap);
    g.rotation.set(Math.PI * 0.46, 0.3, 0.5);
  } else if (variant === 'bag') {
    // Open-mouth billowing translucent carrier bag inspired by real benthic plastic footage
    const bagMat = new THREE.MeshStandardMaterial({
      color: 0xeef3f5,
      map: tex?.plasticBagMap ?? null,
      roughness: 0.42,
      metalness: 0.02,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });
    const bagGeo = new THREE.SphereGeometry(0.72, 16, 12, 0, Math.PI * 2, 0.35, Math.PI * 0.85);
    const bp = bagGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bp.count; i++) {
      const x = bp.getX(i);
      const y = bp.getY(i);
      const z = bp.getZ(i);
      const crinkle = Math.sin(x * 7.5 + z * 5.2) * 0.09 + Math.cos(y * 6.4 - x * 4.8) * 0.06;
      bp.setXYZ(i, x * 1.18 + crinkle, y * 0.76 + crinkle * 0.5, z * 0.82 + crinkle);
    }
    bagGeo.computeVertexNormals();
    const shell = new THREE.Mesh(bagGeo, bagMat);
    shell.rotation.x = Math.PI * 0.38;

    // Dark weighted interior smudge/silt pocket resting inside bag mouth
    const pocket = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0x2a241f, roughness: 0.94 })
    );
    pocket.scale.set(1.2, 0.6, 0.9);
    pocket.position.set(-0.08, -0.18, 0.2);

    // Crinkled twin handles
    const h1 = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.036, 5, 12, Math.PI), bagMat);
    h1.position.set(-0.22, 0.36, 0.32);
    h1.rotation.set(0.35, 0.2, 0.45);
    const h2 = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.034, 5, 12, Math.PI), bagMat);
    h2.position.set(0.22, 0.34, 0.28);
    h2.rotation.set(0.25, -0.25, -0.35);

    g.add(shell, pocket, h1, h2);
  } else if (variant === 'tray') {
    // Clear ribbed thermoformed clamshell food container resting on algae
    const trayMat = new THREE.MeshPhysicalMaterial({
      color: 0xcfe8f2,
      roughness: 0.18,
      metalness: 0.06,
      transparent: true,
      opacity: 0.5,
      clearcoat: 0.85,
      side: THREE.DoubleSide,
    });
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 0.62), trayMat);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.035, 0.72), trayMat);
    lip.position.y = 0.11;
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.12, 0.62), trayMat);
    lid.position.set(0, 0.28, -0.45);
    lid.rotation.x = -0.68;
    // Structural bottom ribs
    for (let i = -3; i <= 3; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.54), trayMat);
      rib.position.set(i * 0.12, -0.1, 0);
      g.add(rib);
    }
    g.add(base, lip, lid);
    g.rotation.set(0.06, 0.45, -0.05);
  } else {
    // Dark weathered flexible polymer film / foil sheet tangled in benthic pocket
    const filmMat = new THREE.MeshStandardMaterial({
      color: 0x323b42,
      roughness: 0.48,
      metalness: 0.18,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
    });
    const geo = new THREE.PlaneGeometry(1.15, 0.85, 8, 6);
    const attr = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < attr.count; i++) {
      const x = attr.getX(i);
      const y = attr.getY(i);
      attr.setZ(i, Math.sin(x * 5.2) * 0.14 + Math.cos(y * 6.5) * 0.1);
    }
    geo.computeVertexNormals();
    const sheet = new THREE.Mesh(geo, filmMat);
    sheet.rotation.x = -Math.PI * 0.42;
    g.add(sheet);
  }
  return g;
}

/**
 * Red-brown / olive-ochre benthic turf algae & delicate pale hydroid tufts inspired by real seabed footage.
 */
export function buildBenthicAlgaeMound(variant: number): THREE.Group {
  const g = new THREE.Group();
  const palette = [0x5a3428, 0x4b4228, 0x6b3f2b, 0x3e4b2c];
  const tuftMat = new THREE.MeshStandardMaterial({
    color: palette[variant % palette.length],
    roughness: 0.94,
    metalness: 0.02,
  });
  const plumeMat = new THREE.MeshStandardMaterial({
    color: 0xb8bfa8,
    roughness: 0.85,
    transparent: true,
    opacity: 0.56,
    side: THREE.DoubleSide,
  });

  // Low organic mossy algal cushions
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + variant * 0.7;
    const rad = 0.28 + (i % 2) * 0.35;
    const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42 + (i % 2) * 0.18, 1), tuftMat);
    puff.scale.set(1.25, 0.55, 1.05);
    puff.position.set(Math.cos(ang) * rad, 0.14, Math.sin(ang) * rad);
    puff.rotation.set(i * 0.4, ang, i * 0.2);
    g.add(puff);
  }

  // Delicate translucent pale hydroid/seaweed blades catching sunlight
  for (let j = 0; j < 3; j++) {
    const a = j * 2.1 + variant;
    const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.72, 1, 3), plumeMat);
    blade.position.set(Math.cos(a) * 0.28, 0.38, Math.sin(a) * 0.28);
    blade.rotation.set(0.22, a, Math.sin(a) * 0.28);
    g.add(blade);
  }
  return g;
}

export function buildCoralCluster(variant: number): THREE.Group {
  const g = new THREE.Group();
  const colors = [0xe87966, 0xf59e0b, 0xc084fc, 0x38bdf8, 0xfb7185];
  const color = colors[variant % colors.length];
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.04 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.05, 0.55, 10), new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.92 }));
  base.position.y = 0.25;
  g.add(base);

  const branches = 5 + (variant % 3);
  for (let i = 0; i < branches; i++) {
    const ang = (i / branches) * Math.PI * 2 + variant * 0.4;
    const h = 1.1 + (i % 3) * 0.45;
    const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.22, h, 8), mat);
    branch.position.set(Math.cos(ang) * 0.42, 0.45 + h * 0.4, Math.sin(ang) * 0.42);
    branch.rotation.z = -Math.cos(ang) * 0.42;
    branch.rotation.x = Math.sin(ang) * 0.42;
    g.add(branch);
  }
  return g;
}

export function buildSeabedTerrain(tex: TextureLibrary, uTime: { value: number }): THREE.Mesh {
  const size = 240;
  const segs = 120;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, getSeabedHeight(x, z));
  }
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.sandAlbedo,
    bumpMap: tex.sandBump,
    bumpScale: 0.35,
    roughnessMap: tex.sandRoughness,
    roughness: 0.92,
    metalness: 0.02,
  });

  // Inject animated underwater caustic light shader while keeping PBR shadows & FogExp2
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCaustPos;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvCaustPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vCaustPos;')
      .replace(
        '#include <dithering_fragment>',
        `vec2 p = vCaustPos.xz * 0.24;
         float t = uTime * 0.55;
         float a = sin(p.x * 2.1 + t + sin(p.y * 1.7 - t * 0.8));
         float b = sin(p.y * 2.4 - t * 0.9 + cos(p.x * 1.9 + t * 0.7));
         float c = sin((p.x + p.y) * 1.65 + t * 0.6);
         float caustic = pow(clamp((a * b + c * 0.45) * 0.5 + 0.5, 0.0, 1.0), 5.0);
         float depthFade = smoothstep(-50.0, -8.0, vCaustPos.y);
         gl_FragColor.rgb += vec3(0.14, 0.52, 0.60) * caustic * depthFade * 0.22;
         #include <dithering_fragment>`
      );
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

export interface OceanSurfaceWaveUniforms {
  uWaveCount: { value: number };
  uWaveParams: { value: THREE.Vector4[] }; // (amp, k, omega, phase)
  uWaveDirs: { value: THREE.Vector2[] }; // (cos(dir), sin(dir))
}

export function createOceanWaveUniforms(): OceanSurfaceWaveUniforms {
  return {
    uWaveCount: { value: 0 },
    uWaveParams: {
      value: [
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
        new THREE.Vector4(0, 0, 0, 0),
      ],
    },
    uWaveDirs: {
      value: [
        new THREE.Vector2(1, 0),
        new THREE.Vector2(1, 0),
        new THREE.Vector2(1, 0),
        new THREE.Vector2(1, 0),
      ],
    },
  };
}

export function syncOceanWaveUniforms(
  uniforms: OceanSurfaceWaveUniforms,
  waves: Array<{ amp: number; length: number; dir: number; phase: number }>,
  gravity = 9.81
): void {
  const count = Math.min(4, waves.length);
  uniforms.uWaveCount.value = count;
  for (let i = 0; i < 4; i++) {
    if (i < count) {
      const w = waves[i];
      const k = (2 * Math.PI) / w.length;
      const om = Math.sqrt(gravity * k);
      uniforms.uWaveParams.value[i].set(w.amp, k, om, w.phase);
      uniforms.uWaveDirs.value[i].set(Math.cos(w.dir), Math.sin(w.dir));
    } else {
      uniforms.uWaveParams.value[i].set(0, 0, 0, 0);
      uniforms.uWaveDirs.value[i].set(1, 0);
    }
  }
}

export function buildOceanSurface(
  uTime: { value: number },
  waveUniforms: OceanSurfaceWaveUniforms = createOceanWaveUniforms()
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(240, 240, 64, 64);
  geo.rotateX(Math.PI / 2); // face downward into water cleanly
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime,
      uWaveCount: waveUniforms.uWaveCount,
      uWaveParams: waveUniforms.uWaveParams,
      uWaveDirs: waveUniforms.uWaveDirs,
      uDeepColor: { value: new THREE.Color(0x0a3c4e) },
      uSkyColor: { value: new THREE.Color(0x7dd3fc) },
      uSunColor: { value: new THREE.Color(0xe0f7ff) },
      uAlphaScale: { value: 1.0 },
    },
    vertexShader: `
      uniform float uTime;
      uniform int uWaveCount;
      uniform vec4 uWaveParams[4];
      uniform vec2 uWaveDirs[4];
      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec2 vSlope;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float h = 0.0;
        vec2 slope = vec2(0.0);
        for (int i = 0; i < 4; i++) {
          if (i >= uWaveCount) break;
          float amp = uWaveParams[i].x;
          float k = uWaveParams[i].y;
          float om = uWaveParams[i].z;
          float phase = uWaveParams[i].w;
          vec2 dir = uWaveDirs[i];
          float th = k * (pos.x * dir.x + pos.z * dir.y) - om * uTime + phase;
          h += amp * cos(th);
          slope += (-amp * k * sin(th)) * dir;
        }
        pos.y += h;
        vSlope = slope;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uSkyColor;
      uniform vec3 uSunColor;
      uniform float uAlphaScale;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec2 vSlope;
      void main() {
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        // Perturbed Snell's window using physical surface slope
        vec3 surfNormal = normalize(vec3(-vSlope.x, 1.0, -vSlope.y));
        float upDot = max(0.0, viewDir.y - dot(vSlope, viewDir.xz) * 0.35);
        float snell = smoothstep(0.26, 0.72, upDot);
        float slopeHighlight = clamp(length(vSlope) * 2.2, 0.0, 1.0);
        float sunGlow = pow(max(0.0, dot(viewDir, normalize(vec3(0.22, 0.94, -0.25) - surfNormal * 0.12))), 18.0);
        float shimmer = 0.5 + 0.5 * sin(vWorldPos.x * 0.45 + uTime * 1.7) * cos(vWorldPos.z * 0.4 - uTime * 1.3);
        vec3 col = mix(uDeepColor, uSkyColor, snell * 0.82);
        col += uSunColor * (sunGlow * 0.9 + shimmer * snell * 0.2 + slopeHighlight * 0.16);
        float distXZ = length(vWorldPos.xz - cameraPosition.xz);
        float distFade = 1.0 - smoothstep(20.0, 74.0, distXZ);
        float alpha = mix(0.86, 0.56, snell) * distFade * uAlphaScale;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0;
  return mesh;
}

export function buildPerimeterPiling(height: number): THREE.Group {
  const g = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x3b4956, roughness: 0.68, metalness: 0.72 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.45, metalness: 0.15 });
  const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.72, height, 10), steelMat);
  pylon.position.y = height * 0.5;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 1.4, 10), yellowMat);
  collar.position.y = height - 1.2;
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xf59e0b })
  );
  lamp.position.y = height + 0.4;
  g.add(pylon, collar, lamp);
  return g;
}

export function buildGodRayShaft(height: number, radiusTop: number, radiusBot: number, uTime: { value: number }): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBot, height, 14, 1, true);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime,
      uColor: { value: new THREE.Color(0x7dd3fc) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        float verticalFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
        float edge = pow(abs(dot(normalize(vNormal), normalize(vViewPos))), 1.7);
        float flicker = 0.72 + 0.28 * sin(uTime * 0.9 + vUv.x * 12.5);
        gl_FragColor = vec4(uColor, verticalFade * edge * flicker * 0.145);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geo, mat);
}
