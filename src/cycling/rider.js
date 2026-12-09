// Vélo de route et coureur, instanciés pour tout le peloton.
// Cotes d'un vrai vélo de course (taille M) : roues de 700 × 25 mm, empattement 99 cm,
// boîtier de pédalier à 27 cm du sol, manivelles de 172,5 mm, cintre route avec cocottes.
// Le coureur est animé par cinématique inverse : pieds sur les pédales qui tournent,
// mains sur les cocottes (en bas du cintre pour sprinter), danseuse en côte.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp } from '../core/rng.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
// points clés du cadre (repère du vélo : avant = +z, haut = +y, sol à y = 0)
const WR = 0.336;                    // rayon de roue avec le pneu
const RA = V(0, WR, -0.405);         // axe arrière
const FA = V(0, WR, 0.585);          // axe avant
const BB = V(0, 0.27, 0);            // boîtier de pédalier
const ST = V(0, 0.775, -0.16);       // haut du tube de selle
const HT = V(0, 0.775, 0.435);       // haut du tube de direction
const HB = V(0, 0.64, 0.475);        // bas du tube de direction
const SADDLE = V(0, 0.925, -0.235);
const BAR = V(0, 0.805, 0.535);      // centre du cintre
const CRANK = 0.1725;
export const HOODS = V(0.2, 0.83, 0.6), DROPS = V(0.2, 0.705, 0.575), TOPS = V(0.13, 0.81, 0.535);

// --- outils géométriques ---
function colorize(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[3 * i] = c.r; a[3 * i + 1] = c.g; a[3 * i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const prep = (g, hex) => { g = g.index ? g.toNonIndexed() : g; if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return hex == null ? g : colorize(g, hex); };
// tube de a vers b, section elliptique (rx latéral, rz dans le plan du cadre)
function tube(a, b, rx, rz = rx, seg = 8, hex) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const g = new THREE.CylinderGeometry(1, 1, 1, seg, 1, false).scale(rx, len, rz).translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  g.translate(a.x, a.y, a.z);
  return prep(g, hex);
}
function curveTube(pts, r, hex) {
  return prep(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, r, 6, false), hex);
}
const merge = (list) => mergeGeometries(list.map(g => prep(g)));

// --- cadre (couleur de l'équipe) ---
function frameGeometry() {
  const L = [];
  L.push(tube(ST, HT, 0.016, 0.022, 10));                         // tube horizontal
  L.push(tube(BB, HB, 0.021, 0.032, 10));                          // tube diagonal
  L.push(tube(BB, ST, 0.017, 0.026, 10));                          // tube de selle
  L.push(tube(HB, HT.clone().add(V(0, 0.02, -0.006)), 0.021, 0.027, 10)); // douille de direction
  for (const s of [-1, 1]) {
    L.push(tube(V(s * 0.035, 0.27, -0.03), V(s * 0.062, WR, -0.4), 0.011, 0.015, 6)); // bases
    L.push(tube(V(s * 0.026, 0.735, -0.15), V(s * 0.062, WR, -0.4), 0.009, 0.012, 6)); // haubans
    L.push(tube(HB.clone().add(V(s * 0.03, 0, 0)), V(s * 0.052, WR, 0.585), 0.011, 0.02, 6)); // fourreaux de fourche
  }
  L.push(new THREE.BoxGeometry(0.1, 0.03, 0.05).translate(0, 0.632, 0.475)); // tête de fourche
  L.push(new THREE.CylinderGeometry(0.03, 0.03, 0.075, 12).rotateZ(Math.PI / 2).translate(0, 0.27, 0)); // boîtier
  return merge(L);
}
// --- périphériques : selle, tige, cintre, transmission, bidon (couleurs par sommet) ---
function partsGeometry() {
  const BLK = 0x16181b, ALU = 0x9ea4aa, DARK = 0x2a2d31, WHITE = 0xf2f2f2;
  const L = [];
  L.push(tube(ST, SADDLE.clone().add(V(0, -0.02, 0.02)), 0.0135, 0.0135, 8, BLK)); // tige de selle
  L.push(prep(new THREE.CapsuleGeometry(0.032, 0.2, 3, 8).rotateX(Math.PI / 2).scale(1.15, 0.45, 1).translate(0, 0.928, -0.24), BLK)); // selle
  L.push(prep(new THREE.BoxGeometry(0.13, 0.012, 0.07).translate(0, 0.925, -0.33), BLK)); // arrière de selle
  L.push(tube(HT.clone().add(V(0, 0.015, 0)), BAR, 0.016, 0.018, 8, BLK));        // potence
  L.push(prep(new THREE.CylinderGeometry(0.013, 0.013, 0.4, 8).rotateZ(Math.PI / 2).translate(BAR.x, BAR.y, BAR.z), BLK)); // cintre (partie haute)
  for (const s of [-1, 1]) {
    // crochet du cintre : vers l'avant puis vers le bas et l'arrière
    L.push(curveTube([V(s * 0.2, BAR.y, BAR.z), V(s * 0.2, BAR.y + 0.004, BAR.z + 0.07), V(s * 0.205, BAR.y - 0.05, BAR.z + 0.1), V(s * 0.21, BAR.y - 0.11, BAR.z + 0.06), V(s * 0.21, BAR.y - 0.12, BAR.z - 0.03)], 0.012, BLK));
    L.push(prep(new THREE.CapsuleGeometry(0.017, 0.06, 3, 6).rotateX(Math.PI / 2 - 0.5).translate(s * 0.2, 0.825, 0.605), DARK)); // cocottes
    L.push(prep(new THREE.BoxGeometry(0.012, 0.09, 0.022).rotateX(-0.35).translate(s * 0.2, 0.77, 0.635), ALU)); // leviers
  }
  // transmission (côté droit)
  L.push(prep(new THREE.CylinderGeometry(0.104, 0.104, 0.006, 32).rotateZ(Math.PI / 2).translate(0.052, 0.27, 0), DARK)); // plateau
  L.push(prep(new THREE.CylinderGeometry(0.085, 0.085, 0.008, 24).rotateZ(Math.PI / 2).translate(0.046, 0.27, 0), ALU));
  L.push(prep(new THREE.CylinderGeometry(0.052, 0.03, 0.03, 16).rotateZ(Math.PI / 2).translate(0.05, WR, -0.405), ALU)); // cassette
  L.push(tube(V(0.052, 0.27 + 0.104, 0), V(0.052, WR + 0.04, -0.405), 0.0035, 0.0035, 4, 0x55595e)); // chaîne haut
  L.push(tube(V(0.052, 0.27 - 0.104, 0), V(0.052, WR - 0.07, -0.42), 0.0035, 0.0035, 4, 0x55595e)); // chaîne bas
  L.push(prep(new THREE.BoxGeometry(0.018, 0.08, 0.035).translate(0.065, WR - 0.06, -0.41), DARK)); // dérailleur
  L.push(prep(new THREE.BoxGeometry(0.05, 0.02, 0.03).translate(0, 0.655, 0.505), DARK)); // étrier avant
  L.push(prep(new THREE.BoxGeometry(0.05, 0.02, 0.03).translate(0, 0.705, -0.2), DARK));  // étrier arrière
  // bidon sur le tube diagonal
  const mid = BB.clone().lerp(HB, 0.45), dir = new THREE.Vector3().subVectors(HB, BB).normalize();
  const off = new THREE.Vector3(0, dir.z, -dir.y).multiplyScalar(0.055);
  L.push(tube(mid.clone().add(off).addScaledVector(dir, -0.1), mid.clone().add(off).addScaledVector(dir, 0.1), 0.034, 0.034, 10, WHITE));
  L.push(tube(mid.clone().add(off).addScaledVector(dir, 0.1), mid.clone().add(off).addScaledVector(dir, 0.125), 0.012, 0.012, 6, BLK));
  return merge(L);
}
// --- roue : jante carbone haute, rayons, moyeu (le pneu est à part) ---
function wheelGeometry() {
  const CARB = 0x111214, HUB = 0x8d9399, SPK = 0x2b2e33, BAND = 0xd8d8d8;
  const L = [];
  const lathe = (pts, hex) => prep(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 36).rotateZ(Math.PI / 2), hex);
  L.push(lathe([[0.268, 0], [0.276, 0.008], [0.3, 0.0115], [0.3225, 0.0105], [0.3225, -0.0105], [0.3, -0.0115], [0.276, -0.008], [0.268, 0]], CARB)); // jante de 50 mm
  L.push(lathe([[0.304, 0.0118], [0.312, 0.0116], [0.312, -0.0116], [0.304, -0.0118]], BAND)); // filet de marque
  L.push(prep(new THREE.CylinderGeometry(0.022, 0.022, 0.1, 10).rotateZ(Math.PI / 2), HUB));
  for (let k = 0; k < 20; k++) {
    const a = (k / 20) * Math.PI * 2, side = k % 2 ? 1 : -1;
    const p0 = V(side * 0.035, Math.cos(a) * 0.026, Math.sin(a) * 0.026), p1 = V(0, Math.cos(a + 0.12 * side) * 0.27, Math.sin(a + 0.12 * side) * 0.27);
    L.push(tube(p0, p1, 0.0016, 0.004, 3, SPK));
  }
  return merge(L);
}
const tireGeometry = () => prep(new THREE.TorusGeometry(WR - 0.0125, 0.0125, 8, 40).rotateY(Math.PI / 2));

// --- coureur ---
const shoeGeometry = () => merge([
  prep(new THREE.CapsuleGeometry(0.042, 0.17, 3, 8).rotateX(Math.PI / 2).scale(1, 0.75, 1).translate(0, 0.022, 0.035), 0xf5f5f5),
  prep(new THREE.BoxGeometry(0.075, 0.012, 0.22).translate(0, -0.006, 0.035), 0x1b1b1b),
  prep(new THREE.BoxGeometry(0.06, 0.02, 0.09).translate(0, -0.012, 0.02), 0x2a2a2a), // pédale
]);
const crankGeometry = () => merge([
  prep(new THREE.BoxGeometry(0.014, CRANK, 0.026).translate(0, CRANK / 2, 0), 0x1d1f22),
  prep(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 8).rotateZ(Math.PI / 2).translate(0, 0, 0), 0x6d7378),
]);
const limb = (r0, r1) => new THREE.CylinderGeometry(r1, r0, 1, 8, 1).translate(0, 0.5, 0);
const helmetGeometry = () => {
  // coque aérodynamique allongée vers l'arrière, avec ses aérations
  const shell = new THREE.SphereGeometry(0.135, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(0.92, 0.95, 1.18).translate(0, -0.01, -0.012);
  const ridges = [-0.045, 0, 0.045].map(x => new THREE.BoxGeometry(0.014, 0.01, 0.17).translate(x, 0.106 - Math.abs(x) * 0.35, -0.02));
  return merge([shell, ...ridges]);
};

export class Peloton3D {
  constructor(scene, riders, quality) {
    this.riders = riders;
    const N = (this.N = riders.length);
    const mk = (geo, mat, n, shadow = true) => { const im = new THREE.InstancedMesh(geo, mat, n); im.castShadow = shadow; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(im); return im; };
    const std = (c, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
    const vc = (r = 0.5, m = 0) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: r, metalness: m });
    const hi = quality !== 'low';
    this.mFrame = mk(frameGeometry(), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.28, metalness: 0.15, clearcoat: hi ? 1 : 0, clearcoatRoughness: 0.12 }), N);
    this.mParts = mk(partsGeometry(), vc(0.45, 0.25), N);
    this.mWheel = mk(wheelGeometry(), vc(0.32, 0.3), 2 * N);
    this.mTire = mk(tireGeometry(), std(0x1e1f21, 0.85), 2 * N);
    this.mCrank = mk(crankGeometry(), vc(0.4, 0.4), 2 * N, false);
    this.mShoe = mk(shoeGeometry(), vc(0.45), 2 * N);
    this.mTorso = mk(new THREE.CapsuleGeometry(0.148, 0.3, 4, 12).scale(1.18, 1, 0.74).translate(0, 0.3, 0), std(0xffffff, 0.55), N);
    this.mShorts = mk(new THREE.CapsuleGeometry(0.1, 0.11, 4, 10).rotateZ(Math.PI / 2).scale(1, 0.95, 1.3), std(0x121212, 0.55), N);
    this.mNeck = mk(limb(0.05, 0.045), std(0xd9a07a, 0.7), N);
    this.mHead = mk(new THREE.SphereGeometry(0.1, 12, 10).scale(0.92, 1.05, 1.05), std(0xd9a07a, 0.7), N);
    this.mHelmet = mk(helmetGeometry(), std(0xffffff, 0.3, 0.1), N);
    this.mGlasses = mk(new THREE.SphereGeometry(0.106, 12, 4, Math.PI / 2 - 0.95, 1.9, Math.PI * 0.42, Math.PI * 0.15), new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.05, metalness: 0.9 }), N, false);
    this.mUpper = mk(limb(0.048, 0.04), std(0xffffff, 0.55), 2 * N);      // bras (manches du maillot)
    this.mFore = mk(limb(0.036, 0.03), std(0xd9a07a, 0.7), 2 * N);        // avant-bras
    this.mHand = mk(new THREE.SphereGeometry(0.035, 8, 6).scale(1, 0.8, 1.4), std(0x1a1a1a, 0.7), 2 * N, false); // gants
    this.mThigh = mk(limb(0.075, 0.052), std(0x121212, 0.55), 2 * N);     // cuissard
    this.mShin = mk(limb(0.05, 0.034), std(0xd9a07a, 0.7), 2 * N);
    this.all = [this.mFrame, this.mParts, this.mWheel, this.mTire, this.mCrank, this.mShoe, this.mTorso, this.mShorts, this.mNeck, this.mHead, this.mHelmet, this.mGlasses, this.mUpper, this.mFore, this.mHand, this.mThigh, this.mShin];
    this.skin = ['#e8b48f', '#d9a07a', '#c68a62', '#8d5a3b', '#f0c5a3', '#a8714d'].map(c => new THREE.Color(c));
    // temporaires réutilisés (aucune allocation par image)
    this.M = new THREE.Matrix4(); this.L = new THREE.Matrix4(); this.T = new THREE.Matrix4();
    this.q = new THREE.Quaternion(); this.q2 = new THREE.Quaternion(); this.e = new THREE.Euler(0, 0, 0, 'YXZ'); this.s1 = V(1, 1, 1); this.sv = V(1, 1, 1);
    this.p = Array.from({ length: 16 }, () => V(0, 0, 0));
    this.hide = new THREE.Matrix4().makeScale(0, 0, 0);
    this.ikTmp = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
  }

  colors(special) {
    const c = new THREE.Color();
    this.riders.forEach((r, i) => {
      const sp = special[r.id];
      c.set(sp ? sp[0] : r.colors[0]); this.mTorso.setColorAt(i, c); this.mUpper.setColorAt(2 * i, c); this.mUpper.setColorAt(2 * i + 1, c);
      c.set(sp ? sp[1] : r.colors[1]); this.mHelmet.setColorAt(i, c);
      // cadre : couleur de l'équipe (les maillots blancs ont un vélo de la couleur principale)
      c.set(/^#f/i.test(r.colors[1]) ? r.colors[0] : r.colors[1]); this.mFrame.setColorAt(i, c);
      // cuissard : noir, ou bleu nuit pour certaines équipes
      c.set(r.team.charCodeAt(1) % 3 === 0 ? '#0d1a33' : '#121212'); this.mShorts.setColorAt(i, c); this.mThigh.setColorAt(2 * i, c); this.mThigh.setColorAt(2 * i + 1, c);
      const sk = this.skin[(r.num * 7) % this.skin.length];
      for (const m of [this.mHead, this.mNeck]) m.setColorAt(i, sk);
      for (const m of [this.mShin, this.mFore]) { m.setColorAt(2 * i, sk); m.setColorAt(2 * i + 1, sk); }
    });
    for (const m of [this.mTorso, this.mUpper, this.mHelmet, this.mFrame, this.mShorts, this.mThigh, this.mHead, this.mNeck, this.mShin, this.mFore]) m.instanceColor.needsUpdate = true;
  }

  // membre entre deux points (en coordonnées monde)
  seg(mesh, i, a, b) {
    const d = this.p[15].subVectors(b, a), len = d.length();
    this.q.setFromUnitVectors(UP, d.multiplyScalar(1 / Math.max(1e-5, len)));
    this.sv.set(1, len, 1);
    this.T.compose(a, this.q, this.sv);
    mesh.setMatrixAt(i, this.T);
  }
  // cinématique inverse à deux segments : articulation (genou, coude) côté « pole »
  ik(a, b, la, lb, pole, out) {
    const [dir, perp] = this.ikTmp;
    dir.subVectors(b, a);
    const d = clamp(dir.length(), Math.abs(la - lb) + 1e-3, la + lb - 1e-3);
    dir.normalize();
    const x = (la * la - lb * lb + d * d) / (2 * d), h = Math.sqrt(Math.max(0, la * la - x * x));
    perp.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    return out.copy(a).addScaledVector(dir, x).addScaledVector(perp, h);
  }
  local(v, x, y, z) { return v.set(x, y, z).applyMatrix4(this.M); }
  put(mesh, i, x, y, z, rx = 0) {
    this.q2.setFromAxisAngle(this.p[14].set(1, 0, 0), rx);
    this.L.compose(this.p[13].set(x, y, z), this.q2, this.s1);
    this.T.multiplyMatrices(this.M, this.L);
    mesh.setMatrixAt(i, this.T);
  }
  hideRider(i) {
    for (const m of this.all) { const n = m.count / this.N; for (let k = 0; k < n; k++) m.setMatrixAt(n * i + k, this.hide); }
  }

  // pose du coureur i : position, cap, pente, inclinaison, posture
  update(i, x, y, z, yaw, pitch, lean, st) {
    const { M, p } = this;
    const stand = st.stand, sprint = st.sprint;
    const sway = stand ? Math.sin(st.phase) * (sprint ? 0.09 : 0.05) : 0; // le vélo tangue en danseuse
    this.e.set(pitch, yaw, lean + sway);
    this.q.setFromEuler(this.e);
    M.compose(p[0].set(x, y, z), this.q, this.s1);
    this.mFrame.setMatrixAt(i, M); this.mParts.setMatrixAt(i, M);
    // roues
    for (let w = 0; w < 2; w++) {
      this.q2.setFromAxisAngle(p[14].set(1, 0, 0), st.wheel);
      this.L.compose(w ? FA : RA, this.q2, this.s1);
      this.T.multiplyMatrices(M, this.L);
      this.mWheel.setMatrixAt(2 * i + w, this.T); this.mTire.setMatrixAt(2 * i + w, this.T);
    }
    // posture : assis, danseuse (en côte ou en attaque), sprint (mains en bas du cintre)
    const bob = stand ? Math.sin(st.phase * 2) * 0.012 : 0;
    const hip = stand ? p[1].set(0, 1.03 + bob, -0.07) : p[1].set(0, 0.965, -0.215);
    const sh = sprint ? p[2].set(0, 1.12, 0.38) : stand ? p[2].set(0, 1.27, 0.31) : st.tops ? p[2].set(0, 1.3, 0.24) : p[2].set(0, 1.235, 0.32);
    // torse
    this.q2.setFromUnitVectors(UP, p[3].subVectors(sh, hip).normalize());
    this.L.compose(hip, this.q2, this.sv.set(1, hip.distanceTo(sh) / 0.6, 1));
    this.T.multiplyMatrices(M, this.L); this.mTorso.setMatrixAt(i, this.T);
    this.put(this.mShorts, i, hip.x, hip.y - 0.02, hip.z + 0.01);
    // cou, tête (regard vers la route), casque, lunettes
    const neckA = this.local(p[4], 0, sh.y + 0.03, sh.z + 0.04), headC = this.local(p[5], 0, sh.y + 0.13, sh.z + 0.12);
    this.seg(this.mNeck, i, neckA, headC);
    const headUp = sprint ? 0.55 : 0.35;
    this.put(this.mHead, i, 0, sh.y + 0.13, sh.z + 0.12, -headUp);
    this.put(this.mHelmet, i, 0, sh.y + 0.165, sh.z + 0.11, -headUp + 0.15);
    this.put(this.mGlasses, i, 0, sh.y + 0.13, sh.z + 0.122, -headUp);
    // bras : épaule → coude → mains sur les cocottes / en bas du cintre / sur le haut
    const grip = sprint ? DROPS : st.tops ? TOPS : HOODS;
    for (let sd = 0; sd < 2; sd++) {
      const s = sd ? 1 : -1;
      const S = this.local(p[6], s * 0.165, sh.y - 0.04, sh.z - 0.01);
      const Hn = this.local(p[7], s * grip.x, grip.y + 0.012, grip.z + (stand ? -0.01 : 0));
      const pole = p[8].set(s * 0.7, -0.6, -0.5).transformDirection(M);
      const E = this.ik(S, Hn, 0.29, 0.27, pole, p[9]);
      this.seg(this.mUpper, 2 * i + sd, S, E);
      this.seg(this.mFore, 2 * i + sd, E, Hn);
      this.put(this.mHand, 2 * i + sd, s * grip.x, grip.y + 0.01, grip.z);
    }
    // pédalage : manivelles, pieds, chevilles, genoux
    for (let sd = 0; sd < 2; sd++) {
      const s = sd ? 1 : -1;
      const a = st.phase + (sd ? Math.PI : 0);
      const py = BB.y + Math.sin(a) * CRANK, pz = BB.z + Math.cos(a) * CRANK;
      this.put(this.mCrank, 2 * i + sd, s * 0.083, BB.y, BB.z, Math.PI / 2 - a);
      // chaussure clipsée sur la pédale, légère flexion de la cheville selon la position de la manivelle
      const ank = -0.12 + 0.22 * Math.sin(a + 0.6);
      this.put(this.mShoe, 2 * i + sd, s * 0.105, py + 0.012, pz, ank);
      const A = this.local(p[10], s * 0.1 + s * sway * 0.2, py + 0.075 + Math.sin(ank) * 0.07, pz - 0.07 * Math.cos(ank));
      const Hp = this.local(p[11], s * 0.095, hip.y - 0.04, hip.z + 0.02);
      const pole = p[12].set(s * 0.12, 0.2, 1).transformDirection(M);
      const K = this.ik(Hp, A, 0.45, 0.43, pole, p[9]);
      this.seg(this.mThigh, 2 * i + sd, Hp, K);
      this.seg(this.mShin, 2 * i + sd, K, A);
    }
    return sway;
  }

  flush() { for (const m of this.all) m.instanceMatrix.needsUpdate = true; }
}
