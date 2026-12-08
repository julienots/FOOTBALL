// Retransmission 3D d'une étape : route en relief, terrain, arbres, public dans les cols,
// flamme rouge, arche d'arrivée, coureurs qui pédalent (instanciés), motos et voitures
// suiveuses, réalisation moto / hélicoptère / caméra d'arrivée.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { roomEnv, disposeScene } from '../core/gfx.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvasTex } from '../football/stadium.js';
import { sampleCourse, STEP } from './data.js';
import { CDT } from './engine.js';
import { RNG, clamp } from '../core/rng.js';

const RW = 3.4; // demi-largeur de route
const OFFS = [-160, -70, -30, -12, -6, -RW - 0.6, RW + 0.6, 6, 12, 30, 70, 160]; // colonnes du terrain

// hauteur du terrain par rapport à la route selon le décalage latéral
function sideH(type, off, side, n1, n2) {
  const a = Math.abs(off);
  if (a < RW + 1) return -0.05;
  if (type === 'montagne') {
    // flanc de montagne : talus qui monte d'un côté, ravin de l'autre
    return side > 0 ? Math.pow(a - RW, 1.08) * (0.45 + n1 * 0.25) : -Math.pow(a - RW, 1.0) * (0.25 + n2 * 0.2);
  }
  if (type === 'accidente') return (side > 0 ? 1 : -0.6) * (a - RW) * (0.12 + n1 * 0.12) + Math.sin(a * 0.05 + n2 * 6) * 3;
  return Math.sin(a * 0.04 + n1 * 6) * 1.2 * (a / 80) - 0.3;
}

function valueNoise(seed) {
  const rng = new RNG(seed);
  const T = Array.from({ length: 512 }, () => rng.next());
  return (x) => { const i = Math.floor(x), f = x - i, a = T[i & 511], b = T[(i + 1) & 511]; const u = f * f * (3 - 2 * f); return a + (b - a) * u; };
}

// segments du coureur (repère local : avant = +z, haut = +y)
const UP = new THREE.Vector3(0, 1, 0);
const L1 = 0.44, L2 = 0.44;

export class CyclingView {
  constructor(renderer, info, quality) {
    this.renderer = renderer;
    this.stage = info.stage; this.C = info.course; this.riders = info.riders;
    const C = this.C, P = C.pts, type = this.stage.type;
    const scene = (this.scene = new THREE.Scene());
    const sky = new Sky(); sky.scale.setScalar(9000);
    const u = sky.material.uniforms; u.turbidity.value = type === 'montagne' ? 2.5 : 5; u.rayleigh.value = 1.3; u.mieCoefficient.value = 0.004;
    u.sunPosition.value.setFromSphericalCoords(1, THREE.MathUtils.degToRad(50), THREE.MathUtils.degToRad(140));
    scene.add(sky);
    scene.fog = new THREE.Fog(type === 'montagne' ? 0xc9dbea : 0xbfd3e3, 250, type === 'montagne' ? 2600 : 1500);
    scene.environment = roomEnv(renderer); scene.environmentIntensity = 0.45;
    scene.add(new THREE.HemisphereLight(0xe3f1ff, 0x4a5a36, 0.75));
    const sun = new THREE.DirectionalLight(0xfff0d8, 2.7);
    sun.castShadow = quality !== 'low';
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 10, far: 500 });
    sun.shadow.bias = -0.0004;
    scene.add(sun); scene.add(sun.target);
    this.sun = sun;
    const rng = new RNG(this.stage.seed + '-view');
    const nA = valueNoise(this.stage.seed + 'a'), nB = valueNoise(this.stage.seed + 'b');
    // ---------- Relief lointain : collines ou montagnes jusqu'à l'horizon ----------
    const coarse = []; for (let i = 0; i < C.N; i += 10) coarse.push(P[i]);
    const nC = valueNoise(this.stage.seed + 'c');
    const relief = type === 'montagne' ? 1 : type === 'accidente' ? 0.35 : 0.08;
    const nearest = (x, z) => { let bd = 1e18, bp = coarse[0]; for (const q of coarse) { const d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d < bd) { bd = d; bp = q; } } return [bp, Math.sqrt(bd)]; };
    const farH = (x, z) => {
      const [q, d] = nearest(x, z);
      const hills = (nC(x * 0.0021 + 7) + nC(z * 0.0019 + 31) - 1) * 2 + (nC(x * 0.006 + z * 0.004) - 0.5);
      const rise = Math.max(0, d - 120);
      return q.y + rise * (0.06 + relief * 0.32) * (0.7 + hills * 0.6) + hills * (6 + 90 * relief) * Math.min(1, rise / 400) - (type === 'plat' ? 0.5 : 0);
    };
    const grass = new THREE.Color(type === 'montagne' ? 0x4f7a34 : 0x5d8c3a), rock = new THREE.Color(0x8a8378), dry = new THREE.Color(0x9a9a52), snow = new THREE.Color(0xf2f5f7), forest = new THREE.Color(type === 'plat' ? 0x41692c : 0x2f5428);
    const tmp = new THREE.Color();
    const colorAt = (alt, steep, n) => {
      tmp.copy(grass).lerp(dry, n * 0.35);
      if (steep > 0.6) tmp.lerp(rock, clamp((steep - 0.6) * 1.6, 0, 0.85));
      if (alt > 1750) tmp.lerp(rock, clamp((alt - 1750) / 250, 0, 0.7));
      if (alt > 2050) tmp.lerp(snow, clamp((alt - 2050) / 200, 0, 0.92));
      return tmp;
    };
    // ---------- Terrain le long de la route ----------
    const step = 2; // un point sur deux (20 m)
    const rows = [];
    for (let i = 0; i < C.N; i += step) rows.push(i);
    if (rows[rows.length - 1] !== C.N - 1) rows.push(C.N - 1);
    const M = OFFS.length, roadBand = OFFS.indexOf(-RW - 0.6);
    const pos = new Float32Array(rows.length * M * 3), col = new Float32Array(rows.length * M * 3), uv = new Float32Array(rows.length * M * 2);
    rows.forEach((i, r) => {
      const p = P[i];
      // le côté du talus change de temps en temps (lacets)
      const sideSign = nA(i * 0.004) > 0.5 ? 1 : -1;
      OFFS.forEach((off, c) => {
        const side = Math.sign(off) * sideSign;
        const x = p.x + p.nx * off, z = p.z + p.nz * off;
        let y = Math.abs(off) >= 160 ? farH(x, z) : p.y + sideH(type, off, side, nA(i * 0.01 + c), nB(i * 0.013 + c * 3));
        if (Math.abs(off) === 70) y = 0.5 * y + 0.5 * farH(x, z);
        const k = (r * M + c) * 3;
        pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
        uv[(r * M + c) * 2] = off / 8; uv[(r * M + c) * 2 + 1] = p.s / 8;
        const cc = colorAt(y, Math.abs(y - p.y) / Math.max(1, Math.abs(off)), nB(i * 0.02 + c));
        col[k] = cc.r; col[k + 1] = cc.g; col[k + 2] = cc.b;
      });
    });
    const idx = [];
    for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < M - 1; c++) {
      if (c === roadBand) continue; // la route occupe cette bande
      const a = r * M + c, b = a + 1, d = a + M, e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    tg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    tg.setIndex(idx); tg.computeVertexNormals();
    const grassTex = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, w, h); for (let i = 0; i < 7000; i++) { const v = 150 + Math.random() * 105; g.fillStyle = `rgba(${v},${v},${v},0.5)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); } }, { cache: 'velo-grass' });
    grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
    const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: grassTex, roughness: 1 });
    const terrain = new THREE.Mesh(tg, terrainMat);
    terrain.receiveShadow = true; scene.add(terrain);
    // grille de relief autour de tout le parcours (sous la bande, enfoncée près de la route)
    {
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const q of coarse) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); }
      const pad = 3500; x0 -= pad; x1 += pad; z0 -= pad; z1 += pad;
      const G = quality === 'low' ? 110 : 160;
      const gp = new Float32Array((G + 1) * (G + 1) * 3), gc = new Float32Array((G + 1) * (G + 1) * 3), guv = new Float32Array((G + 1) * (G + 1) * 2);
      const gi = [];
      for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
        const x = x0 + ((x1 - x0) * i) / G, z = z0 + ((z1 - z0) * j) / G;
        const [q, d] = nearest(x, z);
        let y = farH(x, z);
        if (d < 260) y -= 14 * (1 - d / 260) + 2; // sous la bande de terrain détaillée
        const k = (j * (G + 1) + i);
        gp[k * 3] = x; gp[k * 3 + 1] = y; gp[k * 3 + 2] = z;
        guv[k * 2] = x / 40; guv[k * 2 + 1] = z / 40;
        const cc = colorAt(y, Math.abs(y - q.y) / Math.max(60, d), nC(x * 0.01 + z * 0.013));
        if (y < 1700 && nC(x * 0.004 - z * 0.003 + 11) > 0.55) cc.lerp(forest, 0.65); // forêts
        gc[k * 3] = cc.r; gc[k * 3 + 1] = cc.g; gc[k * 3 + 2] = cc.b;
        if (i < G && j < G) { const a = k, b = k + 1, c2 = k + G + 1, e = c2 + 1; gi.push(a, c2, b, b, c2, e); }
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.BufferAttribute(gp, 3));
      gg.setAttribute('color', new THREE.BufferAttribute(gc, 3));
      gg.setAttribute('uv', new THREE.BufferAttribute(guv, 2));
      gg.setIndex(gi); gg.computeVertexNormals();
      const far = new THREE.Mesh(gg, terrainMat);
      far.receiveShadow = true; scene.add(far);
    }
    // ---------- Route ----------
    const asphalt = canvasTex(256, 512, (g, w, h) => {
      g.fillStyle = '#4a4c50'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 16000; i++) { const c = 50 + Math.random() * 45; g.fillStyle = `rgb(${c},${c},${c + 3})`; g.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
      g.fillStyle = '#ececec'; g.fillRect(6, 0, 5, h); g.fillRect(w - 11, 0, 5, h);
      g.fillStyle = '#e8e8e8'; g.fillRect(w / 2 - 3, 0, 6, h * 0.45); // ligne médiane discontinue
    }, { aniso: 8, cache: 'velo-asphalt' });
    asphalt.wrapS = asphalt.wrapT = THREE.RepeatWrapping;
    const rp = [], ruv = [], ridx = [];
    for (let i = 0; i < C.N; i++) {
      const p = P[i];
      rp.push(p.x - p.nx * RW, p.y + 0.02, p.z - p.nz * RW, p.x + p.nx * RW, p.y + 0.02, p.z + p.nz * RW);
      ruv.push(0, p.s / 16, 1, p.s / 16);
      if (i < C.N - 1) ridx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(ruv, 2));
    rg.setIndex(ridx); rg.computeVertexNormals();
    const road = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.82 }));
    road.receiveShadow = true; scene.add(road);
    // ---------- Arbres ----------
    const o = new THREE.Object3D();
    const nT = quality === 'low' ? 900 : 2200;
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.3, 2.4, 5).translate(0, 1.2, 0), new THREE.MeshStandardMaterial({ color: 0x5d4037, roughness: 1 }), nT);
    const conif = type !== 'plat';
    const leafGeo = conif ? new THREE.ConeGeometry(2.2, 7.5, 7).translate(0, 5.6, 0) : new THREE.IcosahedronGeometry(2.8, 1).translate(0, 4.6, 0);
    const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), nT);
    const leafCols = (conif ? ['#24502a', '#2e5e2f', '#1f4424', '#355f33'] : ['#3f7a32', '#4c8a38', '#5f9440', '#36692c']).map(c => new THREE.Color(c));
    let ti = 0;
    for (let k = 0; k < nT * 3 && ti < nT; k++) {
      const i = rng.int(0, C.N - 1), p = P[i];
      if (p.y > 1900) continue;
      const off = (rng.chance(0.5) ? 1 : -1) * rng.range(9, 140);
      const sideSign = nA(i * 0.004) > 0.5 ? 1 : -1;
      const h = sideH(type, off, Math.sign(off) * sideSign, nA(i * 0.01 + 6), nB(i * 0.013 + 18));
      if (Math.abs(h) / Math.abs(off) > 0.9) continue; // pas d'arbres sur les rochers
      o.position.set(p.x + p.nx * off, p.y + h * (Math.abs(off) > 30 ? 0.9 : 1) - 0.3, p.z + p.nz * off);
      o.rotation.set(0, rng.range(0, 6.28), 0); o.scale.setScalar(rng.range(0.75, 1.45)); o.updateMatrix();
      trunk.setMatrixAt(ti, o.matrix); leaves.setMatrixAt(ti, o.matrix); leaves.setColorAt(ti, rng.pick(leafCols)); ti++;
    }
    trunk.count = leaves.count = ti; leaves.castShadow = quality !== 'low';
    scene.add(trunk); scene.add(leaves);
    // ---------- Public : cols, derniers kilomètres ----------
    const fans = [];
    const crowdAt = (s0, s1, dens, barrier) => {
      for (let s = s0; s < s1; s += 1) {
        if (!rng.chance(dens)) continue;
        const p = sampleCourse(C, s), sd = rng.chance(0.5) ? 1 : -1;
        const off = sd * (RW + (barrier ? 1.6 : rng.range(0.9, 3.5)) + rng.range(0, barrier ? 1.6 : 2.5));
        fans.push({ x: p.x + p.nx * off, y: p.y, z: p.z + p.nz * off, yaw: Math.atan2(-p.nx * sd, -p.nz * sd) });
      }
    };
    for (const sm of C.summits) crowdAt(Math.max(0, sm.s - (sm.cat <= 1 ? 4000 : 1200)), sm.s + 80, sm.cat <= 1 ? 0.55 : 0.35, false);
    crowdAt(Math.max(0, C.len - 2500), C.len - 420, 0.5, false);
    crowdAt(C.len - 420, C.len + 60, 1.6, true);
    const fanN = Math.min(fans.length, quality === 'low' ? 1500 : 4000);
    const fanGeo = mergeGeometries([new THREE.BoxGeometry(0.42, 0.62, 0.26).translate(0, 1.15, 0), new THREE.BoxGeometry(0.34, 0.85, 0.22).translate(0, 0.43, 0), new THREE.SphereGeometry(0.12, 8, 6).translate(0, 1.6, 0)].map(g => g.toNonIndexed()));
    const crowd = new THREE.InstancedMesh(fanGeo, new THREE.MeshStandardMaterial({ roughness: 0.9 }), Math.max(1, fanN));
    const fanCols = ['#d32f2f', '#1976d2', '#fbc02d', '#ffffff', '#212121', '#388e3c', '#f57c00', '#7b1fa2', '#e0e0e0', '#ff4081'].map(c => new THREE.Color(c));
    for (let i = 0; i < fanN; i++) {
      const f = fans[Math.floor((i * fans.length) / fanN)];
      o.position.set(f.x, f.y, f.z); o.rotation.set(0, f.yaw, 0); o.scale.setScalar(rng.range(0.9, 1.08)); o.updateMatrix();
      crowd.setMatrixAt(i, o.matrix); crowd.setColorAt(i, rng.pick(fanCols));
    }
    crowd.count = fanN; scene.add(crowd);
    this.crowdMesh = crowd; this.fans = fans.slice(0, fanN);
    // ---------- Barrières, panneaux, flamme rouge, arrivée ----------
    const boards = canvasTex(512, 64, (g, w, h) => {
      const ads = [['VÉLO+', '#ffd600', '#111'], ['AZURIA', '#1565c0', '#fff'], ['SPORT TV', '#e53935', '#fff'], ['GRAND TOUR', '#2e7d32', '#fff']];
      ads.forEach(([t, bg, fg], i) => { g.fillStyle = bg; g.fillRect(i * 128, 0, 128, h); g.fillStyle = fg; g.font = 'italic 900 26px Arial'; g.textAlign = 'center'; g.fillText(t, i * 128 + 64, 42, 120); });
    }, { cache: 'velo-boards' });
    boards.wrapS = THREE.RepeatWrapping;
    const bpos = [], buv = [], bidx = [];
    let bv = 0;
    for (const sd of [-1, 1]) {
      const s0 = C.len - 420, s1 = C.len + 40;
      for (let s = s0; s <= s1; s += 5) {
        const p = sampleCourse(C, Math.min(s, C.len)), ext = Math.max(0, s - C.len);
        const x = p.x + p.tx * ext + p.nx * sd * (RW + 0.5), z = p.z + p.tz * ext + p.nz * sd * (RW + 0.5);
        bpos.push(x, p.y, z, x, p.y + 1.0, z);
        buv.push((-sd * (s - s0)) / 20, 0, (-sd * (s - s0)) / 20, 1);
        if (s + 5 <= s1) bidx.push(bv, bv + 2, bv + 1, bv + 1, bv + 2, bv + 3);
        bv += 2;
      }
    }
    const bgeo = new THREE.BufferGeometry();
    bgeo.setAttribute('position', new THREE.Float32BufferAttribute(bpos, 3));
    bgeo.setAttribute('uv', new THREE.Float32BufferAttribute(buv, 2));
    bgeo.setIndex(bidx); bgeo.computeVertexNormals();
    scene.add(new THREE.Mesh(bgeo, new THREE.MeshStandardMaterial({ map: boards, side: THREE.DoubleSide, roughness: 0.6 })));
    const arch = (s, color, text, sub, h = 6.2) => {
      const p = sampleCourse(C, s);
      const g = new THREE.Group();
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
      for (const sd of [-1, 1]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, h, 10), m); post.position.set(sd * (RW + 1.2), h / 2, 0); post.castShadow = true; g.add(post); }
      const tex = canvasTex(1024, 128, (c, w, hh) => { c.fillStyle = color; c.fillRect(0, 0, w, hh); c.fillStyle = '#fff'; c.font = 'italic 900 78px Arial'; c.textAlign = 'center'; c.fillText(text, w / 2, 86, w - 40); if (sub) { c.font = 'bold 22px Arial'; c.fillText(sub, w / 2, 118, w - 40); } });
      const banner = new THREE.Mesh(new THREE.BoxGeometry(2 * RW + 3.4, 1.5, 0.6), [m, m, m, m, new THREE.MeshStandardMaterial({ map: tex }), new THREE.MeshStandardMaterial({ map: tex })]);
      banner.position.y = h; banner.castShadow = true; g.add(banner);
      g.position.set(p.x, p.y, p.z); g.rotation.y = Math.atan2(p.tx, p.tz);
      scene.add(g);
      return g;
    };
    arch(C.len, '#1a237e', 'ARRIVÉE', this.stage.to.toUpperCase());
    if (C.len > 1200) {
      const fr = arch(C.len - 1000, '#c62828', '1 KM', 'FLAMME ROUGE', 5);
      const flag = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.6, 3).rotateZ(Math.PI), new THREE.MeshStandardMaterial({ color: 0xe53935, side: THREE.DoubleSide }));
      flag.position.set(0, 4.1, 0); flag.scale.z = 0.1; fr.add(flag);
    }
    // ligne d'arrivée peinte
    const lineTex = canvasTex(128, 16, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#111'; for (let x = 0; x < 16; x++) g.fillRect(x * 8, (x % 2) * 8, 8, 8); }, { cache: 'velo-line' });
    const pf = sampleCourse(C, C.len);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(2 * RW, 0.8), new THREE.MeshStandardMaterial({ map: lineTex }));
    line.rotation.order = 'YXZ'; line.rotation.set(-Math.PI / 2, Math.atan2(pf.tx, pf.tz), 0); line.position.set(pf.x, pf.y + 0.04, pf.z);
    scene.add(line);
    // bornes kilométriques et inscriptions des supporters sur la route des cols
    const kmTex = (k) => canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#c62828'; g.fillRect(0, 0, w, 34); g.fillStyle = '#111'; g.font = 'bold 56px Arial'; g.textAlign = 'center'; g.fillText(k, w / 2, 100); g.fillStyle = '#fff'; g.font = 'bold 22px Arial'; g.fillText('KM', w / 2, 26); });
    for (let k = 2; k <= 25; k++) {
      if (k * 1000 > C.len - 100) break;
      const p = sampleCourse(C, C.len - k * 1000);
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.75, 0.2), [0, 0, 0, 0, 1, 1].map(i => (i ? new THREE.MeshStandardMaterial({ map: kmTex(k) }) : new THREE.MeshStandardMaterial({ color: 0xffffff }))));
      b.position.set(p.x + p.nx * (RW + 1.2), p.y + 0.4, p.z + p.nz * (RW + 1.2)); b.rotation.y = Math.atan2(p.tx, p.tz);
      scene.add(b);
    }
    const names = this.riders.filter(r => r.star || r.role === 'leader').map(r => r.short.toUpperCase());
    const decal = (txt) => canvasTex(256, 64, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,0.88)'; g.font = 'italic 900 44px Arial'; g.textAlign = 'center'; g.fillText(txt, w / 2, 48, w - 10); });
    for (const sm of C.summits) {
      for (let j = 0; j < 7; j++) {
        const s = sm.s - 200 - j * rng.range(250, 600);
        if (s < 0) break;
        const p = sampleCourse(C, s);
        const t = rng.chance(0.6) ? 'ALLEZ ' + rng.pick(names) : rng.pick(['ALLEZ !', 'VAS-Y !', 'COURAGE', 'AZURIA', 'BRAVO']);
        const d = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshStandardMaterial({ map: decal(t), transparent: true, depthWrite: false, roughness: 0.9 }));
        d.rotation.order = 'YXZ'; d.rotation.set(-Math.PI / 2, Math.atan2(p.tx, p.tz) + Math.PI, 0);
        d.position.set(p.x, p.y + 0.05, p.z); scene.add(d);
      }
    }
    // ---------- Coureurs (instanciés) ----------
    const N = this.riders.length;
    this.N = N;
    const std = (c, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
    const mk = (geo, mat, n) => { const im = new THREE.InstancedMesh(geo, mat, n); im.castShadow = true; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(im); return im; };
    const frameGeo = mergeGeometries([
      new THREE.CylinderGeometry(0.018, 0.018, 0.62, 5).rotateX(Math.PI / 2).rotateX(-0.12).translate(0, 0.72, 0.02), // tube horizontal
      new THREE.CylinderGeometry(0.022, 0.022, 0.6, 5).rotateX(0.95).translate(0, 0.52, 0.18), // tube diagonal
      new THREE.CylinderGeometry(0.018, 0.018, 0.5, 5).rotateX(-0.3).translate(0, 0.55, -0.23), // tube de selle
      new THREE.CylinderGeometry(0.014, 0.014, 0.42, 5).rotateX(Math.PI / 2).translate(0, 0.34, -0.2), // bases
      new THREE.CylinderGeometry(0.016, 0.016, 0.42, 5).rotateX(0.35).translate(0, 0.53, 0.48), // fourche
      new THREE.BoxGeometry(0.42, 0.025, 0.04).translate(0, 0.86, 0.5), // cintre
      new THREE.BoxGeometry(0.12, 0.03, 0.26).translate(0, 0.93, -0.28), // selle
    ].map(g => g.toNonIndexed()));
    this.mFrame = mk(frameGeo, std(0xffffff, 0.35, 0.4), N);
    this.mWheel = mk(new THREE.TorusGeometry(0.33, 0.022, 6, 22).rotateY(Math.PI / 2), std(0x151515, 0.7), 2 * N);
    this.mRim = mk(new THREE.CylinderGeometry(0.3, 0.3, 0.012, 16).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.3, metalness: 0.6, transparent: true, opacity: 0.35 }), 2 * N);
    this.mTorso = mk(new THREE.CapsuleGeometry(0.15, 0.32, 4, 10).scale(1.15, 1, 0.72).translate(0, 0.31, 0), std(0xffffff, 0.55), N);
    this.mShorts = mk(new THREE.CapsuleGeometry(0.14, 0.12, 4, 10).rotateZ(Math.PI / 2).scale(1, 1, 1.3), std(0x111111, 0.6), N);
    this.mHead = mk(new THREE.SphereGeometry(0.105, 10, 8), std(0xd9a07a, 0.7), N);
    this.mHelmet = mk(new THREE.SphereGeometry(0.135, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(1, 0.85, 1.35), std(0xffffff, 0.3, 0.1), N);
    this.mArm = mk(new THREE.CylinderGeometry(0.04, 0.035, 1, 6).translate(0, 0.5, 0), std(0xffffff, 0.6), 2 * N);
    this.mThigh = mk(new THREE.CylinderGeometry(0.065, 0.05, 1, 6).translate(0, 0.5, 0), std(0x111111, 0.6), 2 * N);
    this.mShin = mk(new THREE.CylinderGeometry(0.045, 0.035, 1, 6).translate(0, 0.5, 0), std(0xd9a07a, 0.7), 2 * N);
    this.mNum = null;
    this.phase = this.riders.map((r, i) => (i * 2.399) % 6.283);
    this.skin = ['#e8b48f', '#d9a07a', '#c68a62', '#8d5a3b', '#f0c5a3', '#a8714d'].map(c => new THREE.Color(c));
    this.jerseys = {};
    this.applyColors({});
    // ---------- Véhicules de course ----------
    const car = (c1, c2) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.7, 4.3), std(c1, 0.3, 0.5)); body.position.y = 0.6; g.add(body);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.55, 2.2), new THREE.MeshStandardMaterial({ color: 0x223040, roughness: 0.1, metalness: 0.8 })); cab.position.set(0, 1.2, -0.2); g.add(cab);
      const rack = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.05, 2), std(0x222222)); rack.position.set(0, 1.5, -0.2); g.add(rack);
      for (let k = -1; k <= 1; k++) { const bk = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.02, 4, 14).rotateY(Math.PI / 2), std(c2)); bk.position.set(k * 0.45, 1.85, 0.3); g.add(bk); const bk2 = bk.clone(); bk2.position.z = -0.7; g.add(bk2); }
      for (const [x, z] of [[-0.85, 1.4], [0.85, 1.4], [-0.85, -1.4], [0.85, -1.4]]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.25, 12).rotateZ(Math.PI / 2), std(0x111111, 0.9)); w.position.set(x, 0.33, z); g.add(w); }
      g.traverse(m => { if (m.isMesh) m.castShadow = true; });
      scene.add(g); return g;
    };
    const moto = (c) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 1.7), std(c, 0.35, 0.4)); body.position.y = 0.7; g.add(body);
      for (const z of [-0.7, 0.75]) { const w = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.1, 6, 14).rotateY(Math.PI / 2), std(0x111111, 0.9)); w.position.set(0, 0.36, z); g.add(w); }
      const rider = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.7, 0.35), std(0x263238)); rider.position.set(0, 1.35, -0.1); g.add(rider);
      const cam = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.5), std(0x111111)); cam.position.set(0, 1.75, -0.6); g.add(cam);
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), std(0xffffff, 0.3)); h.position.set(0, 1.85, -0.1); g.add(h);
      g.traverse(m => { if (m.isMesh) m.castShadow = true; });
      scene.add(g); return g;
    };
    this.vehicles = {
      motoFront: moto(0x1565c0), motoBack: moto(0xc62828), motoMid: moto(0xfbc02d),
      cars: [car(0xf5f5f5, 0xe53935), car(0x1565c0, 0xffffff), car(0xffcc00, 0x111111), car(0x263238, 0xcddc39)],
      director: car(0xc62828, 0xffffff),
    };
    // ---------- Caméra ----------
    this.camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.3, 9000);
    this.cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 35, mode: 'moto', modeT: 0, init: false, side: 1 };
    this.t = 0;
    this._v = new THREE.Vector3(); this._q = new THREE.Quaternion(); this._m = new THREE.Matrix4(); this._s = new THREE.Vector3(1, 1, 1);
  }

  resize(w, h) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }

  // maillots distinctifs : { yellow, green, polka, white } (identifiants de coureurs)
  applyColors(jerseys) {
    this.jerseys = jerseys || {};
    const special = {};
    if (jerseys.white) special[jerseys.white] = ['#f5f5f5', '#f5f5f5'];
    if (jerseys.polka) special[jerseys.polka] = ['#ffffff', '#d50000'];
    if (jerseys.green) special[jerseys.green] = ['#2e9d3a', '#2e9d3a'];
    if (jerseys.yellow) special[jerseys.yellow] = ['#ffd400', '#ffd400'];
    const c = new THREE.Color();
    this.riders.forEach((r, i) => {
      const sp = special[r.id];
      c.set(sp ? sp[0] : r.colors[0]); this.mTorso.setColorAt(i, c); this.mArm.setColorAt(2 * i, c); this.mArm.setColorAt(2 * i + 1, c);
      c.set(sp ? sp[1] : r.colors[1]); this.mHelmet.setColorAt(i, c);
      c.set(r.colors[1] === '#ffffff' || r.colors[1] === '#f5f5f5' ? r.colors[0] : r.colors[1]); this.mFrame.setColorAt(i, c);
      const sk = this.skin[(r.num * 7) % this.skin.length];
      this.mHead.setColorAt(i, sk); this.mShin.setColorAt(2 * i, sk); this.mShin.setColorAt(2 * i + 1, sk);
    });
    for (const m of [this.mTorso, this.mArm, this.mHelmet, this.mFrame, this.mHead, this.mShin]) m.instanceColor.needsUpdate = true;
  }

  // position sur la route : abscisse s, décalage latéral lat
  poseAt(s, lat = 0, out = {}) {
    const p = sampleCourse(this.C, s);
    const ext = Math.max(0, s - this.C.len); // après la ligne : on prolonge tout droit
    out.x = p.x + p.tx * ext + p.nx * lat; out.z = p.z + p.tz * ext + p.nz * lat; out.y = p.y + 0.02;
    out.yaw = Math.atan2(p.tx, p.tz); out.g = p.g; out.tx = p.tx; out.tz = p.tz; out.nx = p.nx; out.nz = p.nz;
    return out;
  }

  // segment instancié entre deux points
  seg(mesh, i, a, b, scaleW = 1) {
    const d = this._v.subVectors(b, a); const len = d.length();
    this._q.setFromUnitVectors(UP, d.multiplyScalar(1 / Math.max(1e-5, len)));
    this._s.set(scaleW, len, scaleW);
    this._m.compose(a, this._q, this._s);
    mesh.setMatrixAt(i, this._m);
  }

  render(dt, sim, focus, st = {}) {
    this.t += dt;
    const extra = Math.max(0, Math.min(CDT, (st.target ?? sim.wall) - sim.wall + CDT));
    const pose = {};
    const grp = new THREE.Group(); // repère du coureur (réutilisé)
    const M = this._M || (this._M = new THREE.Matrix4()), L = this._L || (this._L = new THREE.Matrix4()), T4 = this._T4 || (this._T4 = new THREE.Matrix4()), L4 = this._L4 || (this._L4 = new THREE.Matrix4());
    const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
    const Hh = v3(0, 0, 0), Kn = v3(0, 0, 0), Ft = v3(0, 0, 0), Sh = v3(0, 0, 0), Hd = v3(0, 0, 0), tmpA = v3(0, 0, 0), tmpB = v3(0, 0, 0);
    const qBody = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ');
    const scl = new THREE.Vector3(1, 1, 1);
    const hide = new THREE.Matrix4().makeScale(0, 0, 0);
    const R = sim.R;
    const camPos = this.camera.position;
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      const fin = r.fin && r.s > this.C.len + 140;
      if (fin) {
        for (const m of [this.mFrame, this.mTorso, this.mShorts, this.mHead, this.mHelmet]) m.setMatrixAt(i, hide);
        for (const m of [this.mWheel, this.mRim, this.mArm, this.mThigh, this.mShin]) { m.setMatrixAt(2 * i, hide); m.setMatrixAt(2 * i + 1, hide); }
        continue;
      }
      const sv = r.s + (r.fin ? Math.max(0, r.v) * extra * 0.5 : r.v * extra);
      this.poseAt(sv, r.lat, pose);
      const pitch = -Math.atan(pose.g / 100);
      const lean = clamp(-(sim.C.pts[Math.min(sim.C.N - 1, Math.floor(clamp(sv, 0, this.C.len) / STEP))].k) * r.v * r.v / 9.81, -0.5, 0.5);
      // rider loin de la caméra : pédalage simplifié
      const dist2 = (pose.x - camPos.x) ** 2 + (pose.z - camPos.z) ** 2;
      const stand = r.stand;
      const rock = stand ? Math.sin(this.phase[i]) * 0.12 : 0;
      e.set(pitch, pose.yaw, lean + rock);
      qBody.setFromEuler(e);
      M.compose(tmpA.set(pose.x, pose.y, pose.z), qBody, scl);
      // pédalage : cadence ~ vitesse
      const cad = r.v < 0.5 ? 0 : clamp(r.v / 0.62, 6, (r.mode === 'sprint' ? 12.5 : 10.5));
      if (r.pw > 30 || r.v > 15) this.phase[i] += cad * dt * (r.pw > 30 ? 1 : 0);
      const ph = this.phase[i];
      const wheelRot = (r.s / 0.33) % 6.283;
      this.mFrame.setMatrixAt(i, M);
      for (let w = 0; w < 2; w++) {
        L.makeRotationX(wheelRot); L.setPosition(0, 0.34, w ? 0.5 : -0.5);
        const W = T4.multiplyMatrices(M, L);
        this.mWheel.setMatrixAt(2 * i + w, W); this.mRim.setMatrixAt(2 * i + w, W);
      }
      // squelette simplifié en repère local
      const hipY = stand ? 1.02 : 0.95, hipZ = stand ? -0.08 : -0.22;
      const shZ = stand ? 0.32 : 0.36, shY = stand ? 1.33 : (r.mode === 'sprint' ? 1.2 : 1.25);
      Hh.set(0, hipY, hipZ); Sh.set(0, shY, shZ);
      // torse
      const tor = L4;
      const dirT = tmpB.subVectors(Sh, Hh); const lenT = dirT.length();
      tor.compose(Hh, new THREE.Quaternion().setFromUnitVectors(UP, dirT.clone().normalize()), new THREE.Vector3(1, lenT / 0.58, 1));
      this.mTorso.setMatrixAt(i, T4.multiplyMatrices(M, tor));
      const sh = L4.compose(v3(0, hipY - 0.02, hipZ + 0.02), new THREE.Quaternion(), scl);
      this.mShorts.setMatrixAt(i, T4.multiplyMatrices(M, sh));
      Hd.set(0, shY + 0.13, shZ + 0.12);
      const hm = L4.compose(Hd, new THREE.Quaternion(), scl);
      this.mHead.setMatrixAt(i, T4.multiplyMatrices(M, hm));
      const hl = L4.compose(v3(0, shY + 0.17, shZ + 0.1), new THREE.Quaternion().setFromAxisAngle(v3(1, 0, 0), 0.25), scl);
      this.mHelmet.setMatrixAt(i, T4.multiplyMatrices(M, hl));
      // bras et jambes : en monde, via des points locaux transformés
      const far = dist2 > 400 * 400;
      for (let sd = 0; sd < 2; sd++) {
        const x = sd ? 0.13 : -0.13;
        // bras : épaule → cintre
        const a = v3(x * 1.2, shY - 0.03, shZ).applyMatrix4(M), b = v3(x * 1.5, 0.88, 0.5).applyMatrix4(M);
        this.seg(this.mArm, 2 * i + sd, a, b, 1);
        // jambes : hanche → genou → pédale (cinématique inverse à deux segments)
        const ang = ph + (sd ? Math.PI : 0);
        Ft.set(x * 0.8, 0.34 + Math.sin(ang) * 0.17, Math.cos(ang) * 0.17);
        const hip = v3(x * 0.75, hipY - 0.04, hipZ);
        const dy = Ft.y - hip.y, dz = Ft.z - hip.z; const d = Math.min(L1 + L2 - 0.01, Math.hypot(dy, dz));
        const base = Math.atan2(dz, dy);
        const k = far ? 0.5 : Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
        Kn.set(hip.x, hip.y + Math.cos(base + k) * L1, hip.z + Math.sin(base + k) * L1);
        const hw = hip.clone().applyMatrix4(M), kw = Kn.clone().applyMatrix4(M), fw = Ft.clone().applyMatrix4(M);
        this.seg(this.mThigh, 2 * i + sd, hw, kw, 1);
        this.seg(this.mShin, 2 * i + sd, kw, fw, 1);
      }
    }
    for (const m of [this.mFrame, this.mWheel, this.mRim, this.mTorso, this.mShorts, this.mHead, this.mHelmet, this.mArm, this.mThigh, this.mShin]) m.instanceMatrix.needsUpdate = true;
    // ---------- Véhicules : autour de la tête de course et du groupe suivi ----------
    const groups = sim.groups || [];
    const head = groups[0] && groups[0].m[0];
    const fg = focus && focus.g ? focus.g : groups[0];
    // les véhicules quittent la route avant la ligne (déviation des suiveurs)
    const place = (obj, s, lat, stop = 260) => { obj.visible = s < this.C.len - stop && s > 0; if (!obj.visible) return; this.poseAt(s, lat, pose); obj.position.set(pose.x, pose.y, pose.z); obj.rotation.set(-Math.atan(pose.g / 100), pose.yaw, 0, 'YXZ'); };
    if (head) place(this.vehicles.motoFront, head.s + 28 + Math.sin(this.t * 0.2) * 4, -1.2, 120);
    if (fg) { const last = fg.m[fg.m.length - 1]; place(this.vehicles.motoBack, last.s - 9, 2.2, 150); place(this.vehicles.motoMid, fg.m[0].s + 12, 2.4, 200); }
    const mainG = sim.main;
    if (mainG) {
      const last = mainG.m[mainG.m.length - 1];
      this.vehicles.cars.forEach((c, k) => place(c, last.s - 30 - k * 14, 0.6 + (k % 2) * 0.4));
      // voiture du directeur de course derrière l'échappée, si l'écart le permet (> 30 s)
      const g0 = groups[0], g1 = groups[1];
      const gap01 = g0 && g1 ? (g0.m[g0.m.length - 1].s - g1.m[0].s) / Math.max(5, g1.v || 10) : 0;
      if (g0 && g0 !== mainG && gap01 > 30) place(this.vehicles.director, g0.m[g0.m.length - 1].s - 22, 0.9);
      else this.vehicles.director.visible = false;
    }
    // ---------- Réalisation ----------
    this.direct(dt, sim, focus, st);
    this.renderer.render(this.scene, this.camera);
  }

  direct(dt, sim, focus, st) {
    const cam = this.cam;
    const fg = focus && focus.g;
    const lead = fg ? fg.m[0] : focus && focus.r;
    if (!lead) { this.aerial(dt); return; }
    const extra = Math.max(0, Math.min(CDT, (st.target ?? sim.wall) - sim.wall + CDT));
    const sL = lead.s + lead.v * extra;
    const n = fg ? fg.m.length : 1;
    const tail = fg ? fg.m[fg.m.length - 1].s : sL;
    const toGo = this.C.len - sL;
    cam.modeT -= dt;
    let mode = st.camMode || cam.mode;
    if (!st.camMode && (cam.modeT <= 0 || focus.changed)) {
      const r = Math.random();
      const grade = sampleCourse(this.C, sL + 100).g;
      if (toGo < 450 && toGo > -60) mode = r < 0.75 ? 'finish' : 'moto';
      else if (toGo < 1500) mode = r < 0.5 ? 'moto' : r < 0.75 ? 'heli' : 'side';
      else mode = r < 0.34 ? 'moto' : r < 0.58 ? 'heli' : r < 0.72 ? 'side' : r < 0.84 ? (grade > 4 ? 'moto' : 'rear') : 'aerialFollow';
      cam.mode = mode; cam.modeT = mode === 'heli' || mode === 'aerialFollow' ? 13 : mode === 'finish' ? 30 : 9;
      cam.side = Math.random() < 0.5 ? 1 : -1;
      cam.init = false;
      if (focus) focus.changed = false;
    }
    const pose = this.poseAt(sL, 0);
    const pos = new THREE.Vector3(), look = new THREE.Vector3();
    let fov = 35;
    const mid = (sL + tail) / 2;
    if (mode === 'moto') {
      // moto devant, objectif tourné vers les coureurs
      const ahead = clamp(9 + n * 0.08, 9, 16);
      const p = this.poseAt(sL + ahead, cam.side * 1.6);
      pos.set(p.x, p.y + 1.9, p.z);
      const q = this.poseAt(sL - Math.min(12, (sL - tail) * 0.3), 0);
      look.set(q.x, q.y + 1.0, q.z);
      fov = n > 20 ? 38 : 28;
    } else if (mode === 'side') {
      // moto à hauteur des coureurs, sur la route
      const p = this.poseAt(sL - 1.5, cam.side * 3.1);
      pos.set(p.x, p.y + 1.5, p.z);
      const q = this.poseAt(sL - 1, lead.lat || 0);
      look.set(q.x, q.y + 0.9, q.z);
      fov = n > 6 ? 58 : 48;
    } else if (mode === 'rear') {
      const p = this.poseAt(tail - 14, 0.8 * cam.side);
      pos.set(p.x, p.y + 2.6, p.z);
      look.set(pose.x, pose.y + 1, pose.z);
      fov = n > 20 ? 30 : 22;
    } else if (mode === 'heli') {
      // hélicoptère : vue haute en longue focale, décalée sur le côté
      const p = this.poseAt(mid + 60, cam.side * 160);
      pos.set(p.x, Math.max(p.y, pose.y) + 120, p.z);
      const q = this.poseAt(mid, 0);
      look.set(q.x, q.y, q.z);
      fov = clamp(6 + (sL - tail) * 0.06 + n * 0.05, 6, 22);
    } else if (mode === 'aerialFollow') {
      const a = this.t * 0.05;
      const q = this.poseAt(mid, 0);
      pos.set(q.x + Math.cos(a) * 260, q.y + 190, q.z + Math.sin(a) * 260);
      look.set(q.x, q.y, q.z);
      fov = 18;
    } else if (mode === 'finish') {
      // caméra fixe derrière la ligne, dans l'axe de la route
      const p = this.poseAt(this.C.len + 45, 0);
      pos.set(p.x, p.y + 4.5, p.z);
      look.set(pose.x, pose.y + 1, pose.z);
      const d = Math.hypot(pos.x - pose.x, pos.z - pose.z);
      fov = clamp(1100 / Math.max(20, d), 4, 40);
    } else {
      this.aerial(dt); return;
    }
    // la moto qui filme ne doit pas apparaître dans sa propre image
    this.vehicles.motoMid.visible = this.vehicles.motoMid.visible && mode !== 'moto' && mode !== 'side';
    this.vehicles.motoBack.visible = this.vehicles.motoBack.visible && mode !== 'rear';
    const snap = !cam.init;
    cam.init = true;
    const k = mode === 'finish' ? 1 : mode === 'heli' || mode === 'aerialFollow' ? 2.5 : 5;
    if (snap) { cam.pos.copy(pos); cam.look.copy(look); cam.fov = fov; }
    else { cam.pos.lerp(pos, Math.min(1, dt * k)); cam.look.lerp(look, Math.min(1, dt * 6)); }
    // légère vibration de la moto
    if (mode === 'moto' || mode === 'side') cam.pos.y += Math.sin(this.t * 13) * 0.015 + Math.sin(this.t * 2.1) * 0.03;
    cam.fov += (fov - cam.fov) * Math.min(1, dt * 2);
    this.camera.position.copy(cam.pos); this.camera.lookAt(cam.look);
    if (Math.abs(this.camera.fov - cam.fov) > 0.05) { this.camera.fov = cam.fov; this.camera.updateProjectionMatrix(); }
    this.sun.position.set(cam.look.x + 90, cam.look.y + 160, cam.look.z + 60); this.sun.target.position.copy(cam.look);
  }

  aerial(dt) {
    const p = this.poseAt(this.C.len - 200, 0);
    const a = this.t * 0.04;
    this.camera.position.set(p.x + Math.cos(a) * 420, p.y + 240, p.z + Math.sin(a) * 420);
    this.camera.lookAt(p.x, p.y, p.z);
    if (this.camera.fov !== 40) { this.camera.fov = 40; this.camera.updateProjectionMatrix(); }
    this.sun.position.set(p.x + 90, p.y + 160, p.z + 60); this.sun.target.position.set(p.x, p.y, p.z);
    this.cam.init = false;
  }

  dispose() { disposeScene(this.scene); }
}
