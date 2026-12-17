// Chess piece models built from lathe profiles (sizes in metres, for 5 cm squares).
import * as THREE from './vendor/three.module.js';

function arc(cy, rx, ry, from = -90, to = 90, steps = 10) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = THREE.MathUtils.degToRad(from + (to - from) * i / steps);
    pts.push([Math.max(0, rx * Math.cos(a)), cy + ry * Math.sin(a)]);
  }
  return pts;
}
function lathe(pts) {
  const v = pts.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y));
  const g = new THREE.LatheGeometry(v, 32);
  g.computeVertexNormals();
  return g;
}
const BASE = [[0, 0], [0.0165, 0], [0.0165, 0.003], [0.0150, 0.0045], [0.0135, 0.0055], [0.0125, 0.0075], [0.0110, 0.0085]];

const geo = {};
function build() {
  geo.p = [lathe([...BASE, [0.0075, 0.012], [0.0055, 0.020], [0.0085, 0.022], [0.0085, 0.0235], [0.0045, 0.0245],
    ...arc(0.031, 0.0075, 0.0075, -60, 90)])];
  geo.r = [lathe([...BASE, [0.0100, 0.010], [0.0090, 0.030], [0.0120, 0.033], [0.0125, 0.040], [0.0090, 0.040], [0.0090, 0.037], [0, 0.037]])];
  const merlon = new THREE.BoxGeometry(0.0055, 0.005, 0.0045);
  geo.rM = merlon;
  geo.b = [lathe([...BASE, [0.0085, 0.011], [0.0055, 0.030], [0.0095, 0.032], [0.0095, 0.0335], [0.0050, 0.035],
    ...arc(0.0445, 0.0080, 0.0110, -70, 90), [0, 0.0555]]),
    new THREE.SphereGeometry(0.003, 12, 8).translate(0, 0.058, 0)];
  geo.q = [lathe([...BASE, [0.0095, 0.012], [0.0060, 0.038], [0.0100, 0.040], [0.0100, 0.0415], [0.0065, 0.043],
    [0.0120, 0.052], [0.0105, 0.053], ...arc(0.053, 0.0060, 0.0040, 0, 90)]),
    new THREE.SphereGeometry(0.0045, 14, 10).translate(0, 0.0605, 0)];
  geo.qC = new THREE.SphereGeometry(0.0022, 8, 6);
  geo.k = [lathe([...BASE, [0.0100, 0.012], [0.0065, 0.042], [0.0105, 0.044], [0.0105, 0.0455], [0.0070, 0.047],
    [0.0110, 0.056], [0.0110, 0.058], [0.0040, 0.059], [0, 0.0595]]),
    new THREE.BoxGeometry(0.0035, 0.014, 0.0035).translate(0, 0.0655, 0),
    new THREE.BoxGeometry(0.010, 0.0035, 0.0035).translate(0, 0.0665, 0)];
  // knight: lathe base + extruded horse head
  const s = new THREE.Shape();
  const P = [[-0.0085, 0], [0.0095, 0], [0.0080, 0.010], [0.0050, 0.017], [0.0130, 0.020], [0.0160, 0.026],
    [0.0140, 0.031], [0.0040, 0.034], [0.0010, 0.038], [-0.0020, 0.0345], [-0.0070, 0.031],
    [-0.0100, 0.022], [-0.0105, 0.010]];
  s.moveTo(P[0][0], P[0][1]);
  for (let i = 1; i < P.length; i++) s.lineTo(P[i][0], P[i][1]);
  s.closePath();
  const head = new THREE.ExtrudeGeometry(s, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.0016, bevelSegments: 3 });
  head.translate(0, 0, -0.004);
  head.rotateY(Math.PI / 2); // nose points to -z
  head.translate(0, 0.009, 0);
  head.computeVertexNormals();
  geo.n = [lathe([...BASE, [0.0100, 0.0095], [0, 0.0095]]), head];
}

const mats = {};
export function pieceMaterials() {
  if (!mats.w) {
    mats.w = new THREE.MeshStandardMaterial({ color: 0xf3e9d6, roughness: 0.45, metalness: 0.0 });
    mats.b = new THREE.MeshStandardMaterial({ color: 0x2a221e, roughness: 0.35, metalness: 0.05 });
  }
  return mats;
}

export const PIECE_HEIGHT = { p: 0.039, r: 0.045, n: 0.045, b: 0.061, q: 0.065, k: 0.073 };

// Make a piece. type: p r n b q k; color: 'w' | 'b'.
// Knights face toward -z (away from White) for white, +z for black.
export function makePiece(type, color) {
  if (!geo.p) build();
  const m = pieceMaterials()[color];
  const g = new THREE.Group();
  for (const pg of geo[type]) {
    const mesh = new THREE.Mesh(pg, m);
    g.add(mesh);
  }
  if (type === 'r') {
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      const mm = new THREE.Mesh(geo.rM, m);
      mm.position.set(Math.cos(a) * 0.0095, 0.0425, Math.sin(a) * 0.0095);
      mm.rotation.y = -a;
      g.add(mm);
    }
  }
  if (type === 'q') {
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const mm = new THREE.Mesh(geo.qC, m);
      mm.position.set(Math.cos(a) * 0.0115, 0.0535, Math.sin(a) * 0.0115);
      g.add(mm);
    }
  }
  if (type === 'n' && color === 'b') g.rotation.y = Math.PI;
  g.userData = { type, color };
  return g;
}
