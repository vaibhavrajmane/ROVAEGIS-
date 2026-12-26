import * as THREE from 'three';

function hash2d(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

export interface TextureLibrary {
  sandAlbedo: THREE.CanvasTexture;
  sandBump: THREE.CanvasTexture;
  sandRoughness: THREE.CanvasTexture;
  rockAlbedo: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  rovShellAlbedo: THREE.CanvasTexture;
  rustDrumAlbedo: THREE.CanvasTexture;
  ghostNetMap: THREE.CanvasTexture;
  ghostNetTornMap: THREE.CanvasTexture;
  collapsedNetMap: THREE.CanvasTexture;
  healthyFishMap: THREE.CanvasTexture;
  injuredFishMap: THREE.CanvasTexture;
  bandedFishMap: THREE.CanvasTexture;
  plasticBagMap: THREE.CanvasTexture;
  turtleShellMap: THREE.CanvasTexture;
  turtleSkinMap: THREE.CanvasTexture;
  marineSnowMap: THREE.CanvasTexture;
  oilPuffMap: THREE.CanvasTexture;
  sedimentPlumeMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  dispose: () => void;
}

export function createProceduralTextureLibrary(maxAnisotropy: number): TextureLibrary {
  const aniso = Math.min(8, Math.max(1, maxAnisotropy));
  const textures: THREE.CanvasTexture[] = [];

  const reg = (canvas: HTMLCanvasElement, isColor: boolean, repeat = 1): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.anisotropy = aniso;
    tex.needsUpdate = true;
    textures.push(tex);
    return tex;
  };

  // 1. Seabed Sand & Ripple Set (512x512)
  const [sandC, sandCtx] = makeCanvas(512, 512);
  const [sandBumpC, sandBumpCtx] = makeCanvas(512, 512);
  const [sandRoughC, sandRoughCtx] = makeCanvas(512, 512);
  const sandImg = sandCtx.createImageData(512, 512);
  const bumpImg = sandBumpCtx.createImageData(512, 512);
  const roughImg = sandRoughCtx.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const i = (y * 512 + x) * 4;
      const u = (x / 512) * Math.PI * 2;
      const v = (y / 512) * Math.PI * 2;
      const ripple = Math.sin(u * 6 + Math.sin(v * 3) * 1.4) * 0.5 + 0.5;
      const clod = Math.sin(u * 14 + Math.cos(v * 11) * 1.2) * 0.5 + 0.5;
      const grain = hash2d(x, y);
      const height = Math.max(0, Math.min(1, ripple * 0.28 + clod * 0.32 + grain * 0.4));

      // Authentic coastal teal-slate gravel & coral-rubble seabed tone (matches real nose-cam footage)
      sandImg.data[i] = Math.round(52 + height * 46 + (grain - 0.5) * 28);
      sandImg.data[i + 1] = Math.round(78 + height * 48 + (grain - 0.5) * 26);
      sandImg.data[i + 2] = Math.round(74 + height * 42 + (grain - 0.5) * 22);
      sandImg.data[i + 3] = 255;

      const b = Math.round(height * 255);
      bumpImg.data[i] = b;
      bumpImg.data[i + 1] = b;
      bumpImg.data[i + 2] = b;
      bumpImg.data[i + 3] = 255;

      const r = Math.round(220 + (1 - height) * 32);
      roughImg.data[i] = r;
      roughImg.data[i + 1] = r;
      roughImg.data[i + 2] = r;
      roughImg.data[i + 3] = 255;
    }
  }
  sandCtx.putImageData(sandImg, 0, 0);
  sandBumpCtx.putImageData(bumpImg, 0, 0);
  sandRoughCtx.putImageData(roughImg, 0, 0);
  // Dense coastal gravel, rubble clasts, pale shell flecks & subtle olive algae mottling
  for (let p = 0; p < 620; p++) {
    const px = hash2d(p, 3.1) * 512;
    const py = hash2d(p, 7.7) * 512;
    const pr = 1.4 + hash2d(p, 11.3) * 5.2;
    const kind = hash2d(p, 29.7);
    if (kind < 0.35) {
      sandCtx.fillStyle = `rgba(34, 52, 50, ${0.45 + hash2d(p, 4.1) * 0.35})`;
    } else if (kind < 0.7) {
      sandCtx.fillStyle = `rgba(92, 126, 118, ${0.4 + hash2d(p, 5.1) * 0.35})`;
    } else if (kind < 0.9) {
      sandCtx.fillStyle = `rgba(54, 86, 62, ${0.38 + hash2d(p, 6.2) * 0.3})`;
    } else {
      sandCtx.fillStyle = `rgba(146, 174, 166, ${0.42 + hash2d(p, 8.3) * 0.3})`;
    }
    sandCtx.beginPath();
    sandCtx.ellipse(px, py, pr, pr * 0.68, hash2d(p, 2.2) * Math.PI, 0, Math.PI * 2);
    sandCtx.fill();
  }
  const sandAlbedo = reg(sandC, true, 16);
  const sandBump = reg(sandBumpC, false, 16);
  const sandRoughness = reg(sandRoughC, false, 16);

  // 2. Stratified Coastal Basalt Rock Set (256x256)
  const [rockC, rockCtx] = makeCanvas(256, 256);
  const [rockBC, rockBCtx] = makeCanvas(256, 256);
  rockCtx.fillStyle = '#3d4c52';
  rockCtx.fillRect(0, 0, 256, 256);
  rockBCtx.fillStyle = '#808080';
  rockBCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    const strata = 0.5 + 0.5 * Math.sin(y * 0.14);
    const shade = Math.round(48 + strata * 42 + (hash2d(y, 4) - 0.5) * 18);
    rockCtx.fillStyle = `rgb(${shade}, ${shade + 9}, ${shade + 12})`;
    rockCtx.fillRect(0, y, 256, 3);
    const bs = Math.round(90 + strata * 110);
    rockBCtx.fillStyle = `rgb(${bs},${bs},${bs})`;
    rockBCtx.fillRect(0, y, 256, 3);
  }
  for (let s = 0; s < 350; s++) {
    const sx = hash2d(s, 1.3) * 256;
    const sy = hash2d(s, 8.9) * 256;
    const sr = 2 + hash2d(s, 4.1) * 7;
    rockCtx.fillStyle = hash2d(s, 2.5) > 0.65 ? 'rgba(66,98,84,0.35)' : 'rgba(22,30,36,0.28)';
    rockCtx.beginPath();
    rockCtx.arc(sx, sy, sr, 0, Math.PI * 2);
    rockCtx.fill();
  }
  const rockAlbedo = reg(rockC, true, 3);
  const rockBump = reg(rockBC, false, 3);

  // 3. ROV Yellow Syntactic Foam Shell with Panel Seams & AEGIS-01 Decal (512x256)
  const [rovC, rovCtx] = makeCanvas(512, 256);
  const grad = rovCtx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#f5c518');
  grad.addColorStop(0.55, '#eab308');
  grad.addColorStop(1, '#ca8a04');
  rovCtx.fillStyle = grad;
  rovCtx.fillRect(0, 0, 512, 256);
  // Subtle hazard stripe & seam lines
  rovCtx.strokeStyle = 'rgba(24, 24, 27, 0.35)';
  rovCtx.lineWidth = 3;
  rovCtx.strokeRect(18, 18, 476, 220);
  rovCtx.beginPath();
  rovCtx.moveTo(256, 18);
  rovCtx.lineTo(256, 238);
  rovCtx.stroke();
  // Dark marine industrial stencil band
  rovCtx.fillStyle = '#0f172a';
  rovCtx.fillRect(0, 178, 512, 26);
  rovCtx.fillStyle = '#f8fafc';
  rovCtx.font = 'bold 28px sans-serif';
  rovCtx.textAlign = 'center';
  rovCtx.fillText('AEGIS-01', 135, 118);
  rovCtx.fillText('SENTINEL', 378, 118);
  rovCtx.fillStyle = '#38bdf8';
  rovCtx.font = 'bold 15px monospace';
  rovCtx.fillText('RESEARCH ROV · 300M RATED', 256, 196);
  // Fastener bolts
  rovCtx.fillStyle = '#1e293b';
  for (let bx = 36; bx <= 476; bx += 62) {
    rovCtx.beginPath();
    rovCtx.arc(bx, 34, 4, 0, Math.PI * 2);
    rovCtx.arc(bx, 222, 4, 0, Math.PI * 2);
    rovCtx.fill();
  }
  const rovShellAlbedo = reg(rovC, true, 1);

  // 4. Rusted Metal Oil Drum Texture (256x256)
  const [drumC, drumCtx] = makeCanvas(256, 256);
  drumCtx.fillStyle = '#3b4a56';
  drumCtx.fillRect(0, 0, 256, 256);
  drumCtx.fillStyle = '#9a3412';
  drumCtx.fillRect(0, 72, 256, 48);
  drumCtx.fillStyle = '#b45309';
  drumCtx.fillRect(0, 120, 256, 8);
  for (let r = 0; r < 220; r++) {
    const rx = hash2d(r, 12.1) * 256;
    const ry = hash2d(r, 27.4) * 256;
    const rw = 4 + hash2d(r, 3.8) * 18;
    const rh = 3 + hash2d(r, 9.5) * 16;
    drumCtx.fillStyle = hash2d(r, 5.2) > 0.5 ? 'rgba(124,45,18,0.52)' : 'rgba(42,32,26,0.42)';
    drumCtx.fillRect(rx, ry, rw, rh);
  }
  const rustDrumAlbedo = reg(drumC, true, 1);

  // 5. Ghost Net Weathered Dark Twisted Polyethylene Cordage (tileable + torn hero sheet from real footage)
  const drawTwistedNet = (
    ctx: CanvasRenderingContext2D,
    size: number,
    cell: number,
    withCentralTear: boolean
  ) => {
    ctx.clearRect(0, 0, size, size);
    const cols = Math.floor(size / cell) + 1;
    const rows = Math.floor(size / cell) + 1;
    const pts: Array<Array<{ x: number; y: number }>> = [];
    for (let r = 0; r <= rows; r++) {
      const rowPts: Array<{ x: number; y: number }> = [];
      for (let c = 0; c <= cols; c++) {
        // Organic hand-knotted irregularity + gentle gravity sag across the middle
        const sagY = Math.sin((c / cols) * Math.PI) * Math.sin((r / rows) * Math.PI) * (cell * 0.42);
        const jx = (hash2d(c * 3.1, r * 7.3) - 0.5) * cell * 0.24;
        const jy = (hash2d(c * 5.7, r * 2.9) - 0.5) * cell * 0.24;
        rowPts.push({ x: c * cell + jx, y: r * cell + jy + sagY });
      }
      pts.push(rowPts);
    }

    const inTear = (ax: number, ay: number, bx: number, by: number): boolean => {
      if (!withCentralTear) return false;
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5;
      const dx = (mx - size * 0.48) / (size * 0.19);
      const dy = (my - size * 0.53) / (size * 0.12);
      const ragged = (hash2d(mx * 0.05, my * 0.05) - 0.5) * 0.45;
      return dx * dx + dy * dy + ragged < 1.0;
    };

    const drawCord = (p0: { x: number; y: number }, p1: { x: number; y: number }, seed: number) => {
      const mx = (p0.x + p1.x) * 0.5 + (hash2d(seed, 1.7) - 0.5) * 5;
      const my = (p0.y + p1.y) * 0.5 + (hash2d(seed, 4.3) - 0.5) * 5;
      // Dark navy-charcoal wet nylon core (silhouettes crisply against Snell's window)
      ctx.strokeStyle = 'rgba(14, 21, 30, 0.96)';
      ctx.lineWidth = 4.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(mx, my, p1.x, p1.y);
      ctx.stroke();

      // Subtle wet specular rim along twisted twine
      ctx.strokeStyle = 'rgba(66, 86, 102, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p0.x + 1, p0.y - 1);
      ctx.quadraticCurveTo(mx + 1, my - 1, p1.x + 1, p1.y - 1);
      ctx.stroke();
    };

    // Draw horizontal & vertical mesh strands with ragged frayed dangling ends around tear
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = pts[r][c];
        if (c < cols - 1) {
          const pr = pts[r][c + 1];
          if (!inTear(p.x, p.y, pr.x, pr.y)) {
            drawCord(p, pr, r * 31 + c * 17);
          } else if (withCentralTear && hash2d(c, r * 2.1) > 0.35) {
            // Frayed broken twine dangling into the rip opening
            ctx.strokeStyle = 'rgba(20, 28, 38, 0.9)';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.quadraticCurveTo(p.x + 8, p.y + 14, p.x + 14, p.y + 24);
            ctx.stroke();
          }
        }
        if (r < rows - 1) {
          const pd = pts[r + 1][c];
          if (!inTear(p.x, p.y, pd.x, pd.y)) {
            drawCord(p, pd, r * 53 + c * 11);
          } else if (withCentralTear && hash2d(c * 4.3, r) > 0.32) {
            ctx.strokeStyle = 'rgba(20, 28, 38, 0.9)';
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.quadraticCurveTo(p.x - 6, p.y + 12, p.x + 5, p.y + 28);
            ctx.stroke();
          }
        }
      }
    }

    // Braided knots + subtle olive-brown biofouling shreds clinging to knots
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = pts[r][c];
        if (inTear(p.x, p.y, p.x, p.y)) continue;
        ctx.fillStyle = 'rgba(12, 18, 26, 0.98)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.1, 0, Math.PI * 2);
        ctx.fill();

        if (hash2d(c * 8.1, r * 3.7) > 0.68) {
          ctx.strokeStyle = hash2d(c, r) > 0.5 ? 'rgba(68, 76, 54, 0.72)' : 'rgba(92, 74, 52, 0.65)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.quadraticCurveTo(p.x + 6, p.y + 11, p.x - 3, p.y + 22);
          ctx.stroke();
        }
      }
    }
  };

  const [netC, netCtx] = makeCanvas(512, 512);
  drawTwistedNet(netCtx, 512, 42, false);
  const ghostNetMap = reg(netC, true, 2);

  const [netTornC, netTornCtx] = makeCanvas(512, 512);
  drawTwistedNet(netTornCtx, 512, 34, true);
  const ghostNetTornMap = reg(netTornC, true, 1);
  ghostNetTornMap.wrapS = THREE.ClampToEdgeWrapping;
  ghostNetTornMap.wrapT = THREE.ClampToEdgeWrapping;

  // 5b. Collapsed Seabed Ghost Net Mound (cream-gray / faded sea-green tangled cordage + pale biofilm fuzz)
  const [cNetC, cNetCtx] = makeCanvas(512, 512);
  cNetCtx.clearRect(0, 0, 512, 512);
  const drawCollapsedStrands = (strokeColor: string, width: number, count: number, seedBase: number) => {
    cNetCtx.strokeStyle = strokeColor;
    cNetCtx.lineWidth = width;
    cNetCtx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const sx = hash2d(i + seedBase, 1.3) * 512;
      const sy = hash2d(i + seedBase, 4.7) * 512;
      const cx1 = sx + (hash2d(i + seedBase, 2.9) - 0.5) * 190;
      const cy1 = sy + (hash2d(i + seedBase, 8.1) - 0.5) * 170;
      const ex = cx1 + (hash2d(i + seedBase, 5.5) - 0.5) * 165;
      const ey = cy1 + (hash2d(i + seedBase, 9.2) - 0.5) * 145;
      cNetCtx.beginPath();
      cNetCtx.moveTo(sx, sy);
      cNetCtx.quadraticCurveTo(cx1, cy1, ex, ey);
      cNetCtx.stroke();
    }
  };
  // Soft diamond-web underlayer (cream-gray weathered twine)
  cNetCtx.strokeStyle = 'rgba(182, 186, 170, 0.78)';
  cNetCtx.lineWidth = 2.8;
  for (let d = -512; d < 1024; d += 26) {
    const wob = Math.sin(d * 0.04) * 10;
    cNetCtx.beginPath();
    cNetCtx.moveTo(d + wob, 0);
    cNetCtx.quadraticCurveTo(d + 160 + wob, 256, d + 320 - wob, 512);
    cNetCtx.stroke();
    cNetCtx.beginPath();
    cNetCtx.moveTo(d - wob, 512);
    cNetCtx.quadraticCurveTo(d + 160 + wob, 256, d + 320 + wob, 0);
    cNetCtx.stroke();
  }
  drawCollapsedStrands('rgba(196, 198, 180, 0.92)', 3.6, 54, 11);
  drawCollapsedStrands('rgba(92, 152, 138, 0.85)', 3.1, 32, 71);
  drawCollapsedStrands('rgba(148, 156, 138, 0.78)', 2.4, 38, 131);
  // Fluffy pale silt / biofilm fuzz tufts trapped in tangled webbing
  for (let f = 0; f < 46; f++) {
    const fx = hash2d(f, 15.3) * 512;
    const fy = hash2d(f, 23.7) * 512;
    const fr = 12 + hash2d(f, 6.4) * 28;
    const fg = cNetCtx.createRadialGradient(fx, fy, 1, fx, fy, fr);
    fg.addColorStop(0, 'rgba(214, 218, 200, 0.62)');
    fg.addColorStop(0.55, 'rgba(182, 190, 170, 0.28)');
    fg.addColorStop(1, 'rgba(182, 190, 170, 0)');
    cNetCtx.fillStyle = fg;
    cNetCtx.beginPath();
    cNetCtx.arc(fx, fy, fr, 0, Math.PI * 2);
    cNetCtx.fill();
  }
  const collapsedNetMap = reg(cNetC, true, 1);

  // 6. Fish Skin Texture — Healthy & Injured (dark olive-brown specimen from contamination footage)
  const buildFishTex = (injured: boolean): THREE.CanvasTexture => {
    const [fc, fctx] = makeCanvas(256, 256);
    if (injured) {
      // Dark olive-brown mottling wrapping cleanly around LatheGeometry circumference (U) & nose-tail (V)
      const fGrad = fctx.createLinearGradient(0, 0, 256, 0);
      fGrad.addColorStop(0, '#3e3d28');
      fGrad.addColorStop(0.32, '#5c5436');
      fGrad.addColorStop(0.5, '#726542');
      fGrad.addColorStop(0.68, '#5c5436');
      fGrad.addColorStop(1, '#3e3d28');
      fctx.fillStyle = fGrad;
      fctx.fillRect(0, 0, 256, 256);
      // Subtle dusky blotches from chronic stress / water contamination
      for (let m = 0; m < 18; m++) {
        const mx = hash2d(m, 3.3) * 256;
        const my = hash2d(m, 7.1) * 256;
        const mr = 14 + hash2d(m, 11.9) * 22;
        const mg = fctx.createRadialGradient(mx, my, 2, mx, my, mr);
        mg.addColorStop(0, m % 3 === 0 ? 'rgba(130, 108, 72, 0.34)' : 'rgba(38, 36, 24, 0.36)');
        mg.addColorStop(1, 'rgba(38, 36, 24, 0)');
        fctx.fillStyle = mg;
        fctx.beginPath();
        fctx.arc(mx, my, mr, 0, Math.PI * 2);
        fctx.fill();
      }
      // Faint inflamed lateral rub patch near mid-body
      const lg = fctx.createRadialGradient(128, 128, 3, 128, 128, 34);
      lg.addColorStop(0, 'rgba(164, 58, 52, 0.72)');
      lg.addColorStop(0.45, 'rgba(116, 126, 134, 0.42)');
      lg.addColorStop(1, 'rgba(92, 84, 54, 0)');
      fctx.fillStyle = lg;
      fctx.beginPath();
      fctx.arc(128, 128, 34, 0, Math.PI * 2);
      fctx.fill();
    } else {
      const fGrad = fctx.createLinearGradient(0, 0, 256, 0);
      fGrad.addColorStop(0, '#1e5b78');
      fGrad.addColorStop(0.45, '#59a6bd');
      fGrad.addColorStop(0.55, '#dbeafe');
      fGrad.addColorStop(1, '#1e5b78');
      fctx.fillStyle = fGrad;
      fctx.fillRect(0, 0, 256, 256);
    }

    // Subtle scale arc shimmer
    fctx.strokeStyle = injured ? 'rgba(218, 200, 152, 0.16)' : 'rgba(255,255,255,0.16)';
    fctx.lineWidth = 1;
    for (let y = 12; y < 248; y += 12) {
      for (let x = 0; x < 256; x += 14) {
        fctx.beginPath();
        fctx.arc(x + ((y / 12) % 2) * 7, y, 7, -Math.PI * 0.45, Math.PI * 0.45);
        fctx.stroke();
      }
    }

    return reg(fc, true, 1);
  };
  const healthyFishMap = buildFishTex(false);
  const injuredFishMap = buildFishTex(true);

  // 6b. Sergeant Major Banded Reef Fish (soft natural silvery blue-teal with muted slate bars along V axis)
  const [bfC, bfCtx] = makeCanvas(128, 256);
  const bfGrad = bfCtx.createLinearGradient(0, 0, 128, 0);
  bfGrad.addColorStop(0, '#5a8090');
  bfGrad.addColorStop(0.28, '#8cb0be');
  bfGrad.addColorStop(0.5, '#a8c6d0');
  bfGrad.addColorStop(0.72, '#8cb0be');
  bfGrad.addColorStop(1, '#5a8090');
  bfCtx.fillStyle = bfGrad;
  bfCtx.fillRect(0, 0, 128, 256);
  // Subtle dorsal olive-yellow tint along top strip
  bfCtx.fillStyle = 'rgba(146, 166, 78, 0.28)';
  bfCtx.fillRect(46, 20, 36, 190);
  // 5 soft, narrower slate-gray vertical bars (realistic underwater contrast, never harsh black/white zebra)
  bfCtx.fillStyle = 'rgba(34, 52, 64, 0.56)';
  for (const by of [62, 96, 130, 164, 198]) {
    bfCtx.fillRect(0, by - 5.5, 128, 11);
  }
  const bandedFishMap = reg(bfC, true, 1);

  // 6c. Translucent Polyethylene Carrier Bag Film (creases + faint blue print smudge from plastic video)
  const [bagC, bagCtx] = makeCanvas(256, 256);
  bagCtx.fillStyle = 'rgba(232, 238, 240, 0.88)';
  bagCtx.fillRect(0, 0, 256, 256);
  // Crinkle shading folds
  for (let k = 0; k < 28; k++) {
    const x1 = hash2d(k, 1.4) * 256;
    const y1 = hash2d(k, 5.2) * 256;
    const x2 = x1 + (hash2d(k, 9.1) - 0.5) * 110;
    const y2 = y1 + (hash2d(k, 3.8) - 0.5) * 110;
    bagCtx.strokeStyle = k % 2 === 0 ? 'rgba(255, 255, 255, 0.55)' : 'rgba(148, 163, 174, 0.38)';
    bagCtx.lineWidth = 2 + hash2d(k, 7.2) * 5;
    bagCtx.beginPath();
    bagCtx.moveTo(x1, y1);
    bagCtx.lineTo(x2, y2);
    bagCtx.stroke();
  }
  // Subtle weathered blue print stripe like real grocery carrier bags
  bagCtx.fillStyle = 'rgba(56, 134, 184, 0.32)';
  bagCtx.fillRect(28, 96, 196, 16);
  bagCtx.fillRect(46, 122, 112, 8);
  const plasticBagMap = reg(bagC, true, 1);

  // 7. Sea Turtle Carapace & Reticulated Scaled Skin (Hawksbill/Green style)
  const [tC, tCtx] = makeCanvas(256, 256);
  tCtx.fillStyle = '#333d2e';
  tCtx.fillRect(0, 0, 256, 256);
  tCtx.strokeStyle = '#9c936d';
  tCtx.lineWidth = 5;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const cx = col * 64 + 32 + (row % 2 === 0 ? 0 : 18);
      const cy = row * 64 + 32;
      tCtx.fillStyle = (row + col) % 2 === 0 ? '#273124' : '#4a4e32';
      tCtx.beginPath();
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + 0.2;
        const px = cx + Math.cos(ang) * 28;
        const py = cy + Math.sin(ang) * 24;
        if (k === 0) tCtx.moveTo(px, py);
        else tCtx.lineTo(px, py);
      }
      tCtx.closePath();
      tCtx.fill();
      tCtx.stroke();
      // Amber starburst streak inside scute
      tCtx.fillStyle = 'rgba(138, 118, 66, 0.35)';
      tCtx.beginPath();
      tCtx.arc(cx, cy, 11, 0, Math.PI * 2);
      tCtx.fill();
    }
  }
  const turtleShellMap = reg(tC, true, 1);

  const [tsC, tsCtx] = makeCanvas(256, 256);
  tsCtx.fillStyle = '#b9b092';
  tsCtx.fillRect(0, 0, 256, 256);
  // Dark olive-charcoal reticulated dermal scales on pale cream-beige borders
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const sx = col * 32 + 16 + (row % 2 === 0 ? 0 : 10);
      const sy = row * 32 + 16;
      tsCtx.fillStyle = (row + col) % 3 === 0 ? '#2d332c' : '#3e4738';
      tsCtx.beginPath();
      tsCtx.ellipse(sx, sy, 12 + (hash2d(col, row) - 0.5) * 4, 10 + (hash2d(row, col) - 0.5) * 3, hash2d(col + 3, row) * 0.6, 0, Math.PI * 2);
      tsCtx.fill();
    }
  }
  const turtleSkinMap = reg(tsC, true, 2);

  // 8. Soft Radial Marine Snow / Silt Sprite (64x64)
  const [msC, msCtx] = makeCanvas(64, 64);
  const msG = msCtx.createRadialGradient(32, 32, 0, 32, 32, 30);
  msG.addColorStop(0, 'rgba(218, 240, 245, 0.92)');
  msG.addColorStop(0.45, 'rgba(160, 215, 224, 0.42)');
  msG.addColorStop(1, 'rgba(160, 215, 224, 0)');
  msCtx.fillStyle = msG;
  msCtx.fillRect(0, 0, 64, 64);
  const marineSnowMap = reg(msC, true, 1);
  marineSnowMap.wrapS = THREE.ClampToEdgeWrapping;
  marineSnowMap.wrapT = THREE.ClampToEdgeWrapping;

  // 9. Dark Iridescent Oil Puff Sprite (128x128)
  const [opC, opCtx] = makeCanvas(128, 128);
  const opG = opCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  opG.addColorStop(0, 'rgba(10, 12, 16, 0.92)');
  opG.addColorStop(0.45, 'rgba(18, 24, 34, 0.68)');
  opG.addColorStop(0.75, 'rgba(54, 38, 62, 0.25)');
  opG.addColorStop(1, 'rgba(10, 16, 24, 0)');
  opCtx.fillStyle = opG;
  opCtx.fillRect(0, 0, 128, 128);
  const oilPuffMap = reg(opC, true, 1);
  oilPuffMap.wrapS = THREE.ClampToEdgeWrapping;
  oilPuffMap.wrapT = THREE.ClampToEdgeWrapping;

  // 9b. Emulsified Greenish-Tan Surface Sediment & Oil Discharge Sprite (128x128)
  const [spC, spCtx] = makeCanvas(128, 128);
  const spG = spCtx.createRadialGradient(64, 64, 6, 64, 64, 62);
  spG.addColorStop(0, 'rgba(154, 152, 118, 0.72)');
  spG.addColorStop(0.45, 'rgba(128, 138, 112, 0.44)');
  spG.addColorStop(0.78, 'rgba(98, 122, 108, 0.16)');
  spG.addColorStop(1, 'rgba(84, 114, 106, 0)');
  spCtx.fillStyle = spG;
  spCtx.fillRect(0, 0, 128, 128);
  const sedimentPlumeMap = reg(spC, true, 1);
  sedimentPlumeMap.wrapS = THREE.ClampToEdgeWrapping;
  sedimentPlumeMap.wrapT = THREE.ClampToEdgeWrapping;

  // 10. Soft Contact Shadow Disc (128x128)
  const [csC, csCtx] = makeCanvas(128, 128);
  const csG = csCtx.createRadialGradient(64, 64, 4, 64, 64, 60);
  csG.addColorStop(0, 'rgba(2, 6, 12, 0.72)');
  csG.addColorStop(0.55, 'rgba(2, 6, 12, 0.28)');
  csG.addColorStop(1, 'rgba(2, 6, 12, 0)');
  csCtx.fillStyle = csG;
  csCtx.fillRect(0, 0, 128, 128);
  const contactShadowMap = reg(csC, true, 1);
  contactShadowMap.wrapS = THREE.ClampToEdgeWrapping;
  contactShadowMap.wrapT = THREE.ClampToEdgeWrapping;

  return {
    sandAlbedo,
    sandBump,
    sandRoughness,
    rockAlbedo,
    rockBump,
    rovShellAlbedo,
    rustDrumAlbedo,
    ghostNetMap,
    ghostNetTornMap,
    collapsedNetMap,
    healthyFishMap,
    injuredFishMap,
    bandedFishMap,
    plasticBagMap,
    turtleShellMap,
    turtleSkinMap,
    marineSnowMap,
    oilPuffMap,
    sedimentPlumeMap,
    contactShadowMap,
    dispose: () => {
      textures.forEach((t) => t.dispose());
    },
  };
}
