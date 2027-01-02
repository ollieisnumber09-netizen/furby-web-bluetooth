// Listens to a real piano through the microphone and reports which notes were struck.
//
// Polyphonic pitch detection is hard in general, but a tutor knows which notes it is
// waiting for. So each frame we measure, for every key, a "salience": how much energy
// sits on that note's fundamental and its first harmonics. A key counts as struck when
// its salience jumps up (an onset). Notes the lesson is waiting for get a lower bar;
// other notes need a clear, strong onset before we call them "heard".

import { midiToFreq } from './theory.js';

const HARM_W = [1, 0.8, 0.6, 0.45, 0.35, 0.25];

export class PitchListener {
	constructor() {
		this.ctx = null; this.stream = null; this.analyser = null;
		this.running = false;
		this.sensitivity = 1;          // 0.6 (strict) .. 1.5 (sensitive)
		this.expected = new Set();     // midi notes the lesson wants right now
		this.range = [21, 108];
		this.onNote = null;            // (midi, strength 0..1, expected) => void
		this.level = 0;                // input level 0..1 for a meter
		this.heard = new Map();        // midi -> seconds since last onset (for display)
		this.ignoreUntil = 0;          // mute while the headset itself plays notes
		this._last = new Float64Array(128).fill(-1);
		this._armed = new Uint8Array(128).fill(1);
		this._pk = new Float32Array(128);
	}

	get supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }

	// ctx: the app's AudioContext (so timing matches). Must be called from a user gesture.
	async start(ctx) {
		if (this.running) return true;
		this.ctx = ctx;
		this.stream = await navigator.mediaDevices.getUserMedia({
			audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
		});
		this.attach(ctx.createMediaStreamSource(this.stream));
		return true;
	}

	// Feed any audio node (used for the mic, and for tests with recorded piano).
	attach(node) {
		const ctx = this.ctx = node.context;
		this.analyser = ctx.createAnalyser();
		this.analyser.fftSize = 8192;
		this.analyser.smoothingTimeConstant = 0;
		this.analyser.minDecibels = -110; this.analyser.maxDecibels = -10;
		node.connect(this.analyser);
		this.bins = new Float32Array(this.analyser.frequencyBinCount);
		this.mag = new Float32Array(this.analyser.frequencyBinCount);
		this.binHz = ctx.sampleRate / this.analyser.fftSize;
		// precompute bin windows for each note's harmonics
		this.win = [];
		for (let m = 0; m < 128; m++) {
			const f0 = midiToFreq(m), list = [];
			for (let h = 1; h <= HARM_W.length; h++) {
				const f = f0 * h * (1 + 0.0004 * h * h); // piano strings are slightly sharp up high
				if (f > ctx.sampleRate / 2 - 200) break;
				const lo = Math.max(1, Math.floor(f * 0.985 / this.binHz)), hi = Math.ceil(f * 1.015 / this.binHz);
				list.push([lo, Math.max(lo, hi), HARM_W[h - 1]]);
			}
			this.win[m] = list;
		}
		this.running = true;
	}

	stop() {
		this.running = false;
		this.stream?.getTracks().forEach(t => t.stop());
		this.stream = null;
	}

	_sal(m) {
		let s = 0;
		for (const [lo, hi, w] of this.win[m]) {
			let mx = 0;
			for (let b = lo; b <= hi; b++) if (this.mag[b] > mx) mx = this.mag[b];
			s += w * mx;
		}
		return s;
	}

	// Call every animation frame. now = seconds.
	update(now) {
		if (!this.running || !this.analyser) return;
		this.analyser.getFloatFrequencyData(this.bins);
		let sum = 0;
		for (let i = 0; i < this.bins.length; i++) { const v = Math.pow(10, this.bins[i] / 20); this.mag[i] = v; if (i < 1400) sum += v * v; }
		this.level = Math.min(1, Math.sqrt(sum) * 4);
		// noise floor: median-ish of the musical band
		const band = this.mag.subarray(5, 900);
		let floor = 0; for (let i = 0; i < band.length; i += 7) floor += band[i];
		floor = floor / Math.ceil(band.length / 7) + 1e-7;

		const [lo, hi] = this.range;
		const sal = this._salBuf || (this._salBuf = new Float32Array(128));
		let maxSal = 0;
		const f1 = this._f1Buf || (this._f1Buf = new Float32Array(128));
		const fa = this._faBuf || (this._faBuf = new Float32Array(128));
		for (let m = lo; m <= hi; m++) {
			sal[m] = this._sal(m) / floor; if (sal[m] > maxSal) maxSal = sal[m];
			// energy on the note's own fundamental (or 2nd harmonic for deep bass, whose fundamental is weak)
			const [w1, w2] = this.win[m]; let a = 0, b = 0;
			for (let k = w1[0]; k <= w1[1]; k++) a = Math.max(a, this.mag[k]);
			if (w2) for (let k = w2[0]; k <= w2[1]; k++) b = Math.max(b, this.mag[k]);
			f1[m] = (m < 40 ? Math.max(a, b * 0.7) : a) / floor;
			fa[m] = a / floor;
		}
		const muted = now < this.ignoreUntil;
		const sens = this.sensitivity;

		// The FFT window is long (~170 ms) so a struck note rises over several frames:
		// compare against the lowest salience in the last ~200 ms, not the last frame.
		const H = this._hist || (this._hist = Array.from({ length: 14 }, () => new Float32Array(128)));
		const hi_ = this._hi = ((this._hi ?? -1) + 1) % H.length;
		const onsets = [];
		for (let m = lo; m <= hi; m++) {
			const s = sal[m];
			let mn = Infinity; for (const row of H) if (row[m] < mn) mn = row[m];
			H[hi_][m] = s;
			const isExp = this.expected.has(m);
			const absMin = (isExp ? 10 : 24) / sens;
			const ratio = isExp ? 1.8 : 2.6;
			// re-arm a key only once its sound has died down (or it is struck clearly harder)
			if (!this._armed[m] && (s < this._pk[m] * 0.6 || s > this._pk[m] * 2.2)) this._armed[m] = 1;
			if (!this._armed[m]) this._pk[m] = Math.max(this._pk[m], s);
			if (this._armed[m] && s > absMin && s > mn * ratio && now - this._last[m] > 0.22) onsets.push(m);
		}
		this.dbg = { maxSal, onsets: onsets.slice() };
		if (muted) { for (const m of onsets) { this._last[m] = now; this._armed[m] = 0; this._pk[m] = sal[m]; } return; }
		const SUB = [12, 19, 24, 28, 31, 36];
		for (const m of onsets) {
			const isExp = this.expected.has(m);
			// a real note has energy on its own fundamental; "ghost" notes an octave or
			// a twelfth below a played note only pick up its overtones
			const ghost = f1[m] < (isExp ? 2.5 : 10) / sens;
			// an overtone of a lower note that is genuinely sounding (strong fundamental)
			let overtone = false;
			for (const k of SUB) {
				const b1 = m - k;
				if (b1 < lo || (isExp && this.expected.has(b1))) continue;
				if (fa[b1] > f1[m] * (isExp ? 2.5 : 0.8) && sal[b1] > sal[m] * (isExp ? 1.5 : 0.6)) { overtone = true; break; }
			}
			// energy leaking over from a neighbouring key that is actually sounding
			let leak = false;
			for (const nb of [m - 1, m + 1, m - 2, m + 2]) if (!this.expected.has(nb) && f1[nb] > f1[m] * 1.3 && sal[nb] > sal[m]) leak = true;
			if (ghost || overtone || leak) continue;
			if (!isExp) {
				if (sal[m] < sal[m - 1] || sal[m] < sal[m + 1] || sal[m] < maxSal * 0.5) continue;
				if (now - (this._lastGeneric || 0) < 0.15) continue; // one unexpected note per strike
				this._lastGeneric = now;
			}
			this._last[m] = now; this._armed[m] = 0; this._pk[m] = sal[m];
			this.heard.set(m, now);
			this.onNote?.(m, Math.min(1, sal[m] / (maxSal + 1e-6)), isExp);
		}
	}
}
