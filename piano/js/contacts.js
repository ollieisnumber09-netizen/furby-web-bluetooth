// Turns fingertip positions into key presses.
//
// Rules (tuned for Quest hand tracking):
//  * A fingertip only starts pressing a key when it comes down onto it from
//    above, so sliding sideways below the key tops never triggers neighbours.
//  * The key dips with the finger (up to the real 10 mm travel); the note
//    sounds once the dip passes the trigger depth, and stops when the finger
//    lifts back above the release depth (hysteresis kills jitter).
//  * Loudness comes from how fast the fingertip was moving down.

import * as THREE from 'three';
import { keyAt, keySurfaceY, keyCenterX, keyWidth, DIM } from './piano.js';
import { isBlack } from './theory.js';

const tmp = new THREE.Vector3();

export class KeyContacts {
	constructor(piano) {
		this.piano = piano;
		this.state = new Map();      // finger id -> {key, prevPad, hist: [{t,y}]}
		this.triggerDepth = 0.004;   // adjustable "sensitivity"
		this.releaseDepth = 0.0018;
		this.heightOffset = 0;       // fine calibration (m), + makes keys trigger higher
		this.sounding = new Map();   // midi -> Set of finger ids holding it
		this.onNoteOn = null;        // (midi, velocity, finger) => void
		this.onNoteOff = null;
		this.maxPenetration = { L: 0, R: 0 };
	}

	update(fingers, now) {
		const inv = this.piano.group.matrixWorld.clone().invert();
		const depthByKey = new Map();
		const seen = new Set();
		this.maxPenetration.L = 0; this.maxPenetration.R = 0;

		for (const f of fingers) {
			seen.add(f.id);
			tmp.copy(f.pos).applyMatrix4(inv);
			// the pad of the fingertip sits roughly one joint-radius below the tip joint
			const pad = tmp.y - f.radius * 0.85 - this.heightOffset;
			let st = this.state.get(f.id);
			if (!st) { st = { key: null, prevPad: pad, hist: [], down: false }; this.state.set(f.id, st); }
			st.hist.push({ t: now, y: pad }); while (st.hist.length > 6) st.hist.shift();

			if (st.key != null) {
				// still on the key? (a little tolerance so wobble doesn't drop it)
				const k = st.key;
				const half = keyWidth(k) / 2 + 0.006;
				const inX = Math.abs(tmp.x - keyCenterX(k)) <= half;
				const zFront = isBlack(k) ? -DIM.whiteLen + DIM.blackLen : 0;
				const inZ = tmp.z <= zFront + 0.012 && tmp.z >= -DIM.whiteLen - 0.01;
				const depth = keySurfaceY(k) - pad;
				if (!inX || !inZ || depth < 0) {
					this._release(f, st);
				} else {
					const d = Math.min(DIM.travel, depth);
					depthByKey.set(k, Math.max(depthByKey.get(k) || 0, d));
					if (depth > DIM.travel) this.maxPenetration[f.hand] = Math.max(this.maxPenetration[f.hand], depth - DIM.travel);
					if (!st.down && depth >= this.triggerDepth) this._press(f, st, k, now);
					else if (st.down && depth < this.releaseDepth) this._lift(f, st);
				}
			}
			if (st.key == null) {
				const k = keyAt(tmp.x, tmp.z);
				if (k != null) {
					const surf = keySurfaceY(k);
					// came down from above this frame (or is right at the surface)
					if (pad < surf && st.prevPad >= surf - 0.002) {
						st.key = k; st.down = false;
						const depth = surf - pad;
						depthByKey.set(k, Math.max(depthByKey.get(k) || 0, Math.min(DIM.travel, depth)));
						if (depth >= this.triggerDepth) this._press(f, st, k, now);
					}
				}
			}
			st.prevPad = pad;
		}
		// fingers that vanished (tracking lost) release their keys
		for (const [id, st] of this.state) {
			if (!seen.has(id)) { if (st.key != null) this._release({ id }, st); this.state.delete(id); }
		}
		return depthByKey;
	}

	_velocity(st) {
		const h = st.hist;
		if (h.length < 2) return 0.6;
		// peak downward speed over the last few frames (m/s)
		let speed = 0;
		for (let i = Math.max(1, h.length - 4); i < h.length; i++) {
			const dt = Math.max(0.008, h[i].t - h[i - 1].t);
			speed = Math.max(speed, (h[i - 1].y - h[i].y) / dt);
		}
		// ~0.08 m/s = pianissimo, ~0.9 m/s = fortissimo
		const v = Math.min(1, Math.max(0, (speed - 0.04) / 0.85));
		return 0.18 + 0.82 * Math.pow(v, 0.8);
	}

	_press(f, st, k, now) {
		st.down = true;
		let set = this.sounding.get(k);
		if (!set) { set = new Set(); this.sounding.set(k, set); }
		const first = set.size === 0;
		set.add(f.id);
		if (first) this.onNoteOn?.(k, this._velocity(st), f);
	}

	_lift(f, st) {
		st.down = false;
		const set = this.sounding.get(st.key);
		if (set) { set.delete(f.id); if (set.size === 0) { this.sounding.delete(st.key); this.onNoteOff?.(st.key, f); } }
	}

	_release(f, st) {
		if (st.down) this._lift(f, st);
		st.key = null; st.down = false;
	}

	reset() {
		for (const [k] of this.sounding) this.onNoteOff?.(k, null);
		this.sounding.clear(); this.state.clear();
	}
}
