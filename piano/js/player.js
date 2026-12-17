// Practice engine.
//   listen : the piano plays the section for you (keys move, notes fall)
//   wait   : "learn" mode - the music waits on each note until you press it
//   play   : play-along in time, with a timing window and a score
// You can practise one hand while the app plays the other hand for you.

import { HAND_COLORS } from './piano.js';
import { groupByTime } from './song.js';

export class Player {
	constructor({ piano, audio }) {
		this.piano = piano; this.audio = audio;
		this.song = null; this.section = null; this.range = [0, 0];
		this.mode = 'wait'; this.hands = 'both'; this.tempo = 0.7;
		this.loop = false; this.metronome = false; this.autoOther = true;
		this.playing = false; this.beat = 0; this.waiting = false;
		this.notes = []; this.stats = null;
		this.onEnd = null; this.onChange = null; this.onHit = null;
		this.autoDepth = new Map(); // midi -> depth for keys the app is playing
		this.userDown = new Set();
		this.restartAt = null;
		this._lastClickBeat = null;
		this.lead = 0;
	}

	get spb() { return 60 / (this.song.bpm * this.tempo); } // seconds per beat

	load(song) {
		this.stop();
		this.song = song;
		this.notes = song.notes.map(n => ({ n, t: n.t, e: n.t + n.d, m: n.m, h: n.h, f: n.f, state: 1, done: false, autoOn: false, autoOff: false }));
		this.groups = null;
	}

	setSection(sec) {
		this.stop();
		this.section = sec;
		this.range = [sec.from, sec.to];
		this.beat = sec.from;
		this._resetNotes();
		this.onChange?.();
	}

	isActive(note) { return this.mode !== 'listen' && (this.hands === 'both' || this.hands === note.h); }

	_resetNotes() {
		for (const x of this.notes) {
			x.done = false; x.autoOn = false; x.autoOff = false; x.missed = false; x.wrongTries = 0;
			x.state = this.isActive(x) ? 1 : 0;
			if (this.mode === 'listen') x.state = 1;
		}
		const [a, b] = this.range;
		const act = this.notes.filter(x => x.t >= a - 1e-6 && x.t < b - 1e-6 && this.isActive(x));
		this.groups = groupByTime(act);
		this.groupIdx = 0;
		this.stats = { total: act.length, correct: 0, firstTry: 0, wrong: 0, missed: 0, timing: [], groupsTotal: this.groups.length, groupsClean: 0 };
	}

	start() {
		if (!this.song || !this.section) return;
		this.audio.allOff();
		this._releaseAuto();
		this._resetNotes();
		// lead-in: play mode gets a one-bar count-in, other modes a short pre-roll
		this.lead = this.mode === 'play' ? this.song.beatsPerBar : 2;
		this.beat = this.range[0] - this.lead;
		this._lastClickBeat = Math.floor(this.beat) - 1;
		this.playing = true; this.waiting = false; this.restartAt = null;
		this.onChange?.();
	}

	pause() { this.playing = false; this.waiting = false; this._releaseAuto(); this.onChange?.(); }
	stop() { this.playing = false; this.waiting = false; this._releaseAuto(); this.restartAt = null; }

	set(opts) {
		const wasPlaying = this.playing;
		Object.assign(this, opts);
		if (this.section) { this.stop(); this._resetNotes(); this.beat = this.range[0]; if (wasPlaying) this.start(); }
		this.onChange?.();
	}

	_releaseAuto() {
		for (const x of this.notes) if (x.autoOn && !x.autoOff) { x.autoOff = true; this.audio.noteOff(x.m); }
		this.autoDepth.clear();
	}

	// --- user input ---------------------------------------------------------
	userNoteOn(m, lag = 0) {
		this.userDown.add(m);
		if (!this.playing || this.mode === 'listen') return;
		if (this.beat < this.range[0] - (this.mode === 'wait' ? 1 : 0.5)) return;
		const spb = this.spb;
		if (this.mode === 'wait') {
			const g = this.groups[this.groupIdx];
			if (g && g[0].t - this.beat <= 0.6) {
				const hit = g.find(x => x.m === m && !x.done);
				if (hit) {
					// one key press satisfies every note on that key (e.g. both hands sharing a key)
					for (const x of g) if (x.m === m && !x.done) {
						x.done = true; x.state = 3; this.stats.correct++;
						if (!x.wrongTries) this.stats.firstTry++;
					}
					this.onHit?.(hit, true);
					if (g.every(x => x.done)) this._advanceGroup();
					return;
				}
				if (g.some(x => x.m === m)) return; // same key twice in a chord - ignore
			}
			// wrong key
			this.stats.wrong++;
			if (g) for (const x of g) if (!x.done) x.wrongTries++;
			this.onHit?.({ m, h: null }, false);
			return;
		}
		// play-along: nearest unplayed active note of that pitch within the window
		const now = this.beat - lag / spb;
		const win = Math.max(0.16, 0.22 * Math.sqrt(this.tempo)) / spb; // in beats
		let best = null, bd = 1e9;
		for (const x of this.notes) {
			if (x.done || x.missed || x.m !== m || !this.isActive(x)) continue;
			if (x.t < this.range[0] - 1e-6 || x.t >= this.range[1] - 1e-6) continue;
			const d = Math.abs(x.t - now);
			if (d < win && d < bd) { bd = d; best = x; }
		}
		if (best) {
			best.done = true; best.state = 3; this.stats.correct++; this.stats.firstTry++;
			this.stats.timing.push((now - best.t) * spb);
			this.onHit?.(best, true);
		} else {
			this.stats.wrong++;
			this.onHit?.({ m, h: null }, false);
		}
	}

	userNoteOff(m) { this.userDown.delete(m); }

	// Notes the microphone should listen for right now.
	expectedNotes(out = new Set(), lag = 0) {
		out.clear();
		if (!this.playing || this.mode === 'listen' || !this.groups) return out;
		if (this.mode === 'wait') {
			const g = this.groups[this.groupIdx];
			if (g && g[0].t - this.beat <= 0.6) for (const x of g) if (!x.done) out.add(x.m);
			return out;
		}
		const now = this.beat - lag / this.spb;
		const win = Math.max(0.16, 0.22 * Math.sqrt(this.tempo)) / this.spb;
		for (const x of this.notes) {
			if (x.done || x.missed || !this.isActive(x)) continue;
			if (x.t < this.range[0] - 1e-6 || x.t >= this.range[1] - 1e-6) continue;
			if (Math.abs(x.t - now) < win) out.add(x.m);
		}
		return out;
	}

	_advanceGroup() {
		const g = this.groups[this.groupIdx];
		if (g && g.every(x => !x.wrongTries)) this.stats.groupsClean++;
		this.groupIdx++;
		this.waiting = false;
	}

	// --- per-frame -----------------------------------------------------------
	update(dt, audioNow) {
		if (!this.song) return;
		if (this.restartAt != null) {
			this.restartAt -= dt;
			if (this.restartAt <= 0) { this.restartAt = null; this.start(); }
		}
		if (this.playing) {
			const bps = 1 / this.spb;
			let next = this.beat + dt * bps;
			if (this.mode === 'wait') {
				const g = this.groups[this.groupIdx];
				if (g && next >= g[0].t) { next = g[0].t; this.waiting = true; }
			}
			// metronome
			if (this.metronome || (this.mode === 'play' && next < this.range[0])) {
				const b = Math.floor(next + 1e-6);
				if (b > this._lastClickBeat && (!this.waiting || b <= next)) {
					this._lastClickBeat = b;
					const inBar = ((b - (this.song.pickup || 0)) % this.song.beatsPerBar + this.song.beatsPerBar) % this.song.beatsPerBar;
					this.audio.click(inBar === 0);
				}
			}
			this._autoPlay(this.beat, next);
			this.beat = next;
			// missed notes in play-along
			if (this.mode === 'play') {
				const late = Math.max(0.16, 0.22 * Math.sqrt(this.tempo)) / this.spb;
				for (const x of this.notes) {
					if (!x.done && !x.missed && this.isActive(x) && x.t >= this.range[0] - 1e-6 && x.t < this.range[1] - 1e-6 && this.beat - x.t > late) {
						x.missed = true; x.state = 4; this.stats.missed++;
					}
				}
			}
			if (this.beat >= this.range[1] + 0.25) this._finish();
		}
		this._guides();
	}

	_autoPlay(from, to) {
		for (const x of this.notes) {
			const auto = this.mode === 'listen' || (!this.isActive(x) && this.autoOther);
			if (!auto) continue;
			if (x.t < this.range[0] - 1e-6 || x.t >= this.range[1] - 1e-6) continue;
			if (!x.autoOn && x.t >= from - 1e-9 && x.t < to) {
				x.autoOn = true;
				this.audio.noteOn(x.m, x.n.v ?? (x.h === 'L' ? 0.5 : 0.62));
				if (this.mode === 'listen') x.state = 2;
			}
			if (x.autoOn && !x.autoOff && x.e - 0.03 <= to) {
				x.autoOff = true; this.audio.noteOff(x.m);
				if (this.mode === 'listen') x.state = 3;
			}
		}
		this.autoDepth.clear();
		for (const x of this.notes) if (x.autoOn && !x.autoOff) this.autoDepth.set(x.m, 0.009);
	}

	_finish() {
		this.playing = false; this.waiting = false;
		this._releaseAuto();
		const s = this.stats;
		let score;
		if (this.mode === 'listen') score = 100;
		else if (this.mode === 'wait') score = s.total ? Math.round(100 * s.firstTry / Math.max(1, s.total + s.wrong * 0.5)) : 100;
		else score = s.total ? Math.round(100 * s.correct / Math.max(1, s.total + s.wrong * 0.5)) : 100;
		score = Math.max(0, Math.min(100, score));
		const stars = score >= 95 ? 3 : score >= 85 ? 2 : score >= 70 ? 1 : 0;
		const avgTiming = s.timing.length ? s.timing.reduce((a, b) => a + b, 0) / s.timing.length : 0;
		const result = { mode: this.mode, hands: this.hands, tempo: this.tempo, score, stars, ...s, avgTiming };
		this.lastResult = result;
		this.onEnd?.(result);
		if (this.loop) this.restartAt = 1.4;
		this.onChange?.();
	}

	// key highlights and fingertip cues
	_guides() {
		const piano = this.piano;
		piano.clearGuides();
		this.cues = [];
		if (!this.section) return;
		const b = this.beat;
		const [a, e] = this.range;
		const look = this.mode === 'wait' ? 0.0 : 0.15;
		for (const x of this.notes) {
			if (x.t < a - 1e-6 || x.t >= e - 1e-6) continue;
			const key = piano.keys.get(x.m); if (!key) continue;
			const col = x.h === 'L' ? HAND_COLORS.L : HAND_COLORS.R;
			const active = this.isActive(x);
			let s = 0;
			if (this.mode === 'wait' && active) {
				const g = this.groups[this.groupIdx];
				if (g && g.includes(x) && !x.done) { s = this.waiting ? 1 : Math.max(0.25, 1 - (g[0].t - b) / 1.5); if (x.state !== 3) x.state = 2; }
				else if (g && !x.done && x.t > g[0].t && x.t - g[0].t < 1.01) s = 0.12; // a peek at what's next
			} else {
				const dtb = x.t - b;
				if (b >= x.t - look && b < x.e) s = active ? 1 : 0.45;
				else if (dtb > 0 && dtb < 1) s = (active ? 0.35 : 0.15) * (1 - dtb);
				if (active && b >= x.t && b < x.e && x.state === 1) x.state = 2;
				if (!active && this.mode !== 'listen') s *= 0.6;
			}
			if (s > 0 && (!key.guide || key.guide.strength < s)) key.guide = { color: col, strength: s };
			if (s >= 0.25 && active && x.f && !x.done) this.cues.push({ h: x.h, f: x.f, s });
			if (this.mode === 'listen' && x.f && s >= 0.9) this.cues.push({ h: x.h, f: x.f, s: 1 });
		}
	}

	// notes for the falling-note display (seconds)
	displayNotes() {
		const spb = this.spb, [a, e] = this.range;
		const out = this._disp || (this._disp = []);
		out.length = 0;
		for (const x of this.notes) {
			if (x.t < a - 1e-6 || x.t >= e - 1e-6) continue;
			x.ts = x.t * spb; x.te = x.e * spb;
			out.push(x);
		}
		return out;
	}

	displayBars() {
		const s = this.song, spb = this.spb, out = [];
		const [a, e] = this.range;
		for (let bar = 1; ; bar++) {
			const t = (s.pickup || 0) + (bar - 1) * s.beatsPerBar;
			if (t > e + 1e-6) break;
			if (t >= a - 1e-6) out.push({ t: t * spb, n: bar });
		}
		return out;
	}

	get nowSeconds() { return this.beat * this.spb; }

	progress() {
		const [a, e] = this.range;
		return Math.max(0, Math.min(1, (this.beat - a) / Math.max(1e-6, e - a)));
	}
}
