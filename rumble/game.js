// Rainbow Rumble: a two-player, take-turns rhythm battle in the browser.
// Songs and charts are generated here from a seed, so both players build the same chart.
import { Link } from './net.js';

const $ = (id) => document.getElementById(id);
const LANE_COLORS = ['#c24bff', '#19c4ff', '#22d36b', '#ff4b5c'];
const LANE_ROT = [-Math.PI / 2, Math.PI, 0, Math.PI / 2]; // left, down, up, right
const COLORS = ['#ff4b5c', '#ff9f1c', '#ffe14b', '#22d36b', '#19c4ff', '#c24bff'];
const STYLES = ['Fuzzball', 'Longhorn'];
const DIFFS = ['Easy', 'Normal', 'Hard'];
const SONGS = [
  { name: 'Crayon Chase', bpm: 108, root: 60, minor: false, seed: 11, sky: ['#4a2a8a', '#ff8fb1'] },
  { name: 'Lights Out', bpm: 132, root: 57, minor: true, seed: 23, sky: ['#0d0a2a', '#3b2a7a'] },
  { name: 'Rainbow Rumble', bpm: 158, root: 64, minor: true, seed: 47, sky: ['#1a0f40', '#d0347a'] },
];
const WIN = { sick: 0.05, good: 0.095, bad: 0.14 };
const PTS = { sick: 350, good: 200, bad: 100 };
const HP = { sick: 0.024, good: 0.015, bad: 0.004, miss: -0.04 };

// ---------- chart generation ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SCALE_MAJ = [0, 2, 4, 5, 7, 9, 11], SCALE_MIN = [0, 2, 3, 5, 7, 8, 10];
const PROG_MAJ = [0, 4, 5, 3], PROG_MIN = [0, 5, 2, 6]; // scale degrees of chord roots per bar

function buildSong(si, di) {
  const s = SONGS[si];
  const r = rng(s.seed * 7 + di * 101 + 3);
  const scale = s.minor ? SCALE_MIN : SCALE_MAJ, prog = s.minor ? PROG_MIN : PROG_MAJ;
  const spb = 60 / s.bpm, step = spb / 4; // 16th note length
  const dens = [[0.85, 0.3, 0], [0.95, 0.55, 0.06], [0.97, 0.72, 0.22]][di];
  const fast = s.bpm > 145 ? 0.6 : 1;
  const introBars = 2, turnBars = 4;
  const plan = ['L', 'R', 'L', 'R', 'L', 'R', 'L', 'R', 'B']; // B = both sing together
  const totalBars = introBars + plan.length * turnBars + 2;
  const notes = [];
  const pitchOf = (deg) => s.root + scale[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);

  const barRhythm = () => {
    const out = [];
    for (let k = 0; k < 16; k++) {
      const p = k % 4 === 0 ? dens[0] : k % 2 === 0 ? dens[1] : dens[2] * fast;
      if (r() < p) out.push(k);
    }
    if (!out.length) out.push(0);
    return out;
  };
  let motif = null;
  plan.forEach((who, pi) => {
    const bar0 = introBars + pi * turnBars;
    // a new phrase for each L turn; R answers with the same rhythm, shifted up
    if (who !== 'R' || !motif) {
      const r1 = barRhythm(), r2 = barRhythm(), r3 = barRhythm();
      const bars = [r1, r2, r1, r3];
      let deg = 2 + Math.floor(r() * 3);
      motif = [];
      bars.forEach((rh, b) => {
        let holdUntil = -1;
        rh.forEach((k) => {
          if (k < holdUntil) return;
          const chord = prog[(bar0 + b) % 4];
          if (k % 4 === 0 && r() < 0.5) deg = chord + [0, 2, 4][Math.floor(r() * 3)];
          else deg += [-2, -1, -1, 1, 1, 2, 0][Math.floor(r() * 7)];
          deg = Math.max(0, Math.min(10, deg));
          let len = 0;
          if (k % 4 === 0 && r() < (di === 0 ? 0.1 : 0.16) && k <= 10) { len = 2 + Math.floor(r() * 4); holdUntil = k + len + 1; }
          motif.push({ b, k, deg, len });
        });
      });
    }
    const shift = who === 'R' ? 2 : 0;
    const sides = who === 'B' ? [0, 1] : [who === 'L' ? 0 : 1];
    for (const m of motif) {
      const deg = m.deg + shift;
      const t = ((bar0 + m.b) * 16 + m.k) * step;
      for (const side of sides)
        notes.push({ t, lane: ((deg % 4) + 4) % 4, len: m.len * step, side, midi: pitchOf(deg) + (side ? 0 : 12) });
    }
  });
  notes.sort((a, b) => a.t - b.t || a.side - b.side);
  notes.forEach((n, i) => { n.i = i; n.state = 0; n.holding = false; });
  return { ...s, si, di, spb, step, notes, totalBars, prog, scale, length: totalBars * 4 * spb, introBars };
}

// ---------- audio ----------
let ac = null, master = null, noiseBuf = null;
function audio() {
  if (!ac) {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = 0.7; master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ac.state !== 'running') ac.resume();
  return ac;
}
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
function env(g, t, a, peak, dur) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); }
function kick(t) { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15); env(g, t, 0.003, 0.9, 0.22); o.connect(g).connect(master); o.start(t); o.stop(t + 0.25); }
function noise(t, dur, freq, type, vol) { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; env(g, t, 0.002, vol, dur); s.connect(f).connect(g).connect(master); s.start(t); s.stop(t + dur + 0.02); }
function tone(t, m, dur, type, vol, cutoff) {
  const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
  o.type = type; o.frequency.value = hz(m); f.type = 'lowpass'; f.frequency.value = cutoff || 3000;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.setValueAtTime(vol, t + Math.max(0.02, dur - 0.05)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
}
function singNote(n, side, dur) { if (!ac) return; const t = ac.currentTime; tone(t, n.midi, Math.max(0.16, dur), side ? 'sawtooth' : 'square', 0.12, side ? 2400 : 1800); }
function missSound() { if (!ac) return; const t = ac.currentTime; const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.2); env(g, t, 0.005, 0.12, 0.22); o.connect(g).connect(master); o.start(t); o.stop(t + 0.25); }

let schedStep = 0, schedTimer = null;
function scheduleBacking() {
  const S = game.song; if (!S) return;
  const ahead = ac.currentTime + 0.15, totalSteps = S.totalBars * 16;
  while (schedStep < totalSteps) {
    const t = game.t0 + schedStep * S.step;
    if (t > ahead) break;
    if (t >= ac.currentTime - 0.02) {
      const k = schedStep % 16, bar = Math.floor(schedStep / 16), intro = bar < S.introBars, last = bar >= S.totalBars - 2;
      const chord = S.prog[bar % 4], root = S.root - 24 + S.scale[chord % 7];
      if (k % 4 === 0) { if (!last || k === 0) kick(t); if (intro && bar === 1) noise(t, 0.05, 6000, 'highpass', 0.25); }
      if (!intro && !last) {
        if (k === 4 || k === 12) noise(t, 0.16, 1800, 'bandpass', 0.5);
        if (k % 2 === 0) noise(t, 0.03, 8000, 'highpass', k % 4 ? 0.12 : 0.07);
        if (k % 4 === 0 || k === 6 || k === 14) tone(t, root + (k === 6 || k === 14 ? 12 : 0), S.step * 1.8, 'sawtooth', 0.14, 500);
        if (k === 0) for (const d of [0, 2, 4]) tone(t, S.root - 12 + S.scale[(chord + d) % 7] + (chord + d >= 7 ? 12 : 0), S.spb * 3.8, 'triangle', 0.035, 1200);
      }
      if (last && schedStep === (S.totalBars - 2) * 16) for (const d of [0, 2, 4, 7]) tone(t, S.root - 12 + S.scale[d % 7] + (d >= 7 ? 12 : 0), S.spb * 4, 'triangle', 0.06, 1500);
    }
    schedStep++;
  }
}

// ---------- state ----------
const me = { name: '', color: 4, style: 0 };
try { Object.assign(me, JSON.parse(localStorage.getItem('rumble-me') || '{}')); } catch (e) {}
const saveMe = () => { try { localStorage.setItem('rumble-me', JSON.stringify(me)); } catch (e) {} };
let friend = null; // {name, color, style}
let link = null, mode = 'menu'; // menu | room | play | results
const lobby = { song: 0, diff: 1, hostSide: 1 };
let clockOffset = 0, bestRtt = 1e9; // guest: hostTime - localTime
const game = { song: null, mySide: 1, solo: false, t0: 0, players: [], health: 0, ended: false, popups: [], finals: {} };

// ---------- menu UI ----------
function seg(el, labels, get, set) {
  el.innerHTML = '';
  labels.forEach((lab, i) => {
    const b = document.createElement('button'); b.textContent = lab;
    b.onclick = () => { set(i); [...el.children].forEach((c, j) => c.classList.toggle('sel', j === get())); };
    b.classList.toggle('sel', i === get()); el.appendChild(b);
  });
}
function show(id) { for (const p of ['menu', 'room', 'results']) $(p).hidden = p !== id; }
function toast(msg, ms = 2500) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), ms); }

$('name').value = me.name || '';
$('name').oninput = () => { me.name = $('name').value.trim().slice(0, 12); saveMe(); };
seg($('styles'), STYLES, () => me.style, (i) => { me.style = i; saveMe(); });
COLORS.forEach((c, i) => {
  const b = document.createElement('button'); b.style.background = c; b.setAttribute('aria-label', 'Colour ' + (i + 1));
  b.classList.toggle('sel', i === me.color);
  b.onclick = () => { me.color = i; saveMe(); [...$('colors').children].forEach((x, j) => x.classList.toggle('sel', j === i)); };
  $('colors').appendChild(b);
});
const profile = () => ({ name: me.name || 'Player', color: me.color, style: me.style });

const q = new URLSearchParams(location.search);
if (q.get('room')) $('code').value = q.get('room').replace(/\D/g, '').slice(0, 4);

function newLink() {
  if (link && link.peer) { try { link.peer.destroy(); } catch (e) {} }
  friend = null;
  link = new Link({
    onStatus: (t) => { $('status').textContent = t; },
    onCode: (code) => { $('roomCode').textContent = code; },
    onOpen: () => { link.send({ type: 'hello', p: profile() }); if (link.role === 'guest') syncClock(); else sendLobby(); renderRoom(); },
    onClose: () => { friend = null; renderRoom(); if (mode === 'play' && !game.solo) { toast('Your friend left the game'); endSong(true); } else toast('Connection lost'); },
    onMessage: onMsg,
  });
  return link;
}

$('btnHost').onclick = () => {
  audio(); mode = 'room'; newLink().host();
  $('roomTitle').textContent = 'Your room'; $('codeBox').hidden = false; $('hostOpts').hidden = false; $('guestInfo').hidden = true;
  $('btnStart').hidden = false; $('roomCode').textContent = '----';
  show('room'); renderRoom();
};
$('btnJoin').onclick = () => {
  const code = $('code').value.replace(/\D/g, '');
  if (code.length !== 4) { toast('Type the 4-digit room code first'); return; }
  audio(); mode = 'room'; newLink().join(code);
  $('roomTitle').textContent = 'Room ' + code; $('codeBox').hidden = true; $('hostOpts').hidden = true; $('guestInfo').hidden = false;
  $('btnStart').hidden = true; show('room'); renderRoom();
};
$('btnSolo').onclick = () => { audio(); startSolo(); };
$('btnLeave').onclick = () => { if (link && link.peer) { try { link.peer.destroy(); } catch (e) {} } link = null; friend = null; game.song = null; mode = 'menu'; show('menu'); };
$('btnCopy').onclick = () => {
  const url = location.origin + location.pathname + '?room=' + link.code;
  const done = () => toast('Invite link copied. Send it to your friend!');
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => { $('linkOut').hidden = false; $('linkOut').value = url; $('linkOut').select(); });
  else { $('linkOut').hidden = false; $('linkOut').value = url; $('linkOut').select(); }
};
$('btnStart').onclick = () => {
  if (!link || !link.connected) return;
  audio();
  const startAt = performance.now() + 2500;
  link.send({ type: 'start', song: lobby.song, diff: lobby.diff, hostSide: lobby.hostSide, startAt });
  startSong(lobby.song, lobby.diff, lobby.hostSide, startAt, false);
};
$('btnAgain').onclick = () => {
  game.song = null;
  if (game.solo || !link) { mode = 'menu'; show('menu'); return; }
  mode = 'room'; show('room'); renderRoom(); if (link.role === 'host') sendLobby();
};
seg($('songs'), SONGS.map((s) => s.name), () => lobby.song, (i) => { lobby.song = i; sendLobby(); });
seg($('diffs'), DIFFS, () => lobby.diff, (i) => { lobby.diff = i; sendLobby(); });
seg($('sides'), ['Left', 'Right'], () => lobby.hostSide, (i) => { lobby.hostSide = i; sendLobby(); });

function sendLobby() { if (link && link.role === 'host') link.send({ type: 'lobby', ...lobby }); renderRoom(); }
function renderRoom() {
  const isHost = link && link.role === 'host';
  const mine = profile();
  const pl = [mine, friend];
  $('players').innerHTML = '';
  pl.forEach((p, i) => {
    const d = document.createElement('div');
    const dot = document.createElement('i'); dot.style.background = p ? COLORS[p.color] || '#888' : '#555';
    d.appendChild(dot); d.appendChild(document.createTextNode(p ? p.name + (i === 0 ? ' (you)' : '') : 'Waiting…'));
    $('players').appendChild(d);
  });
  if (isHost) $('btnStart').disabled = !(link && link.connected && friend);
  else {
    const mySide = 1 - lobby.hostSide;
    $('guestInfo').textContent = friend
      ? `${SONGS[lobby.song].name} · ${DIFFS[lobby.diff]} · you play ${mySide ? 'Right' : 'Left'}. Waiting for ${friend.name} to start…`
      : 'Connecting to your friend…';
  }
}

// ---------- network ----------
function syncClock() {
  bestRtt = 1e9; let n = 0;
  const tick = () => { if (!link || !link.connected || n++ >= 10) return; link.send({ type: 'ping', t0: performance.now() }); setTimeout(tick, 120); };
  tick();
}
function onMsg(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'hello': friend = { name: String(m.p && m.p.name || 'Friend').slice(0, 12), color: +(m.p && m.p.color) % 6 || 0, style: +(m.p && m.p.style) % 2 || 0 }; renderRoom(); break;
    case 'ping': link.send({ type: 'pong', t0: m.t0, th: performance.now() }); break;
    case 'pong': { const t1 = performance.now(), rtt = t1 - m.t0; if (rtt < bestRtt) { bestRtt = rtt; clockOffset = m.th - (m.t0 + t1) / 2; } break; }
    case 'lobby': if (link.role === 'guest') { lobby.song = +m.song % 3; lobby.diff = +m.diff % 3; lobby.hostSide = m.hostSide ? 1 : 0; renderRoom(); } break;
    case 'start': if (link.role === 'guest') startSong(+m.song % 3, +m.diff % 3, m.hostSide ? 1 : 0, m.startAt - clockOffset, false); break;
    case 'hit': case 'miss': case 'hold': remoteEvent(m); break;
    case 'key': if (game.song) { const P = game.players[1 - game.mySide]; if (P) P.keys[m.l & 3] = !!m.d; } break;
    case 'final': game.finals.remote = m; if (mode === 'results') showResults(); break;
  }
}

// ---------- game ----------
function mkPlayer(p, side, cpu) { return { ...p, side, cpu, score: 0, combo: 0, maxCombo: 0, hits: { sick: 0, good: 0, bad: 0, miss: 0 }, keys: [false, false, false, false], glow: [0, 0, 0, 0], pose: -1, poseT: -9, missT: -9 }; }

function startSong(si, di, hostSide, startAtLocal, solo) {
  audio();
  const S = buildSong(si, di);
  const isHost = solo || (link && link.role === 'host');
  game.solo = solo; game.song = S; game.mySide = solo ? 1 : isHost ? hostSide : 1 - hostSide;
  game.t0 = ac.currentTime + Math.max(0.3, (startAtLocal - performance.now()) / 1000);
  game.health = 0; game.ended = false; game.popups = []; game.finals = {};
  const other = solo ? { name: 'CPU', color: (me.color + 3) % 6, style: 1 - me.style } : { ...(friend || { name: 'Friend', color: 1, style: 1 }) };
  if (other.color === me.color && other.style === me.style) other.color = (other.color + 3) % 6;
  game.players = [];
  game.players[game.mySide] = mkPlayer(profile(), game.mySide, false);
  game.players[1 - game.mySide] = mkPlayer(other, 1 - game.mySide, solo);
  schedStep = 0; clearInterval(schedTimer); schedTimer = setInterval(scheduleBacking, 25); scheduleBacking();
  mode = 'play'; show(null); setPad();
}
function startSolo() { friend = null; startSong(lobby.song, lobby.diff, 1, performance.now() + 1200, true); }

function songTime() { return ac ? ac.currentTime - game.t0 - (ac.outputLatency || ac.baseLatency || 0) : 0; }

function judge(P, n, j, local) {
  if (j === 'miss') { n.state = 2; P.hits.miss++; P.combo = 0; P.score -= 10; P.missT = performance.now(); game.health += (P.side ? -1 : 1) * HP.miss; if (local || P.cpu) missSound(); }
  else {
    n.state = 1; P.hits[j]++; P.combo++; P.maxCombo = Math.max(P.maxCombo, P.combo); P.score += PTS[j];
    game.health += (P.side ? -1 : 1) * HP[j]; P.pose = n.lane; P.poseT = performance.now(); P.glow[n.lane] = 1;
    if (n.len > 0) n.holding = true;
    singNote(n, P.side, n.len > 0 ? n.len + 0.05 : game.song.step * 1.6);
  }
  game.health = Math.max(-1, Math.min(1, game.health));
  game.popups.push({ side: P.side, text: j === 'miss' ? 'Miss' : j === 'sick' ? 'Sick!' : j === 'good' ? 'Good' : 'Bad', combo: P.combo, at: performance.now() });
  if (game.popups.length > 6) game.popups.shift();
}

function press(lane, down) {
  if (mode !== 'play' || !game.song) return;
  const P = game.players[game.mySide];
  if (P.keys[lane] === down) return;
  P.keys[lane] = down;
  if (link && !game.solo) link.send({ type: 'key', l: lane, d: down });
  const now = songTime();
  if (down) {
    let best = null;
    for (const n of game.song.notes) {
      if (n.t - now > WIN.bad) break;
      if (n.side !== P.side || n.lane !== lane || n.state !== 0) continue;
      if (Math.abs(n.t - now) <= WIN.bad) { best = n; break; }
    }
    if (best) {
      const d = Math.abs(best.t - now), j = d <= WIN.sick ? 'sick' : d <= WIN.good ? 'good' : 'bad';
      judge(P, best, j, true);
      if (link && !game.solo) link.send({ type: 'hit', i: best.i, j });
    }
  } else {
    for (const n of game.song.notes) if (n.holding && n.side === P.side && n.lane === lane) endHold(P, n, now >= n.t + n.len - 0.1, true);
  }
}
function endHold(P, n, ok, local) {
  n.holding = false; n.holdDone = true;
  if (ok) P.score += Math.round(n.len * 300); else { P.combo = 0; if (local) missSound(); }
  if (local && link && !game.solo) link.send({ type: 'hold', i: n.i, ok });
}
function remoteEvent(m) {
  if (!game.song || mode !== 'play') return;
  const n = game.song.notes[m.i | 0], P = game.players[1 - game.mySide];
  if (!n || n.side !== P.side) return;
  if (m.type === 'hold') { if (n.holding) endHold(P, n, !!m.ok, false); return; }
  if (n.state !== 0) return;
  judge(P, n, m.type === 'miss' ? 'miss' : (['sick', 'good', 'bad'].includes(m.j) ? m.j : 'bad'), false);
}

function update() {
  if (mode !== 'play' || !game.song) return;
  const now = songTime(), S = game.song;
  const mine = game.players[game.mySide];
  const cpuSkill = [0.9, 0.93, 0.96][S.di];
  for (const n of S.notes) {
    if (n.t > now + 0.2) break;
    if (n.side === game.mySide) {
      if (n.state === 0 && now - n.t > WIN.bad) { judge(mine, n, 'miss', true); if (link && !game.solo) link.send({ type: 'miss', i: n.i }); }
      if (n.holding && now >= n.t + n.len) endHold(mine, n, true, true);
    } else if (game.solo) {
      const P = game.players[n.side];
      if (n.state === 0 && now >= n.t) {
        const r = Math.random();
        judge(P, n, r > cpuSkill ? 'miss' : r > cpuSkill - 0.12 ? 'good' : 'sick', false);
        if (n.state === 1 && n.len > 0) P.keys[n.lane] = true;
        else { P.keys[n.lane] = true; setTimeout(() => (P.keys[n.lane] = false), 90); }
      }
      if (n.holding && now >= n.t + n.len) { endHold(P, n, true, false); P.keys[n.lane] = false; }
    }
  }
  if (!game.ended && now > S.length + 0.5) endSong(false);
}

function endSong(aborted) {
  if (game.ended) return;
  game.ended = true; clearInterval(schedTimer);
  const P = game.players[game.mySide];
  if (link && !game.solo) link.send({ type: 'final', score: P.score, hits: P.hits, maxCombo: P.maxCombo });
  mode = 'results'; setPad(); showResults(aborted);
}
function acc(P) { const h = P.hits, tot = h.sick + h.good + h.bad + h.miss; return tot ? Math.round((h.sick + h.good * 0.7 + h.bad * 0.3) / tot * 100) : 0; }
function showResults() {
  const ps = [game.players[0], game.players[1]];
  const R = game.finals.remote, other = game.players[1 - game.mySide];
  if (R && typeof R.score === 'number') { other.score = R.score; if (R.hits) other.hits = { sick: R.hits.sick | 0, good: R.hits.good | 0, bad: R.hits.bad | 0, miss: R.hits.miss | 0 }; other.maxCombo = R.maxCombo | 0; }
  const win = ps[0].score === ps[1].score ? -1 : ps[0].score > ps[1].score ? 0 : 1;
  const mineWon = win === game.mySide;
  $('resTitle').textContent = win === -1 ? "It's a tie!" : mineWon ? 'You win!' : `${ps[win].name} wins!`;
  $('resBody').innerHTML = '';
  ps.forEach((P, i) => {
    const d = document.createElement('div'); if (i === win) d.className = 'win';
    const nm = document.createElement('span'); nm.textContent = P.name + (i === game.mySide ? ' (you)' : '');
    const sc = document.createElement('b'); sc.textContent = P.score.toLocaleString();
    const st = document.createElement('small'); st.textContent = `${acc(P)}% · best combo ${P.maxCombo} · ${P.hits.miss} misses`;
    d.append(nm, sc, st); $('resBody').appendChild(d);
  });
  $('btnAgain').textContent = game.solo || !link ? 'Back to the menu' : 'Back to the room';
  show('results');
}

// ---------- input ----------
const KEYMAP = { ArrowLeft: 0, ArrowDown: 1, ArrowUp: 2, ArrowRight: 3, KeyA: 0, KeyS: 1, KeyW: 2, KeyD: 3, KeyF: 1, KeyJ: 2, KeyK: 3 };
// DFJK: D=left F=down J=up K=right, but D is also WASD right; prefer DFJK when F/J/K used.
let dfjk = false;
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (['KeyF', 'KeyJ', 'KeyK'].includes(e.code)) dfjk = true;
  if (['KeyA', 'KeyW', 'KeyS'].includes(e.code)) dfjk = false;
  let l = KEYMAP[e.code]; if (e.code === 'KeyD' && dfjk) l = 0;
  if (l === undefined || mode !== 'play') return;
  e.preventDefault(); if (!e.repeat) press(l, true);
});
addEventListener('keyup', (e) => {
  let l = KEYMAP[e.code]; if (e.code === 'KeyD') { press(0, false); press(3, false); return; }
  if (l !== undefined) press(l, false);
});
const touchy = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
function setPad() { $('pad').hidden = !(touchy && mode === 'play'); resize(); }
const padPtr = new Map();
for (const b of $('pad').children) {
  const l = +b.dataset.l;
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); padPtr.set(e.pointerId, l); b.classList.add('on'); press(l, true); });
  const up = (e) => { if (!padPtr.has(e.pointerId)) return; padPtr.delete(e.pointerId); if (![...padPtr.values()].includes(l)) { b.classList.remove('on'); press(l, false); } };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---------- drawing ----------
const cv = $('cv'), cx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() { DPR = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * DPR; cv.height = H * DPR; }
addEventListener('resize', resize);

function arrow(x, y, s, lane, fill, alpha = 1) {
  cx.save(); cx.translate(x, y); cx.rotate(LANE_ROT[lane]); cx.globalAlpha = alpha;
  cx.beginPath(); cx.moveTo(0, -s); cx.lineTo(s, 0); cx.lineTo(s * 0.42, 0); cx.lineTo(s * 0.42, s * 0.9); cx.lineTo(-s * 0.42, s * 0.9); cx.lineTo(-s * 0.42, 0); cx.lineTo(-s, 0); cx.closePath();
  cx.lineJoin = 'round'; cx.lineWidth = s * 0.28; cx.strokeStyle = '#1b1036'; cx.stroke(); cx.fillStyle = fill; cx.fill();
  cx.restore();
}
function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(f > 0 ? v + (255 - v) * f : v * (1 + f))); return `rgb(${c})`; }

function monster(P, x, y, s, beat, now) {
  const col = COLORS[P.color] || '#888';
  const since = (now - P.poseT) / 1000, k = Math.max(0, 1 - since / 0.35);
  const missed = now - P.missT < 300;
  let dx = 0, sy = 1, sx = 1;
  if (k > 0) { if (P.pose === 0) dx = -0.18 * k; if (P.pose === 3) dx = 0.18 * k; if (P.pose === 2) { sy = 1 + 0.14 * k; sx = 1 - 0.08 * k; } if (P.pose === 1) { sy = 1 - 0.14 * k; sx = 1 + 0.1 * k; } }
  const bop = 1 - 0.04 * Math.pow(1 - beat, 3);
  const singing = k > 0.2;
  cx.save(); cx.translate(x + dx * s, y); cx.scale(sx * s, sy * bop * s);
  const body = missed ? '#8a84a0' : col, dark = shade(missed ? '#8a84a0' : col, -0.35);
  cx.lineWidth = 0.04; cx.strokeStyle = '#1b1036'; cx.lineJoin = 'round';
  // shadow
  cx.fillStyle = 'rgba(0,0,0,.25)'; cx.beginPath(); cx.ellipse(0, 0, 0.55, 0.08, 0, 0, Math.PI * 2); cx.fill();
  if (P.style === 0) {
    // Fuzzball: round furry body, two springy antennae
    cx.fillStyle = dark; for (const fx of [-0.25, 0.25]) { cx.beginPath(); cx.ellipse(fx, -0.06, 0.14, 0.08, 0, 0, Math.PI * 2); cx.fill(); cx.stroke(); }
    cx.beginPath();
    for (let i = 0; i <= 28; i++) { const a = (i / 28) * Math.PI * 2, rr = i % 2 ? 0.5 : 0.56; cx.lineTo(Math.cos(a) * rr, -0.55 + Math.sin(a) * rr); }
    cx.fillStyle = body; cx.fill(); cx.stroke();
    for (const ax of [-1, 1]) {
      cx.beginPath(); cx.moveTo(ax * 0.2, -1.02); cx.quadraticCurveTo(ax * 0.35, -1.3, ax * 0.42, -1.38); cx.stroke();
      cx.beginPath(); cx.arc(ax * 0.42, -1.4, 0.07, 0, Math.PI * 2); cx.fillStyle = '#ffe14b'; cx.fill(); cx.stroke();
    }
    eyes(-0.18, 0.18, -0.68, 0.13, missed);
    mouth(0, -0.4, 0.2, singing, missed);
  } else {
    // Longhorn: tall rounded body, curly horns, little arms
    cx.fillStyle = '#fff3d6';
    for (const hx of [-1, 1]) { cx.beginPath(); cx.moveTo(hx * 0.2, -1.25); cx.quadraticCurveTo(hx * 0.55, -1.45, hx * 0.42, -1.7); cx.quadraticCurveTo(hx * 0.36, -1.45, hx * 0.08, -1.32); cx.closePath(); cx.fill(); cx.stroke(); }
    cx.fillStyle = body; cx.beginPath(); cx.roundRect ? cx.roundRect(-0.38, -1.42, 0.76, 1.4, 0.36) : cx.rect(-0.38, -1.42, 0.76, 1.4); cx.fill(); cx.stroke();
    cx.fillStyle = dark; cx.beginPath(); cx.ellipse(0, -0.45, 0.24, 0.3, 0, 0, Math.PI * 2); cx.fill();
    const armUp = singing ? -0.25 : 0;
    for (const ax of [-1, 1]) { cx.beginPath(); cx.moveTo(ax * 0.36, -0.8); cx.quadraticCurveTo(ax * 0.62, -0.7 + armUp, ax * 0.58, -0.5 + armUp * 1.6); cx.lineWidth = 0.1; cx.strokeStyle = dark; cx.stroke(); }
    cx.lineWidth = 0.04; cx.strokeStyle = '#1b1036';
    eyes(-0.14, 0.14, -1.08, 0.1, missed);
    mouth(0, -0.86, 0.17, singing, missed, true);
  }
  cx.restore();
}
function eyes(x1, x2, y, r, missed) {
  for (const ex of [x1, x2]) {
    cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(ex, y, r, 0, Math.PI * 2); cx.fill(); cx.stroke();
    if (missed) { cx.beginPath(); cx.moveTo(ex - r * 0.6, y - r * 0.6); cx.lineTo(ex + r * 0.6, y + r * 0.6); cx.moveTo(ex + r * 0.6, y - r * 0.6); cx.lineTo(ex - r * 0.6, y + r * 0.6); cx.stroke(); }
    else { cx.fillStyle = '#1b1036'; cx.beginPath(); cx.arc(ex + r * 0.15, y + r * 0.1, r * 0.5, 0, Math.PI * 2); cx.fill(); }
  }
}
function mouth(x, y, w, open, missed, teeth) {
  cx.fillStyle = '#3a0d2a'; cx.beginPath();
  if (open) cx.ellipse(x, y, w * 0.7, w * 0.6, 0, 0, Math.PI * 2);
  else if (missed) { cx.ellipse(x, y + w * 0.2, w * 0.5, w * 0.15, 0, 0, Math.PI * 2); }
  else { cx.moveTo(x - w, y); cx.quadraticCurveTo(x, y + w * 0.9, x + w, y); cx.closePath(); }
  cx.fill(); cx.stroke();
  if (teeth && !missed) { cx.fillStyle = '#fff'; cx.fillRect(x - w * 0.45, y - 0.005, w * 0.25, w * 0.22); cx.fillRect(x + w * 0.2, y - 0.005, w * 0.25, w * 0.22); }
}

function drawStage(S, beat) {
  const g = cx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, S.sky[0]); g.addColorStop(1, S.sky[1]); cx.fillStyle = g; cx.fillRect(0, 0, W, H);
  // rainbow arc
  const rc = Math.max(W, H) * 0.55, cxp = W / 2, cyp = H * 0.98;
  cx.globalAlpha = 0.22 + 0.08 * Math.pow(1 - beat, 2);
  COLORS.forEach((c, i) => { cx.beginPath(); cx.arc(cxp, cyp, rc - i * rc * 0.06, Math.PI, 0); cx.lineWidth = rc * 0.06; cx.strokeStyle = c; cx.stroke(); });
  cx.globalAlpha = 1;
  // floor
  cx.fillStyle = 'rgba(10,5,30,.55)'; cx.fillRect(0, H * 0.86, W, H * 0.14);
  cx.fillStyle = 'rgba(255,255,255,.08)'; for (let i = 0; i < 12; i++) cx.fillRect((i / 12) * W, H * 0.86, 2, H * 0.14);
}

function frame() {
  requestAnimationFrame(frame);
  update();
  cx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const S = game.song || { ...SONGS[lobby.song], spb: 0.5 };
  const nowMs = performance.now();
  const t = mode === 'play' ? songTime() : nowMs / 1000;
  const beatPos = t / S.spb, beat = ((beatPos % 1) + 1) % 1;
  drawStage(S, beat);
  if (!game.song) { drawIdle(beat, nowMs); return; }

  const half = W / 2, size = Math.min(half / 9.5, H / 14), strumY = size * 1.6 + 8;
  const speed = H * 0.75 * (1 + game.song.di * 0.15); // px per second
  const mine = game.mySide;
  // monsters
  const mS = Math.min(H * 0.2, W * 0.13);
  for (const side of [0, 1]) { const P = game.players[side]; if (P) monster(P, side ? W * 0.75 : W * 0.25, H * 0.86, mS, beat, nowMs); }
  // whose turn banner
  const curBar = Math.floor(t / (S.spb * 4)) - S.introBars;
  const turn = curBar < 0 ? -1 : Math.floor(curBar / 4) >= 8 ? 2 : Math.floor(curBar / 4) % 2;

  for (const side of [0, 1]) {
    const P = game.players[side], x0 = side * half;
    const laneX = (l) => x0 + half * (0.16 + l * 0.227);
    if (turn === side || turn === 2) { cx.fillStyle = 'rgba(255,255,255,.06)'; cx.fillRect(x0 + 4, 0, half - 8, H); }
    for (let l = 0; l < 4; l++) {
      const pressed = P.keys[l]; P.glow[l] *= 0.88;
      arrow(laneX(l), strumY, size * (pressed ? 0.9 : 1), l, pressed || P.glow[l] > 0.3 ? shade(LANE_COLORS[l], 0.3) : '#8f86b5', pressed ? 1 : 0.85);
      if (P.glow[l] > 0.05) { cx.globalAlpha = P.glow[l] * 0.6; cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(laneX(l), strumY, size * 1.3, 0, Math.PI * 2); cx.fill(); cx.globalAlpha = 1; }
    }
    // label
    cx.font = `700 ${Math.max(13, size * 0.5)}px Fredoka, sans-serif`; cx.textAlign = 'center'; cx.fillStyle = '#fff';
    cx.fillText((P.name || '') + (side === mine && !game.solo ? ' (you)' : game.solo && side === mine ? ' (you)' : ''), x0 + half / 2, strumY + size * 1.75);
  }
  // notes
  for (const n of game.song.notes) {
    const dy = (n.t - t) * speed;
    if (dy > H + size) break;
    const tailEnd = (n.t + n.len - t) * speed;
    if (tailEnd < -size * 2 && dy < -size * 2) continue;
    const x = n.side * half + half * (0.16 + n.lane * 0.227);
    if (n.len > 0 && !n.holdDone && n.state !== 2) {
      const top = n.holding ? strumY : strumY + dy;
      cx.fillStyle = LANE_COLORS[n.lane]; cx.globalAlpha = 0.75;
      cx.fillRect(x - size * 0.2, top, size * 0.4, Math.max(0, strumY + tailEnd - top)); cx.globalAlpha = 1;
    } else if (n.len > 0 && n.state === 2 && dy > -H) { cx.fillStyle = '#555'; cx.globalAlpha = 0.5; cx.fillRect(x - size * 0.2, strumY + dy, size * 0.4, tailEnd - dy); cx.globalAlpha = 1; }
    if (n.state === 0) arrow(x, strumY + dy, size, n.lane, LANE_COLORS[n.lane]);
    else if (n.state === 2 && dy > -size * 2) arrow(x, strumY + dy, size, n.lane, '#6b6488', 0.6);
  }
  // popups
  for (const p of game.popups) {
    const age = (nowMs - p.at) / 600; if (age > 1) continue;
    cx.globalAlpha = 1 - age; cx.textAlign = 'center';
    const px = p.side * half + half / 2, py = H * 0.42 - age * 30;
    cx.font = `700 ${size * 0.9}px Fredoka, sans-serif`; cx.lineWidth = 5; cx.strokeStyle = '#1b1036';
    cx.strokeText(p.text, px, py); cx.fillStyle = p.text === 'Sick!' ? '#ffe14b' : p.text === 'Miss' ? '#ff6b7a' : '#fff'; cx.fillText(p.text, px, py);
    if (p.combo > 1 && p.text !== 'Miss') { cx.font = `700 ${size * 0.6}px Fredoka, sans-serif`; cx.strokeText(p.combo + ' combo', px, py + size * 0.8); cx.fillStyle = '#fff'; cx.fillText(p.combo + ' combo', px, py + size * 0.8); }
    cx.globalAlpha = 1;
  }
  // health / momentum bar
  const bw = Math.min(W * 0.7, 520), bh = 14, bx = (W - bw) / 2, by = H - bh - 34;
  const split = bx + bw * (0.5 - game.health / 2);
  cx.fillStyle = '#1b1036'; cx.fillRect(bx - 4, by - 4, bw + 8, bh + 8);
  cx.fillStyle = COLORS[game.players[0].color]; cx.fillRect(bx, by, split - bx, bh);
  cx.fillStyle = COLORS[game.players[1].color]; cx.fillRect(split, by, bx + bw - split, bh);
  cx.fillStyle = '#fff'; cx.fillRect(split - 2, by - 6, 4, bh + 12);
  cx.font = `700 ${Math.max(14, size * 0.55)}px Fredoka, sans-serif`; cx.fillStyle = '#fff';
  cx.textAlign = 'left'; cx.fillText(game.players[0].score.toLocaleString(), bx, by + bh + 22);
  cx.textAlign = 'right'; cx.fillText(game.players[1].score.toLocaleString(), bx + bw, by + bh + 22);
  cx.textAlign = 'center'; cx.font = `500 ${Math.max(13, size * 0.45)}px Fredoka, sans-serif`;
  cx.fillText(game.song.name + ' · ' + DIFFS[game.song.di], W / 2, by + bh + 22);
  // count-in and turn prompt
  const beatsIn = Math.floor(beatPos);
  if (beatsIn >= 4 && beatsIn < 8) { big(['3', '2', '1', 'Go!'][beatsIn - 4], 1 - beat); }
  else if (beatsIn < 4) big('Get ready', 0.3);
  if (turn >= 0 && turn !== 2 && curBar % 4 === 3 && beat > 0) {
    const nextSide = 1 - turn; const nm = nextSide === mine ? 'Your turn next!' : (game.players[nextSide].name + "'s turn next");
    if (Math.floor(curBar / 4) < 7) small(nm);
    else small('Both together next!');
  }
}
function big(text, pop) { cx.textAlign = 'center'; cx.font = `700 ${Math.min(W, H) * (0.14 + 0.03 * pop)}px Fredoka, sans-serif`; cx.lineWidth = 8; cx.strokeStyle = '#1b1036'; cx.strokeText(text, W / 2, H * 0.4); cx.fillStyle = '#ffe14b'; cx.fillText(text, W / 2, H * 0.4); }
function small(text) { cx.textAlign = 'center'; cx.font = `700 ${Math.max(16, Math.min(W, H) * 0.045)}px Fredoka, sans-serif`; cx.lineWidth = 6; cx.strokeStyle = '#1b1036'; cx.strokeText(text, W / 2, H * 0.52); cx.fillStyle = '#fff'; cx.fillText(text, W / 2, H * 0.52); }
function drawIdle(beat, nowMs) {
  const mS = Math.min(H * 0.2, W * 0.13);
  const a = { ...profile(), pose: -1, poseT: -9, missT: -9 };
  const b = friend && !(friend.color === me.color && friend.style === me.style) ? { ...friend, pose: -1, poseT: -9, missT: -9 } : { name: '', color: (me.color + 3) % 6, style: 1 - me.style, pose: -1, poseT: -9, missT: -9 };
  monster(a, W * 0.16, H * 0.94, mS, beat, nowMs);
  monster(b, W * 0.84, H * 0.94, mS, beat, nowMs);
}

resize(); requestAnimationFrame(frame);
window.__rumble = { game, buildSong, press, get mode() { return mode; } }; // for testing
Object.defineProperty(window, '__ac', { get: () => ac }); // for testing
