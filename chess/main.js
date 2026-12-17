import * as THREE from './vendor/three.module.js';
import { Chess } from './vendor/chess.js';
import { makePiece, PIECE_HEIGHT } from './pieces.js';
import { Link } from './net.js';

// ---------- constants ----------
const S = 0.05;          // square size (m)
const RIM = 0.026;       // wooden edge width
const HALF = 4 * S;      // half of the playing area
const FILES = 'abcdefgh';
const PINCH_ON = 0.018, PINCH_OFF = 0.035;
const params = new URLSearchParams(location.search);
const PREVIEW = params.has('preview');

// ---------- game state ----------
const chess = new Chess();
let mode = null;          // 'host' | 'guest' | 'solo'
let myColor = 'w';
let lastMove = null;
let friendHere = false;
let confirmReset = 0;

const $ = (id) => document.getElementById(id);
const setStatus = (t) => { $('status').textContent = t; panelDirty = true; netStatus = t; };
let netStatus = '';

// ---------- networking ----------
const link = new Link({
  onStatus: setStatus,
  onCode: (c) => { $('code').textContent = c; },
  onOpen: () => {
    friendHere = true; panelDirty = true;
    if (mode === 'host') link.send({ t: 'sync', pgn: chess.pgn(), last: lastMove });
    $('startBtn').classList.remove('hidden');
    sfx('join');
  },
  onClose: () => { friendHere = false; panelDirty = true; setStatus('Your friend left. Waiting for them to come back…'); oppAvatar.visible = false; },
  onMessage: (m) => onNet(m),
});

function onNet(m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'sync') {
    try { chess.loadPgn(m.pgn || ''); } catch (e) { chess.reset(); }
    lastMove = m.last || null; refreshPieces(); panelDirty = true;
  } else if (m.t === 'move') {
    let mv = null;
    try { mv = chess.move({ from: m.from, to: m.to, promotion: m.promotion || 'q' }); } catch (e) {}
    if (!mv) { link.send({ t: 'needsync' }); return; }
    lastMove = { from: mv.from, to: mv.to };
    refreshPieces(mv); afterMove(mv);
  } else if (m.t === 'needsync') {
    link.send({ t: 'sync', pgn: chess.pgn(), last: lastMove });
  } else if (m.t === 'reset') {
    chess.reset(); lastMove = null; refreshPieces(); panelDirty = true; sfx('join');
  } else if (m.t === 'pose') {
    oppPose = m; oppPoseTime = performance.now();
  }
}

// ---------- lobby ----------
$('hostBtn').onclick = () => { mode = 'host'; myColor = 'w'; showCards('hostCard'); link.host(); };
$('joinShowBtn').onclick = () => { showCards('joinCard'); $('codeInput').focus(); };
$('joinBtn').onclick = () => {
  const c = $('codeInput').value.replace(/\D/g, '');
  if (c.length !== 4) { setStatus('The code has 4 numbers.'); return; }
  mode = 'guest'; myColor = 'b'; link.join(c);
};
$('soloBtn').onclick = () => { mode = 'solo'; myColor = 'w'; showCards(); setStatus('One headset: you move both colours.'); $('startBtn').classList.remove('hidden'); };
$('backBtn').onclick = () => location.reload();
$('startBtn').onclick = () => startXR();
function showCards(which) {
  $('menu').classList.add('hidden');
  for (const id of ['hostCard', 'joinCard']) $(id).classList.toggle('hidden', id !== which);
  $('backBtn').classList.remove('hidden');
}

// ---------- three.js setup ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: PREVIEW });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x000000, 0);
renderer.xr.enabled = true;
renderer.domElement.style.display = 'none';
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.01, 50);
scene.add(new THREE.HemisphereLight(0xfff6e8, 0x5a4a3a, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(0.4, 1.5, 0.6);
scene.add(sun);

// boardRoot: placed in the room facing the player. boardFrame: the canonical board (white at +z), flipped for black.
const boardRoot = new THREE.Group();
scene.add(boardRoot);
const boardFrame = new THREE.Group();
boardRoot.add(boardFrame);

function sqPos(sq, out = new THREE.Vector3()) {
  const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
  return out.set((f - 3.5) * S, 0, (3.5 - r) * S);
}
function posToSq(x, z) {
  const f = Math.floor(x / S + 4), r = Math.floor(4 - z / S);
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return FILES[f] + (r + 1);
}

// board top: one canvas texture with squares, rim and labels
function boardTexture() {
  const N = 1024, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d');
  const total = 8 * S + 2 * RIM, px = N / total, rim = RIM * px, sq = S * px;
  const wood = g.createLinearGradient(0, 0, N, N); wood.addColorStop(0, '#5a3a22'); wood.addColorStop(1, '#3f2716');
  g.fillStyle = wood; g.fillRect(0, 0, N, N);
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) {
    const dark = (f + r) % 2 === 0; // a1 is dark
    g.fillStyle = dark ? '#9a6a44' : '#ead6ad';
    g.fillRect(rim + f * sq, rim + (7 - r) * sq, sq, sq);
  }
  g.strokeStyle = '#2a170b'; g.lineWidth = 4; g.strokeRect(rim, rim, 8 * sq, 8 * sq);
  g.fillStyle = '#f1dfbd'; g.font = `bold ${Math.round(rim * 0.62)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < 8; i++) {
    const x = rim + (i + 0.5) * sq;
    g.fillText(FILES[i], x, N - rim / 2); // white side (bottom)
    g.save(); g.translate(x, rim / 2); g.rotate(Math.PI); g.fillText(FILES[i], 0, 0); g.restore(); // black side
    const y = rim + (7 - i + 0.5) * sq;
    g.fillText(String(i + 1), rim / 2, y);
    g.save(); g.translate(N - rim / 2, y); g.rotate(Math.PI); g.fillText(String(i + 1), 0, 0); g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const TOTAL = 8 * S + 2 * RIM;
const THICK = 0.018;
{
  const body = new THREE.Mesh(new THREE.BoxGeometry(TOTAL, THICK, TOTAL),
    new THREE.MeshStandardMaterial({ color: 0x3f2716, roughness: 0.7 }));
  body.position.y = -THICK / 2 - 0.0005;
  boardFrame.add(body);
  const top = new THREE.Mesh(new THREE.PlaneGeometry(TOTAL, TOTAL),
    new THREE.MeshStandardMaterial({ map: boardTexture(), roughness: 0.55 }));
  top.rotation.x = -Math.PI / 2;
  boardFrame.add(top);
}

// highlights
const hlGeo = new THREE.PlaneGeometry(S, S).rotateX(-Math.PI / 2);
const dotGeo = new THREE.CircleGeometry(S * 0.16, 20).rotateX(-Math.PI / 2);
const ringGeo = new THREE.RingGeometry(S * 0.36, S * 0.46, 28).rotateX(-Math.PI / 2);
const hlMats = {
  last: new THREE.MeshBasicMaterial({ color: 0xf5d442, transparent: true, opacity: 0.45, depthWrite: false }),
  check: new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.6, depthWrite: false }),
  move: new THREE.MeshBasicMaterial({ color: 0x3ccf5a, transparent: true, opacity: 0.85, depthWrite: false }),
  hover: new THREE.MeshBasicMaterial({ color: 0x55a8ff, transparent: true, opacity: 0.5, depthWrite: false }),
};
const hlGroup = new THREE.Group(); boardFrame.add(hlGroup);
function addHl(sq, kind) {
  const geo = kind === 'move' ? dotGeo : kind === 'cap' ? ringGeo : hlGeo;
  const m = new THREE.Mesh(geo, kind === 'cap' ? hlMats.move : hlMats[kind]);
  sqPos(sq, m.position); m.position.y = 0.001 + (kind === 'hover' ? 0.0005 : 0);
  m.renderOrder = 2;
  hlGroup.add(m);
}

// pieces
const pieceGroup = new THREE.Group(); boardFrame.add(pieceGroup);
const pieces = new Map(); // square -> group
let anim = null;          // {obj, from, to, t0}
const capturedGroup = new THREE.Group(); boardFrame.add(capturedGroup);

function refreshPieces(move) {
  for (const p of pieces.values()) pieceGroup.remove(p);
  pieces.clear();
  const b = chess.board();
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const c = b[r][f]; if (!c) continue;
    const p = makePiece(c.type, c.color);
    p.userData.square = c.square;
    sqPos(c.square, p.position);
    pieceGroup.add(p); pieces.set(c.square, p);
  }
  anim = null;
  if (move && pieces.get(move.to) && move.animate !== false) {
    const obj = pieces.get(move.to);
    anim = { obj, from: sqPos(move.from), to: sqPos(move.to), t0: performance.now() };
    obj.position.copy(anim.from);
  }
  refreshCaptured();
  refreshHighlights();
}

function refreshCaptured() {
  capturedGroup.clear();
  const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const have = { w: {}, b: {} };
  for (const row of chess.board()) for (const c of row) if (c) have[c.color][c.type] = (have[c.color][c.type] || 0) + 1;
  for (const col of ['w', 'b']) {
    let i = 0;
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      const lost = Math.max(0, start[t] - (have[col][t] || 0));
      for (let k = 0; k < lost; k++, i++) {
        const p = makePiece(t, col); p.scale.setScalar(0.6);
        // pieces you took sit on your right-hand side of the board
        const side = col === 'b' ? 1 : -1;
        p.position.set(side * (HALF + RIM + 0.03 + (i % 2) * 0.025), 0, side * (HALF - 0.02 - Math.floor(i / 2) * 0.03));
        capturedGroup.add(p);
      }
    }
  }
}

let held = null; // {sq, obj, targets:Set, by: pointer}
let hoverSq = null;
function refreshHighlights() {
  hlGroup.clear();
  if (lastMove) { addHl(lastMove.from, 'last'); addHl(lastMove.to, 'last'); }
  if (chess.inCheck()) {
    const turn = chess.turn();
    for (const [sq, p] of pieces) if (p.userData.type === 'k' && p.userData.color === turn) addHl(sq, 'check');
  }
  if (held) {
    for (const t of held.targets) addHl(t, pieces.has(t) ? 'cap' : 'move');
    if (hoverSq && hoverSq !== held.sq) addHl(hoverSq, 'hover');
  }
}

function canMove() {
  if (chess.isGameOver()) return false;
  if (mode === 'solo') return true;
  return friendHere && chess.turn() === myColor;
}

function afterMove(mv) {
  panelDirty = true;
  if (chess.isCheckmate()) sfx('win');
  else if (chess.inCheck()) sfx('check');
  else sfx(mv.captured ? 'capture' : 'place');
}

function tryMove(from, to) {
  let mv = null;
  try { mv = chess.move({ from, to, promotion: 'q' }); } catch (e) {}
  if (!mv) return false;
  lastMove = { from: mv.from, to: mv.to };
  if (mode !== 'solo') link.send({ t: 'move', from: mv.from, to: mv.to, promotion: mv.promotion });
  refreshPieces({ ...mv, animate: false });
  afterMove(mv);
  return true;
}

// ---------- side panel (poke buttons) ----------
const PW = 0.26, PH = 0.17, PCW = 780, PCH = 510;
const panelCanvas = document.createElement('canvas'); panelCanvas.width = PCW; panelCanvas.height = PCH;
const panelTex = new THREE.CanvasTexture(panelCanvas); panelTex.colorSpace = THREE.SRGBColorSpace;
const panel = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH),
  new THREE.MeshBasicMaterial({ map: panelTex, transparent: true }));
panel.position.set(-(HALF + RIM + 0.17), 0.12, 0.06);
panel.rotation.set(-0.35, 0.55, 0, 'YXZ');
boardRoot.add(panel);
let panelDirty = true;
const buttons = [
  { id: 'reset', label: 'New game', x: 30, y: 300, w: 345, h: 90 },
  { id: 'here', label: 'Board to me', x: 405, y: 300, w: 345, h: 90 },
  { id: 'exit', label: 'Leave', x: 30, y: 405, w: 720, h: 80 },
];
let pressedBtn = null, pressedTime = 0;

function statusLine() {
  const turnName = chess.turn() === 'w' ? 'White' : 'Black';
  if (chess.isCheckmate()) {
    const winner = chess.turn() === 'w' ? 'b' : 'w';
    if (mode === 'solo') return ['Checkmate!', (winner === 'w' ? 'White' : 'Black') + ' wins'];
    return ['Checkmate!', winner === myColor ? 'You win! 🏆' : 'Your friend wins'];
  }
  if (chess.isStalemate()) return ['Stalemate', 'It\'s a draw'];
  if (chess.isDraw()) return ['Draw', 'Nobody wins'];
  const chk = chess.inCheck() ? 'Check! ' : '';
  if (mode === 'solo') return [chk + turnName + ' to move', 'One headset'];
  if (!friendHere) return ['Waiting for friend', mode === 'host' ? 'Code: ' + link.code : 'Joining ' + (link.code || '')];
  if (chess.turn() === myColor) return [chk + 'Your move', 'You are ' + (myColor === 'w' ? 'White' : 'Black')];
  return [chk + 'Friend\'s move', 'You are ' + (myColor === 'w' ? 'White' : 'Black')];
}

function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function drawPanel() {
  const g = panelCanvas.getContext('2d');
  g.clearRect(0, 0, PCW, PCH);
  g.fillStyle = 'rgba(28,22,17,0.88)'; rr(g, 0, 0, PCW, PCH, 40); g.fill();
  const [a, b] = statusLine();
  g.fillStyle = '#ffe3a3'; g.font = 'bold 74px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(a, PCW / 2, 95);
  g.fillStyle = '#f3ead8'; g.font = '44px sans-serif';
  g.fillText(b, PCW / 2, 185);
  g.font = '30px sans-serif'; g.fillStyle = 'rgba(243,234,216,0.6)';
  g.fillText('Pinch a piece to move it · pinch the edge to move the board', PCW / 2, 250);
  for (const bt of buttons) {
    const down = pressedBtn === bt.id;
    g.fillStyle = bt.id === 'exit' ? (down ? '#8a3a2a' : '#6b2c20') : (down ? '#bfa26a' : '#e9d4a6');
    rr(g, bt.x, bt.y, bt.w, bt.h, 24); g.fill();
    g.fillStyle = bt.id === 'exit' ? '#f3ead8' : '#2b1d10';
    g.font = 'bold 44px sans-serif';
    const label = bt.id === 'reset' && confirmReset > performance.now() ? 'Sure? Poke again' : bt.label;
    g.fillText(label, bt.x + bt.w / 2, bt.y + bt.h / 2 + 2);
  }
  panelTex.needsUpdate = true;
  panelDirty = false;
}

function pressButton(id) {
  sfx('click');
  if (id === 'reset') {
    if (confirmReset > performance.now()) {
      confirmReset = 0; chess.reset(); lastMove = null; held = null; refreshPieces();
      if (mode !== 'solo') link.send({ t: 'reset' });
    } else { confirmReset = performance.now() + 3000; setTimeout(() => { panelDirty = true; }, 3100); }
  } else if (id === 'here') {
    placeBoardInFront();
  } else if (id === 'exit') {
    const s = renderer.xr.getSession(); if (s) s.end();
  }
  panelDirty = true;
}

// ---------- opponent avatar ----------
const oppAvatar = new THREE.Group(); oppAvatar.visible = false; boardFrame.add(oppAvatar);
const oppMat = new THREE.MeshStandardMaterial({ color: 0x7fb6ff, transparent: true, opacity: 0.55, roughness: 0.4 });
const oppHead = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.09, 0.1), oppMat);
const oppVisor = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.05, 0.01), new THREE.MeshBasicMaterial({ color: 0x0b1a33 }));
oppVisor.position.z = -0.051; oppHead.add(oppVisor);
oppAvatar.add(oppHead);
const oppDots = [];
for (let i = 0; i < 12; i++) {
  const d = new THREE.Mesh(new THREE.SphereGeometry(i % 6 === 0 ? 0.014 : 0.008, 10, 8), oppMat);
  oppAvatar.add(d); oppDots.push(d);
}
let oppPose = null, oppPoseTime = 0;

// ---------- input ----------
const pointers = [0, 1].map((i) => {
  const ctrl = renderer.xr.getController(i);
  const hand = renderer.xr.getHand(i);
  scene.add(ctrl); scene.add(hand);
  const p = { i, ctrl, hand, source: null, pos: new THREE.Vector3(), tip: new THREE.Vector3(), pinching: false, trigger: false,
    active: false, isHand: false, grabBoard: null, lastPokeSide: 1 };
  ctrl.addEventListener('connected', (e) => { p.source = e.data; });
  ctrl.addEventListener('disconnected', () => { p.source = null; p.active = false; releasePointer(p); });
  ctrl.addEventListener('selectstart', () => { if (p.source && !p.source.hand) p.trigger = true; });
  ctrl.addEventListener('selectend', () => { p.trigger = false; });
  // visible joints / pinch cursor
  const jm = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }), 25);
  jm.count = 0; jm.frustumCulled = false; scene.add(jm); p.jointMesh = jm;
  const cur = new THREE.Mesh(new THREE.SphereGeometry(0.006, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffd34d }));
  scene.add(cur); p.cursor = cur;
  // controller tip marker
  const cm = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.05, 12).rotateX(-Math.PI / 2).translate(0, 0, -0.025),
    new THREE.MeshStandardMaterial({ color: 0xe9d4a6 }));
  ctrl.add(cm); p.ctrlMarker = cm;
  return p;
});

const tmpM = new THREE.Matrix4(), tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion();

function updatePointer(p) {
  const src = p.source;
  p.active = false;
  p.jointMesh.count = 0;
  p.ctrlMarker.visible = false;
  if (!src) { p.cursor.visible = false; return; }
  if (src.hand) {
    const j = p.hand.joints;
    const it = j['index-finger-tip'], tt = j['thumb-tip'];
    if (!it || !tt || !it.visible) { p.cursor.visible = false; return; }
    p.isHand = true; p.active = true;
    p.tip.copy(it.position);
    const d = it.position.distanceTo(tt.position);
    if (!p.pinching && d < PINCH_ON) p.pinching = true;
    else if (p.pinching && d > PINCH_OFF) p.pinching = false;
    p.pos.copy(it.position).add(tt.position).multiplyScalar(0.5);
    let n = 0;
    for (const name in j) {
      const jo = j[name]; if (!jo.visible) continue;
      const r = Math.max(0.004, (jo.jointRadius || 0.008) * 0.9);
      tmpM.compose(jo.position, jo.quaternion, tmpV.set(r, r, r));
      p.jointMesh.setMatrixAt(n++, tmpM);
    }
    p.jointMesh.count = n; p.jointMesh.instanceMatrix.needsUpdate = true;
  } else {
    p.isHand = false; p.active = p.ctrl.visible;
    if (!p.active) { p.cursor.visible = false; return; }
    p.ctrlMarker.visible = true;
    p.pos.set(0, 0, -0.05).applyMatrix4(p.ctrl.matrixWorld);
    p.tip.copy(p.pos);
    p.pinching = p.trigger;
  }
  p.cursor.visible = true;
  p.cursor.position.copy(p.pos);
  p.cursor.scale.setScalar(p.pinching ? 0.7 : 1);
  p.cursor.material.color.set(p.pinching ? 0x5ad16e : 0xffd34d);
}

function toBoard(world, out = new THREE.Vector3()) { return boardFrame.worldToLocal(out.copy(world)); }

function onPinchStart(p) {
  const L = toBoard(p.pos, new THREE.Vector3());
  const inArea = Math.abs(L.x) < HALF + RIM + 0.02 && Math.abs(L.z) < HALF + RIM + 0.02;
  // pick up a piece?
  if (!held && canMove() && Math.abs(L.x) < HALF + 0.01 && Math.abs(L.z) < HALF + 0.01 && L.y > -0.02) {
    let best = null, bestD = 0.03;
    for (const [sq, obj] of pieces) {
      if (obj.userData.color !== chess.turn()) continue;
      const h = PIECE_HEIGHT[obj.userData.type];
      if (L.y > h + 0.03) continue;
      const d = Math.hypot(obj.position.x - L.x, obj.position.z - L.z);
      if (d < bestD) { bestD = d; best = sq; }
    }
    if (best) {
      const targets = new Set(chess.moves({ square: best, verbose: true }).map((m) => m.to));
      const obj = pieces.get(best);
      held = { sq: best, obj, targets, by: p, grabOffsetY: Math.max(0, Math.min(L.y, PIECE_HEIGHT[obj.userData.type] * 0.8)) };
      sfx('pick'); refreshHighlights();
      return;
    }
  }
  // grab the board edge?
  if (inArea && L.y > -0.05 && L.y < 0.06) {
    const onRim = Math.abs(L.x) > HALF - 0.005 || Math.abs(L.z) > HALF - 0.005;
    if (onRim) {
      p.grabBoard = { offset: new THREE.Vector3().subVectors(boardRoot.position, p.pos) };
      sfx('pick');
    }
  }
}

function releasePointer(p) {
  if (p.grabBoard) { p.grabBoard = null; sfx('place'); }
  if (held && held.by === p) {
    const L = toBoard(p.pos, new THREE.Vector3());
    const to = posToSq(L.x, L.z);
    const from = held.sq; const obj = held.obj;
    held = null; hoverSq = null;
    if (!(to && to !== from && tryMove(from, to))) {
      anim = { obj, from: obj.position.clone(), to: sqPos(from), t0: performance.now(), dur: 180 };
      if (to && to !== from) sfx('nope');
      refreshHighlights();
    }
  }
}

function updateInteraction() {
  for (const p of pointers) {
    const was = p.wasPinching || false;
    if (p.active && p.pinching && !was) onPinchStart(p);
    if ((!p.active || !p.pinching) && was) releasePointer(p);
    p.wasPinching = p.active && p.pinching;

    if (p.grabBoard && p.active) {
      boardRoot.position.copy(p.pos).add(p.grabBoard.offset);
    }
    // poke buttons
    if (p.active) pokePanel(p);
  }
  if (held) {
    const L = toBoard(held.by.pos, new THREE.Vector3());
    held.obj.position.set(L.x, Math.max(0, L.y - held.grabOffsetY), L.z);
    const sq = posToSq(L.x, L.z);
    if (sq !== hoverSq) { hoverSq = sq; refreshHighlights(); }
  }
}

function pokePanel(p) {
  panel.updateMatrixWorld();
  const L = panel.worldToLocal(tmpV.copy(p.tip));
  const inside = Math.abs(L.x) < PW / 2 && Math.abs(L.y) < PH / 2;
  const side = L.z > 0 ? 1 : -1;
  const near = inside && L.z < 0.012 && L.z > -0.04;
  if (near && p.lastPokeSide > 0 && L.z <= 0.004) {
    // crossed the surface from the front
    const cx = (L.x / PW + 0.5) * PCW, cy = (0.5 - L.y / PH) * PCH;
    for (const bt of buttons) {
      if (cx > bt.x && cx < bt.x + bt.w && cy > bt.y && cy < bt.y + bt.h && performance.now() - pressedTime > 500) {
        pressedBtn = bt.id; pressedTime = performance.now(); pressButton(bt.id);
        setTimeout(() => { pressedBtn = null; panelDirty = true; }, 200);
      }
    }
  }
  p.lastPokeSide = (!inside || L.z > 0.004) ? 1 : -1;
  void side;
}

// ---------- board placement ----------
let needPlace = true;
const head = new THREE.Vector3(), headQ = new THREE.Quaternion();
function placeBoardInFront() {
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(headQ); fwd.y = 0;
  if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
  fwd.normalize();
  boardRoot.position.copy(head).addScaledVector(fwd, 0.42);
  boardRoot.position.y = Math.max(0.35, head.y - 0.48);
  boardRoot.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
}

// ---------- sound ----------
let actx = null;
function sfx(kind) {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime;
    const tone = (f, d, type = 'sine', v = 0.18, at = 0) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t + at);
      g.gain.setValueAtTime(v, t + at); g.gain.exponentialRampToValueAtTime(0.001, t + at + d);
      o.connect(g).connect(actx.destination); o.start(t + at); o.stop(t + at + d + 0.02);
    };
    const knock = (v, f) => {
      const n = actx.createBufferSource(), b = actx.createBuffer(1, 2400, actx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 6);
      n.buffer = b; const fl = actx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = f;
      const g = actx.createGain(); g.gain.value = v; n.connect(fl).connect(g).connect(actx.destination); n.start(t);
    };
    if (kind === 'place') { knock(0.9, 1800); tone(220, 0.08, 'sine', 0.12); }
    else if (kind === 'capture') { knock(1.2, 1200); tone(140, 0.15, 'triangle', 0.18); }
    else if (kind === 'pick') tone(660, 0.06, 'sine', 0.06);
    else if (kind === 'click') tone(880, 0.05, 'square', 0.04);
    else if (kind === 'nope') tone(180, 0.15, 'sawtooth', 0.05);
    else if (kind === 'check') { knock(0.9, 1800); tone(880, 0.12, 'sine', 0.12); tone(1175, 0.2, 'sine', 0.12, 0.1); }
    else if (kind === 'join') { tone(523, 0.12, 'sine', 0.1); tone(784, 0.2, 'sine', 0.1, 0.1); }
    else if (kind === 'win') { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'triangle', 0.12, i * 0.12)); }
  } catch (e) {}
}

// ---------- pose sharing ----------
const TIPS = ['wrist', 'thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'];
let lastPoseSend = 0;
function r3(v) { return [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)]; }
function sendPose(now) {
  if (mode === 'solo' || !link.connected || now - lastPoseSend < 66) return;
  lastPoseSend = now;
  const hp = toBoard(head, new THREE.Vector3());
  const fq = boardFrame.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(headQ);
  const hands = [];
  for (const p of pointers) {
    const pts = [];
    if (p.active && p.isHand) for (const n of TIPS) { const j = p.hand.joints[n]; pts.push(r3(toBoard(j.position, tmpV2))); }
    else if (p.active) { const v = r3(toBoard(p.pos, tmpV2)); for (let k = 0; k < 6; k++) pts.push(v); }
    hands.push(pts);
  }
  let hold = null;
  if (held) hold = [held.sq, ...r3(held.obj.position)];
  link.send({ t: 'pose', h: r3(hp), q: [fq.x, fq.y, fq.z, fq.w].map((x) => +x.toFixed(3)), hands, hold });
}

function updateOpponent(dt) {
  if (!oppPose || mode === 'solo' || !friendHere || performance.now() - oppPoseTime > 3000) {
    oppAvatar.visible = false; return;
  }
  oppAvatar.visible = true;
  const k = 1 - Math.exp(-dt * 14);
  oppHead.position.lerp(tmpV.fromArray(oppPose.h), k);
  oppHead.quaternion.slerp(tmpQ.fromArray(oppPose.q), k);
  for (let h = 0; h < 2; h++) {
    const pts = oppPose.hands && oppPose.hands[h];
    for (let i = 0; i < 6; i++) {
      const d = oppDots[h * 6 + i];
      if (pts && pts[i]) { d.visible = true; d.position.lerp(tmpV.fromArray(pts[i]), k); } else d.visible = false;
    }
  }
  // show the piece your friend is holding
  if (oppPose.hold && !held) {
    const [sq, x, y, z] = oppPose.hold;
    const obj = pieces.get(sq);
    if (obj && (!anim || anim.obj !== obj)) obj.position.lerp(tmpV.set(x, y, z), k);
  } else if (!held && !anim) {
    for (const [sq, obj] of pieces) if (obj.position.x !== sqPos(sq, tmpV2).x || obj.position.y !== 0 || obj.position.z !== tmpV2.z) obj.position.lerp(tmpV2, k);
  }
}

// ---------- XR session ----------
async function startXR() {
  sfx('click');
  if (!navigator.xr) { setStatus('This browser has no VR support. Open it in the Quest Browser.'); return; }
  let session;
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'],
    });
  } catch (e) {
    try {
      session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] });
      setStatus('Passthrough is off, so this is in VR.');
    } catch (e2) { setStatus('Could not start: ' + e2.message); return; }
  }
  renderer.xr.setReferenceSpaceType('local-floor');
  await renderer.xr.setSession(session);
  needPlace = true;
  boardFrame.rotation.y = myColor === 'b' && mode !== 'solo' ? Math.PI : 0;
  session.addEventListener('end', () => { held = null; });
}

// ---------- loop ----------
let lastT = 0;
renderer.setAnimationLoop((t, frame) => {
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0.016); lastT = t;
  if (frame) {
    const ref = renderer.xr.getReferenceSpace();
    const vp = frame.getViewerPose(ref);
    if (vp) {
      const o = vp.transform.position, q = vp.transform.orientation;
      head.set(o.x, o.y, o.z); headQ.set(q.x, q.y, q.z, q.w);
      if (needPlace && (head.y > 0.2 || head.lengthSq() > 0)) { placeBoardInFront(); needPlace = false; }
    }
    for (const p of pointers) updatePointer(p);
    updateInteraction();
    sendPose(t);
    updateOpponent(dt);
  }
  if (anim) {
    const dur = anim.dur || 350;
    const u = Math.min(1, (performance.now() - anim.t0) / dur);
    const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    anim.obj.position.lerpVectors(anim.from, anim.to, e);
    if (!anim.dur) anim.obj.position.y += Math.sin(Math.PI * u) * 0.04;
    if (u >= 1) anim = null;
  }
  if (panelDirty) drawPanel();
  if (frame || PREVIEW) renderer.render(scene, camera);
});

refreshPieces();
drawPanel();

// ---------- desktop preview (for testing in a normal browser) ----------
if (PREVIEW) {
  document.getElementById('lobby').style.display = 'none';
  renderer.domElement.style.display = 'block';
  scene.background = new THREE.Color(0x30343a);
  head.set(0, 1.2, 0.0); headQ.identity(); placeBoardInFront();
  if (params.get('side') === 'b') boardFrame.rotation.y = Math.PI;
  camera.position.set(0, 1.25, 0.12);
  camera.lookAt(boardRoot.position.x, boardRoot.position.y, boardRoot.position.z - 0.05);
  if (params.has('wide')) { camera.position.set(-0.35, 1.35, 0.1); camera.lookAt(-0.1, 0.72, -0.42); }
  window.__test = { onPinchStart, releasePointer, updateInteraction, getHeld: () => held, chess, tryMove, refreshPieces, boardRoot, boardFrame, scene, camera, pieces, setMode: (m, c) => { mode = m; myColor = c; friendHere = true; panelDirty = true; } };
}
window.__rc = { chess, tryMove, link, pressButton, state: () => ({ mode, myColor, friendHere, canMove: canMove(), status: statusLine() }) };
