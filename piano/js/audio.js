// Piano sound: a real grand piano (Salamander Grand, CC BY 3.0) sampled every
// minor third and pitch-shifted to fill the gaps, with velocity-dependent tone,
// dampers, a sustain pedal and a little room reverb.

import { midiToFreq } from './theory.js';

const SAMPLE_NAMES = [];
for (let o = 0; o <= 8; o++) {
	for (const [n, pc] of [['C', 0], ['Ds', 3], ['Fs', 6], ['A', 9]]) {
		const midi = (o + 1) * 12 + pc;
		if (midi < 21 || midi > 108) continue;
		SAMPLE_NAMES.push({ file: `${n}${o}.mp3`, midi });
	}
}

export class PianoAudio {
	constructor(baseUrl = 'assets/piano-samples/') {
		this.baseUrl = baseUrl;
		this.ctx = null;
		this.buffers = new Map();   // sample midi -> AudioBuffer
		this.voices = new Map();    // midi -> [voice]
		this.sustain = false;
		this.sustained = new Set();
		this.volume = 0.9;
		this.loaded = 0;
		this.total = SAMPLE_NAMES.length;
		this.onProgress = null;
	}

	// Must be called from a user gesture (button press) the first time.
	async start() {
		if (!this.ctx) {
			const AC = window.AudioContext || window.webkitAudioContext;
			this.ctx = new AC({ latencyHint: 'interactive' });
			this._buildGraph();
			this._load();
		}
		if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
	}

	_buildGraph() {
		const c = this.ctx;
		this.master = c.createGain();
		this.master.gain.value = this.volume;
		const comp = c.createDynamicsCompressor();
		comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 3;
		comp.attack.value = 0.004; comp.release.value = 0.25;
		this.dry = c.createGain();
		this.reverbSend = c.createGain(); this.reverbSend.gain.value = 0.22;
		this.reverb = c.createConvolver();
		this.reverb.buffer = this._impulse(2.2, 2.6);
		this.dry.connect(comp);
		this.reverbSend.connect(this.reverb); this.reverb.connect(comp);
		comp.connect(this.master); this.master.connect(c.destination);

		this.metroGain = c.createGain(); this.metroGain.gain.value = 0.5; this.metroGain.connect(c.destination);
	}

	_impulse(seconds, decay) {
		const c = this.ctx, len = Math.floor(c.sampleRate * seconds);
		const buf = c.createBuffer(2, len, c.sampleRate);
		for (let ch = 0; ch < 2; ch++) {
			const d = buf.getChannelData(ch);
			let lp = 0;
			for (let i = 0; i < len; i++) {
				const t = i / len;
				lp = lp * 0.6 + (Math.random() * 2 - 1) * 0.4; // slightly darker tail
				const early = i < c.sampleRate * 0.012 ? 0 : 1;
				d[i] = lp * Math.pow(1 - t, decay) * early;
			}
		}
		return buf;
	}

	async _load() {
		// load the middle of the keyboard first so it is playable quickly
		const order = [...SAMPLE_NAMES].sort((a, b) => Math.abs(a.midi - 64) - Math.abs(b.midi - 64));
		let i = 0;
		const worker = async () => {
			while (i < order.length) {
				const s = order[i++];
				try {
					const res = await fetch(this.baseUrl + s.file);
					const arr = await res.arrayBuffer();
					const buf = await this.ctx.decodeAudioData(arr);
					this.buffers.set(s.midi, buf);
				} catch (e) { console.warn('sample failed', s.file, e); }
				this.loaded++;
				this.onProgress?.(this.loaded, this.total);
			}
		};
		await Promise.all([worker(), worker(), worker(), worker()]);
	}

	get ready() { return this.loaded >= this.total; }

	_nearest(midi) {
		let best = null, bd = 1e9;
		for (const m of this.buffers.keys()) {
			const d = Math.abs(m - midi);
			if (d < bd) { bd = d; best = m; }
		}
		return best;
	}

	// velocity 0..1
	noteOn(midi, velocity = 0.7, when = 0) {
		const c = this.ctx; if (!c) return;
		const t = Math.max(c.currentTime, when || 0);
		this._kill(midi, t, 0.035); // re-striking a key stops the previous strike
		velocity = Math.min(1, Math.max(0.05, velocity));

		const out = c.createGain();
		const amp = 0.08 + 0.92 * Math.pow(velocity, 1.7);
		const lp = c.createBiquadFilter();
		lp.type = 'lowpass';
		// soft notes are darker, loud notes bright, as on a real hammer
		lp.frequency.value = Math.min(18000, midiToFreq(midi) * (3 + velocity * 22) + 900);
		lp.Q.value = 0.3;
		const pan = c.createStereoPanner ? c.createStereoPanner() : null;
		if (pan) pan.pan.value = Math.max(-0.6, Math.min(0.6, (midi - 64) / 50));

		let src;
		const sm = this._nearest(midi);
		if (sm != null) {
			src = c.createBufferSource();
			src.buffer = this.buffers.get(sm);
			src.playbackRate.value = Math.pow(2, (midi - sm) / 12);
			out.gain.setValueAtTime(amp, t);
		} else {
			// fallback while the samples are still loading: a soft synthetic tone
			src = c.createOscillator();
			src.type = 'triangle';
			src.frequency.value = midiToFreq(midi);
			out.gain.setValueAtTime(0, t);
			out.gain.linearRampToValueAtTime(amp * 0.35, t + 0.005);
			out.gain.setTargetAtTime(0, t + 0.01, 0.6);
		}
		src.connect(lp); lp.connect(out);
		const tail = pan ? (out.connect(pan), pan) : out;
		tail.connect(this.dry); tail.connect(this.reverbSend);
		src.start(t);
		const v = { src, out, midi, released: false };
		src.onended = () => { const arr = this.voices.get(midi); if (arr) { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); } };
		if (!this.voices.has(midi)) this.voices.set(midi, []);
		this.voices.get(midi).push(v);
		this.sustained.delete(midi);
		this._limitVoices();
	}

	noteOff(midi, when = 0) {
		const c = this.ctx; if (!c) return;
		if (this.sustain) { this.sustained.add(midi); return; }
		if (midi >= 89) return; // the top ~1.5 octaves of a real piano have no dampers
		const t = Math.max(c.currentTime, when || 0);
		const tc = midi < 48 ? 0.16 : midi < 72 ? 0.1 : 0.07; // bass strings take longer to damp
		this._kill(midi, t, tc);
	}

	_kill(midi, t, tc) {
		const arr = this.voices.get(midi); if (!arr) return;
		for (const v of arr) {
			if (v.released) continue;
			v.released = true;
			v.out.gain.cancelScheduledValues(t);
			v.out.gain.setValueAtTime(v.out.gain.value, t);
			v.out.gain.setTargetAtTime(0, t, tc);
			try { v.src.stop(t + tc * 8); } catch (e) {}
		}
	}

	setSustain(on) {
		this.sustain = on;
		if (!on) { for (const m of this.sustained) this.noteOff(m); this.sustained.clear(); }
	}

	allOff() {
		const s = this.sustain; this.sustain = false;
		for (const m of [...this.voices.keys()]) this._kill(m, this.ctx?.currentTime || 0, 0.05);
		this.sustained.clear(); this.sustain = s;
	}

	_limitVoices() {
		let all = [];
		for (const arr of this.voices.values()) all.push(...arr);
		if (all.length <= 40) return;
		all = all.filter(v => !v.released);
		for (let i = 0; i < all.length - 40; i++) this._kill(all[i].midi, this.ctx.currentTime, 0.05);
	}

	setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

	click(accent = false, when = 0) {
		const c = this.ctx; if (!c) return;
		const t = Math.max(c.currentTime, when);
		if (!this._clickBuf) {
			const len = Math.floor(c.sampleRate * 0.03), b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
			for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
			this._clickBuf = b;
		}
		const s = c.createBufferSource(); s.buffer = this._clickBuf;
		const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = accent ? 3200 : 2400; f.Q.value = 1.2;
		const g = c.createGain(); g.gain.value = accent ? 1.4 : 0.9;
		s.connect(f); f.connect(g); g.connect(this.metroGain); s.start(t);
	}

	// short pleasant chime used for "section passed"
	chime() {
		const c = this.ctx; if (!c) return;
		[72, 76, 79, 84].forEach((m, i) => this.noteOn(m, 0.45, c.currentTime + i * 0.09));
		setTimeout(() => [72, 76, 79, 84].forEach(m => this.noteOff(m)), 900);
	}
}
