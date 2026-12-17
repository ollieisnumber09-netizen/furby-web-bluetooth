// Song / lesson format, importers (MIDI, MusicXML, .mxl) and helpers that write
// lesson explanations and suggest fingering for songs that don't have it.
//
// ─── The song file format (JSON) ───────────────────────────────────────────
// {
//   "title": "Ode to Joy", "composer": "Ludwig van Beethoven",
//   "bpm": 100, "time": "4/4", "pickup": 0,          // pickup = beats before bar 1
//   "parts": {                                          // one string per hand (R, L)
//     "R": "E4:q@3 E4 F4@4 G4@5 | G4 F4 E4 D4 | ...",   // extra voices: "R2", "L2"
//     "L": "C3+G3:w@5+1 | ..."
//   },
//   "sections": [ { "title": "Phrase 1", "bars": "1-4", "text": "Explanation…" } ]
// }
// Tokens:  NOTE[+NOTE…][:DURATION][@FINGER[+FINGER…]]   e.g.  C4  F#3:h  C4+E4+G4:w@1+3+5
//          r:DURATION  is a rest.  "|" is a bar line (checked, otherwise ignored).
// Durations: w=4 h=2 q=1 e=1/2 s=1/4 (beats, quarter note = 1 beat), add "." for
//            dotted (h. = 3), or write a number of beats ("1.5", "6").
//            A duration carries on to the following notes until it changes.

import { parseNote, noteName, prettyName, isBlack, pitchClass, FINGER_NAMES, handName } from './theory.js';

const DUR = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25, t: 1 / 3 };

function parseDur(s) {
	if (s == null || s === '') return null;
	if (/^[\d.]+(\/\d+)?$/.test(s)) {
		if (s.includes('/')) { const [a, b] = s.split('/'); return parseFloat(a) / parseFloat(b); }
		return parseFloat(s);
	}
	const m = /^([whqest])(\.{0,2})$/.exec(s);
	if (!m) return null;
	let d = DUR[m[1]];
	if (m[2] === '.') d *= 1.5; else if (m[2] === '..') d *= 1.75;
	return d;
}

export function parsePart(text, hand, opts = {}) {
	const notes = [], warnings = [];
	const beatsPerBar = opts.beatsPerBar || 4;
	let t = opts.start || 0, dur = 1, barStart = t, bar = opts.pickup ? 0 : 1;
	const pickup = opts.pickup || 0;
	const tokens = text.replace(/\n/g, ' ').split(/\s+/).filter(Boolean);
	for (const tok of tokens) {
		if (tok === '|' || tok === '||' || tok === '|]') {
			const len = t - barStart;
			const expected = bar === 0 && pickup ? pickup : beatsPerBar;
			if (Math.abs(len - expected) > 1e-6) warnings.push(`${hand} bar ${bar}: ${+len.toFixed(3)} beats (expected ${expected})`);
			barStart = t; bar++;
			continue;
		}
		const m = /^([^:@]+)(?::([^@]+))?(?:@(.+))?$/.exec(tok);
		if (!m) { warnings.push(`can't read "${tok}"`); continue; }
		const d = m[2] != null ? parseDur(m[2]) : dur;
		if (d == null) { warnings.push(`bad duration in "${tok}"`); continue; }
		dur = d;
		if (m[1] === 'r' || m[1] === 'R') { t += d; continue; }
		const pitches = m[1].split('+');
		const fingers = m[3] ? m[3].split('+').map(Number) : [];
		pitches.forEach((p, i) => {
			const midi = parseNote(p);
			if (midi == null) { warnings.push(`bad note "${p}" in "${tok}"`); return; }
			notes.push({ t, d, m: midi, h: hand, f: fingers[i] || null, bar });
		});
		t += d;
	}
	return { notes, warnings, end: t };
}

export function barToBeat(song, bar) {
	return (song.pickup || 0) + (bar - 1) * song.beatsPerBar;
}

// Build the internal song object from the JSON format above.
export function loadSongJSON(json, id) {
	const [num, den] = (json.time || '4/4').split('/').map(Number);
	const beatsPerBar = num * (4 / den);
	const song = {
		id: id || json.id || slug(json.title || 'song'),
		title: json.title || 'Untitled', composer: json.composer || '', arranger: json.arranger || '',
		about: json.about || '', license: json.license || '', level: json.level || '',
		bpm: json.bpm || 90, time: [num, den], beatsPerBar, pickup: json.pickup || 0,
		labels: json.labels || null, notes: [], sections: [], warnings: [],
		kind: json.kind || 'song', steps: json.steps || null, tips: json.tips || [],
	};
	if (Array.isArray(json.notes)) {
		// already in note-list form (what the importers produce)
		song.notes = json.notes.map(n => ({ ...n }));
	} else {
		for (const [key, text] of Object.entries(json.parts || {})) {
			const hand = key[0].toUpperCase() === 'L' ? 'L' : 'R';
			const r = parsePart(text, hand, { beatsPerBar, pickup: song.pickup });
			song.notes.push(...r.notes);
			song.warnings.push(...r.warnings);
		}
	}
	song.notes.sort((a, b) => a.t - b.t || a.m - b.m);
	song.length = song.notes.reduce((e, n) => Math.max(e, n.t + n.d), 0);
	song.totalBars = Math.ceil((song.length - song.pickup) / beatsPerBar - 1e-6);

	const secs = json.sections && json.sections.length ? json.sections : autoSections(song);
	for (const s of secs) {
		let from, to;
		if (s.bars) {
			const [a, b] = String(s.bars).split('-').map(Number);
			from = a === 0 ? 0 : barToBeat(song, a);
			to = barToBeat(song, (b || a) + 1);
		} else { from = s.from; to = s.to; }
		to = Math.min(to, song.length);
		const sec = { title: s.title || '', from, to, text: s.text || '', hands: s.hands || null, steps: s.steps || null, bars: s.bars || null, labels: s.labels ?? null, show: s.show || null };
		song.sections.push(sec);
	}
	for (const sec of song.sections) {
		sec.notes = song.notes.filter(n => n.t >= sec.from - 1e-6 && n.t < sec.to - 1e-6);
		sec.handsPresent = [...new Set(sec.notes.map(n => n.h))].sort().reverse(); // ['R','L']
		if (!sec.text) sec.text = describeSection(song, sec);
	}
	if (!song.notes.some(n => n.f)) { suggestFingering(song.notes); song.suggestedFingering = true; }
	return song;
}

function autoSections(song) {
	// 4-bar phrases is the classic way to chunk a beginner piece
	const out = [];
	const bars = Math.max(1, song.totalBars);
	const per = bars <= 6 ? bars : 4;
	if (song.pickup) out.push({ title: 'Pickup + bars 1-' + Math.min(per, bars), from: 0, to: barToBeat(song, Math.min(per, bars) + 1) });
	for (let b = song.pickup ? per + 1 : 1; b <= bars; b += per) {
		const e = Math.min(bars, b + per - 1);
		out.push({ title: `Bars ${b}-${e}`, from: barToBeat(song, b), to: barToBeat(song, e + 1) });
	}
	return out;
}

function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'song'; }

// ─── Explanations ──────────────────────────────────────────────────────────

function listNames(ms) { return ms.map(m => prettyName(m, { octave: false })).join(' '); }

export function describeSection(song, sec) {
	const lines = [];
	for (const h of ['R', 'L']) {
		const ns = sec.notes.filter(n => n.h === h);
		if (!ns.length) continue;
		const lo = Math.min(...ns.map(n => n.m)), hi = Math.max(...ns.map(n => n.m));
		const first = ns[0];
		const chords = groupByTime(ns).filter(g => g.length > 1).length;
		const blacks = [...new Set(ns.filter(n => isBlack(n.m)).map(n => n.m))];
		let s = `${cap(handName(h))}: start on ${prettyName(first.m)}`;
		if (first.f) s += ` with finger ${first.f} (${FINGER_NAMES[first.f]})`;
		s += `. Range ${prettyName(lo)} to ${prettyName(hi)}`;
		if (hi - lo <= 7) s += ' - stays in one hand position';
		else s += ' - your hand has to move, watch the finger numbers';
		s += '.';
		if (chords) s += ` ${chords} chord${chords > 1 ? 's' : ''} (keys pressed together).`;
		if (blacks.length) s += ` Black keys: ${listNames(blacks)}.`;
		const leaps = ns.filter((n, i) => i && Math.abs(n.m - ns[i - 1].m) >= 7 && n.t !== ns[i - 1].t).length;
		if (leaps) s += ` ${leaps} big jump${leaps > 1 ? 's' : ''} - look ahead.`;
		lines.push(s);
	}
	if (!lines.length) lines.push('Rest - listen and get ready.');
	return lines.join('\n');
}

function cap(s) { return s[0].toUpperCase() + s.slice(1); }

export function groupByTime(notes, eps = 1 / 48) {
	const groups = [];
	for (const n of notes) {
		const g = groups[groups.length - 1];
		if (g && Math.abs(g[0].t - n.t) < eps) g.push(n); else groups.push([n]);
	}
	return groups;
}

// ─── Fingering suggestion ─────────────────────────────────────────────────
// Simple, beginner-friendly: keep the hand in a five-finger position, move it
// only when a note falls outside, and give chords 1-3-5 / 5-3-1 style fingers.

const WI = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const whiteIdx = (m) => Math.floor(m / 12) * 7 + WI[pitchClass(m)]; // black keys count as the white key below
function walkWhite(m, steps) {
	const dir = Math.sign(steps); let k = Math.abs(steps);
	while (k > 0) { m += dir; if (!isBlack(m)) k--; }
	return m;
}

export function suggestFingering(notes) {
	for (const h of ['R', 'L']) {
		const ns = notes.filter(n => n.h === h);
		let base = null; // white-key index under the thumb (RH) or pinky (LH) = lowest finger
		for (const g of groupByTime(ns)) {
			g.sort((a, b) => a.m - b.m);
			if (g.length > 1) {
				const R = { 2: [1, 5], 3: [1, 3, 5], 4: [1, 2, 3, 5], 5: [1, 2, 3, 4, 5] };
				const L = { 2: [5, 1], 3: [5, 3, 1], 4: [5, 3, 2, 1], 5: [5, 4, 3, 2, 1] };
				const fs = (h === 'R' ? R : L)[Math.min(5, g.length)];
				g.forEach((n, i) => { n.f = fs[Math.min(i, fs.length - 1)]; });
				base = whiteIdx(g[0].m);
				continue;
			}
			const n = g[0], w = whiteIdx(n.m);
			if (base == null) base = h === 'R' ? w : w - 4;
			let step = w - base;
			if (step < 0) base = w;                 // reach down: thumb (RH) / pinky (LH) on this note
			else if (step > 4) base = w - 4;        // reach up: pinky (RH) / thumb (LH) on this note
			step = w - base;
			n.f = h === 'R' ? step + 1 : 5 - step;
		}
	}
}

// ─── MIDI import ───────────────────────────────────────────────────────────

export function parseMIDI(buffer, name = 'Imported song') {
	const d = new DataView(buffer);
	let p = 0;
	const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
	const u32 = () => { const v = d.getUint32(p); p += 4; return v; };
	const u16 = () => { const v = d.getUint16(p); p += 2; return v; };
	const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
	if (str(4) !== 'MThd') throw new Error('Not a MIDI file');
	const hlen = u32(); const format = u16(); const ntrk = u16(); const div = u16(); p += hlen - 6;
	if (div & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported');
	const tracks = []; let tempo = null; let ts = [4, 4]; const pedal = [];
	for (let ti = 0; ti < ntrk && p < d.byteLength; ti++) {
		const id = str(4); const len = u32(); const end = p + len;
		if (id !== 'MTrk') { p = end; continue; }
		let tick = 0, status = 0; const open = new Map(); const notes = []; let tname = '';
		while (p < end) {
			tick += vlq();
			let b = d.getUint8(p);
			if (b & 0x80) { status = b; p++; } // else running status
			const type = status & 0xf0, ch = status & 0x0f;
			if (status === 0xff) {
				const mt = d.getUint8(p++); const ml = vlq();
				if (mt === 0x51 && tempo == null) tempo = 60000000 / ((d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2));
				if (mt === 0x58) ts = [d.getUint8(p), Math.pow(2, d.getUint8(p + 1))];
				if (mt === 0x03) { const s0 = p; tname = ''; for (let i = 0; i < ml; i++) tname += String.fromCharCode(d.getUint8(s0 + i)); }
				p += ml;
			} else if (status === 0xf0 || status === 0xf7) { p += vlq(); }
			else if (type === 0x90 || type === 0x80) {
				const note = d.getUint8(p++), vel = d.getUint8(p++);
				const key = ch * 128 + note;
				if (type === 0x90 && vel > 0) { if (!open.has(key)) open.set(key, []); open.get(key).push({ tick, vel }); }
				else { const st = open.get(key)?.shift(); if (st) notes.push({ tick: st.tick, len: tick - st.tick, m: note, v: st.vel / 127, ch }); }
			} else if (type === 0xb0) { const cc = d.getUint8(p++), val = d.getUint8(p++); if (cc === 64) pedal.push({ t: tick / div, on: val >= 64 }); }
			else if (type === 0xc0 || type === 0xd0) p += 1;
			else p += 2;
		}
		p = end;
		if (notes.length) tracks.push({ notes, name: tname.toLowerCase() });
	}
	if (!tracks.length) throw new Error('No notes found in this MIDI file');
	const out = [];
	const handFor = (tr, idx) => {
		if (/left|links|bass|lh/.test(tr.name)) return 'L';
		if (/right|rechts|treble|melody|rh/.test(tr.name)) return 'R';
		return null;
	};
	if (tracks.length >= 2) {
		// typical piano MIDI: track 1 = right hand, track 2 = left hand. Fall back to
		// average pitch when names don't say.
		const avg = tracks.map(t => t.notes.reduce((s, n) => s + n.m, 0) / t.notes.length);
		tracks.forEach((tr, i) => {
			let h = handFor(tr, i);
			if (!h) h = avg[i] >= Math.max(...avg) - 1e-9 ? 'R' : 'L';
			for (const n of tr.notes) out.push({ t: q(n.tick / div), d: Math.max(0.125, q(n.len / div)), m: n.m, h, v: n.v });
		});
	} else {
		for (const n of tracks[0].notes) out.push({ t: q(n.tick / div), d: Math.max(0.125, q(n.len / div)), m: n.m, h: n.m >= 60 ? 'R' : 'L', v: n.v });
	}
	// start at the first note's bar
	const bpb = ts[0] * 4 / ts[1];
	const first = Math.min(...out.map(n => n.t));
	const shift = Math.floor(first / bpb) * bpb;
	for (const n of out) n.t -= shift;
	return { title: name, bpm: Math.round(tempo || 100), time: `${ts[0]}/${ts[1]}`, notes: out, pedal, source: 'midi' };
}

const q = (x) => Math.round(x * 48) / 48; // quantise to 1/48 beat

// ─── MusicXML import ───────────────────────────────────────────────────────

export function parseMusicXML(text, name = 'Imported song') {
	const doc = new DOMParser().parseFromString(text, 'application/xml');
	if (doc.querySelector('parsererror')) throw new Error('Could not read this MusicXML file');
	const title = doc.querySelector('work-title')?.textContent || doc.querySelector('movement-title')?.textContent || name;
	const composer = doc.querySelector('creator[type="composer"]')?.textContent || '';
	const parts = [...doc.querySelectorAll('part')];
	if (!parts.length) throw new Error('No parts in this MusicXML file (is it a "timewise" file?)');
	const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
	const notes = []; const sectionMarks = [];
	let bpm = null, time = [4, 4], pickup = 0;
	parts.forEach((part, pi) => {
		let divisions = 1, t = 0, lastStart = 0; const ties = new Map();
		const staves = +part.querySelector('attributes staves')?.textContent || 1;
		const measures = [...part.querySelectorAll(':scope > measure')];
		measures.forEach((meas, mi) => {
			const mStart = t; let maxT = t;
			for (const el of meas.children) {
				const tag = el.tagName;
				if (tag === 'attributes') {
					const dv = el.querySelector('divisions'); if (dv) divisions = +dv.textContent;
					const b = el.querySelector('time beats'), bt = el.querySelector('time beat-type');
					if (b && bt && pi === 0) time = [+b.textContent, +bt.textContent];
				} else if (tag === 'direction' || tag === 'sound') {
					const snd = tag === 'sound' ? el : el.querySelector('sound');
					if (snd?.getAttribute('tempo') && bpm == null) bpm = +snd.getAttribute('tempo');
					const pm = el.querySelector('per-minute'); if (pm && bpm == null) bpm = +pm.textContent;
					const reh = el.querySelector('rehearsal')?.textContent || el.querySelector('words')?.textContent;
					if (reh && pi === 0 && reh.trim().length < 30) sectionMarks.push({ t, title: reh.trim() });
				} else if (tag === 'backup') { t -= +el.querySelector('duration').textContent / divisions; }
				else if (tag === 'forward') { t += +el.querySelector('duration').textContent / divisions; maxT = Math.max(maxT, t); }
				else if (tag === 'note') {
					if (el.querySelector('grace')) continue;
					const dur = +(el.querySelector('duration')?.textContent || 0) / divisions;
					const isChord = !!el.querySelector('chord');
					const start = isChord ? lastStart : t;
					if (!isChord) { lastStart = t; t += dur; }
					maxT = Math.max(maxT, t);
					if (el.querySelector('rest')) continue;
					const p = el.querySelector('pitch'); if (!p) continue;
					const midi = (+p.querySelector('octave').textContent + 1) * 12 + STEP[p.querySelector('step').textContent] + (+(p.querySelector('alter')?.textContent || 0));
					const staff = +(el.querySelector('staff')?.textContent || 1);
					const hand = staves >= 2 ? (staff >= 2 ? 'L' : 'R') : (parts.length >= 2 ? (pi === 0 ? 'R' : 'L') : (midi >= 60 ? 'R' : 'L'));
					const fing = el.querySelector('technical fingering');
					const tieStop = [...el.querySelectorAll('tie')].some(x => x.getAttribute('type') === 'stop');
					const tieStart = [...el.querySelectorAll('tie')].some(x => x.getAttribute('type') === 'start');
					const key = hand + midi;
					if (tieStop && ties.has(key)) { const prev = ties.get(key); prev.d = q(start + dur - prev.t); if (!tieStart) ties.delete(key); continue; }
					const n = { t: q(start), d: Math.max(0.125, q(dur)), m: midi, h: hand, f: fing ? (+fing.textContent || null) : null, bar: mi + 1 };
					notes.push(n);
					if (tieStart) ties.set(key, n);
				}
			}
			t = Math.max(t, maxT);
			if (mi === 0 && pi === 0 && meas.getAttribute('implicit') === 'yes') pickup = t - mStart;
		});
	});
	const out = { title, composer, bpm: Math.round(bpm || 90), time: `${time[0]}/${time[1]}`, pickup, notes, source: 'musicxml' };
	if (sectionMarks.length >= 2) {
		const marks = sectionMarks.sort((a, b) => a.t - b.t);
		if (marks[0].t > 0) marks.unshift({ t: 0, title: 'Opening' });
		const end = notes.reduce((e, n) => Math.max(e, n.t + n.d), 0);
		out.sections = marks.map((m, i) => ({ title: m.title, from: m.t, to: marks[i + 1]?.t ?? end }));
	}
	return out;
}

// .mxl = zipped MusicXML. Minimal zip reader using the browser's DecompressionStream.
export async function parseMXL(buffer, name) {
	const files = await unzip(buffer);
	let root = null;
	const container = files['META-INF/container.xml'];
	if (container) {
		const doc = new DOMParser().parseFromString(new TextDecoder().decode(container), 'application/xml');
		root = doc.querySelector('rootfile')?.getAttribute('full-path');
	}
	if (!root) root = Object.keys(files).find(f => /\.(xml|musicxml)$/i.test(f) && !f.startsWith('META-INF'));
	if (!root) throw new Error('No MusicXML inside this .mxl file');
	return parseMusicXML(new TextDecoder().decode(files[root]), name);
}

async function unzip(buffer) {
	const d = new DataView(buffer); const out = {};
	let e = d.byteLength - 22;
	while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
	if (e < 0) throw new Error('Not a zip file');
	const count = d.getUint16(e + 10, true); let p = d.getUint32(e + 16, true);
	for (let i = 0; i < count; i++) {
		const method = d.getUint16(p + 10, true), csize = d.getUint32(p + 20, true);
		const nlen = d.getUint16(p + 28, true), xlen = d.getUint16(p + 30, true), clen = d.getUint16(p + 32, true);
		const off = d.getUint32(p + 42, true);
		const fname = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nlen));
		p += 46 + nlen + xlen + clen;
		const lnlen = d.getUint16(off + 26, true), lxlen = d.getUint16(off + 28, true);
		const data = new Uint8Array(buffer, off + 30 + lnlen + lxlen, csize);
		if (method === 0) out[fname] = data;
		else if (method === 8) {
			const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
			out[fname] = new Uint8Array(await new Response(ds).arrayBuffer());
		}
	}
	return out;
}

export async function importFile(file) {
	const name = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
	const ext = (file.name.split('.').pop() || '').toLowerCase();
	const buf = await file.arrayBuffer();
	let json;
	if (ext === 'mid' || ext === 'midi') json = parseMIDI(buf, name);
	else if (ext === 'mxl') json = await parseMXL(buf, name);
	else if (ext === 'xml' || ext === 'musicxml') json = parseMusicXML(new TextDecoder().decode(buf), name);
	else if (ext === 'json') json = JSON.parse(new TextDecoder().decode(buf));
	else throw new Error('Use a .mid, .musicxml, .mxl or .json file');
	json.id = 'user-' + slug(json.title || name) + '-' + Date.now().toString(36);
	json.kind = 'song';
	return json;
}

export { noteName, slug };
