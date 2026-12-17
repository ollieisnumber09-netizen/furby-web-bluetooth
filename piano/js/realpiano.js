// "Real piano" mode: passthrough on your own keyboard.
//  * Line-up: pick your keyboard size, then touch its lowest and highest keys with
//    your two index fingers. The glowing guides snap onto your real keys.
//  * The headset microphone listens to what you play and drives the lesson.

import * as THREE from 'three';
import { keyCenterX } from './piano.js';
import { PitchListener } from './listen.js';
import { Panel, THEME } from './ui.js';
import { store } from './coach.js';
import { prettyName } from './theory.js';

const KEY = 'keystone-realpiano-v1';
export const SIZES = {
	88: { lo: 21, hi: 108, name: '88 keys (A to C)' },
	76: { lo: 28, hi: 103, name: '76 keys (E to G)' },
	61: { lo: 36, hi: 96, name: '61 keys (C to C)' },
	49: { lo: 36, hi: 84, name: '49 keys (C to C)' },
};
const MIC_LAG = 0.09; // seconds the mic detection runs behind the real key press
const SENS = { low: 0.7, normal: 1, high: 1.4 };

export class RealPiano {
	constructor(app) {
		this.app = app;
		this.saved = store.get(KEY, null);
		this.size = this.saved?.size || 61;
		this.sens = this.saved?.sens || 'normal';
		this.listener = new PitchListener();
		this.listener.onNote = (m, s, expected) => this._heard(m, s, expected);
		this.active = false;
		this.calibrating = false;
		this.checkC = false;
		this.panel = new Panel({ width: 0.46, height: 0.3, pxPerM: 2200, draw: (p) => this._draw(p) });
		this.panel.setVisible(false);
		app.scene.add(this.panel.mesh);
		this._exp = new Set();
		this.micError = null;
	}

	get range() { return SIZES[this.size]; }

	// Called from the "Real piano" button (a user gesture, so the mic prompt can show).
	async startMic() {
		this.micError = null;
		if (!this.listener.supported) { this.micError = 'This browser has no microphone access'; return false; }
		try { await this.listener.start(this.app.audio.ctx); return true; }
		catch (e) { this.micError = 'Microphone blocked: ' + e.message; return false; }
	}

	enter() {
		const app = this.app;
		this.active = true;
		app.piano.setRealMode(true);
		app.piano.stand.visible = false;
		app.piano.overlayRange = [this.range.lo, this.range.hi];
		app.rig.forceHidden = true;
		app.handles.forEach(h => { h.visible = false; });
		app.player.autoOther = false; // the mic must not hear the headset playing the other hand
		this.listener.sensitivity = SENS[this.sens];
		this.listener.range = [Math.max(21, this.range.lo - 2), Math.min(108, this.range.hi + 2)];
		if (!this.loadPlacement()) this.startCalibration();
		else this.checkC = true;
	}

	exit() {
		const app = this.app;
		this.active = false; this.calibrating = false; this.checkC = false;
		this.panel.setVisible(false);
		app.piano.setRealMode(false);
		app.piano.group.scale.setScalar(1);
		app.rig.forceHidden = false;
		app.handles.forEach(h => { h.visible = true; });
		app.player.autoOther = true;
		this.listener.stop();
	}

	save() {
		const g = this.app.piano.group;
		const yaw = new THREE.Euler().setFromQuaternion(g.quaternion, 'YXZ').y;
		this.saved = { size: this.size, sens: this.sens, p: g.position.toArray(), yaw, s: g.scale.x };
		store.set(KEY, this.saved);
	}

	loadPlacement() {
		const s = this.saved;
		if (!s || !s.p || s.size !== this.size) return false;
		const g = this.app.piano.group;
		g.position.fromArray(s.p); g.rotation.set(0, s.yaw, 0); g.scale.setScalar(s.s || 1);
		return true;
	}

	setSize(n) {
		this.size = n;
		this.app.piano.overlayRange = [this.range.lo, this.range.hi];
		this.listener.range = [Math.max(21, this.range.lo - 2), Math.min(108, this.range.hi + 2)];
		this.panel.dirty = true; this.app.coach.dirty();
	}

	setSensitivity(k) {
		this.sens = k; this.listener.sensitivity = SENS[k];
		if (this.saved) { this.saved.sens = k; store.set(KEY, this.saved); }
		this.app.coach.dirty();
	}

	startCalibration() {
		this.calibrating = true; this.checkC = false;
		this.hist = []; this.progress = 0; this.msg = 'Touch the two end keys…';
		this.t0 = this.app._lastT || 0;
		const cam = this.app.renderer.xr.getCamera();
		const head = new THREE.Vector3(); cam.getWorldPosition(head);
		const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
		fwd.y = 0; if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1); fwd.normalize();
		const p = this.panel.mesh;
		p.position.copy(head).addScaledVector(fwd, 0.6); p.position.y += 0.05;
		p.lookAt(head.x, p.position.y, head.z);
		this.panel.setVisible(true); this.panel.dirty = true;
		this.app.coach.dirty();
	}

	finishCalibration(ok) {
		this.calibrating = false;
		this.panel.setVisible(false);
		for (const m of [this.range.lo, this.range.hi]) { const k = this.app.piano.keys.get(m); if (k) k.pulse = false; }
		if (ok) { this.save(); this.app.audio.chime(); this.checkC = true; this.app.listenerSuppress(1.2); }
		else this.loadPlacement();
		this.app.coach.dirty();
	}

	_draw(p) {
		const W = p.W;
		p.text('Line up your piano', 40, 74, { size: 44, weight: 800 });
		let x = 40;
		const bw = (W - 80 - 3 * 12) / 4;
		for (const n of [49, 61, 76, 88]) {
			p.button(x, 104, bw, 66, `${n} keys`, () => this.setSize(n), { active: this.size === n, size: 26 });
			x += bw + 12;
		}
		const r = this.range;
		p.para(`Put your LEFT index finger on the lowest key (${prettyName(r.lo)}) and your RIGHT index finger on the highest key (${prettyName(r.hi)}), resting on the key tops near the front edge. Hold still.`, 40, 186, W - 80, { size: 24, color: THEME.dim });
		const w = W - 80;
		p.g.fillStyle = 'rgba(255,255,255,0.1)'; p.g.fillRect(40, 380, w, 14);
		p.g.fillStyle = THEME.good; p.g.fillRect(40, 380, w * (this.progress || 0), 14);
		p.text(this.msg || '', 40, 432, { size: 26, color: THEME.text, base: 'middle' });
		p.button(40, p.H - 112, 220, 70, 'Use this', () => this.finishCalibration(true), { size: 26 });
		p.button(W - 40 - 200, p.H - 112, 200, 70, 'Cancel', () => this.finishCalibration(false), { size: 26 });
	}

	_calibrate(now, dt) {
		const L = this.app.rig.hand('left'), R = this.app.rig.hand('right');
		const piano = this.app.piano;
		for (const m of [this.range.lo, this.range.hi]) { const k = piano.keys.get(m); if (k) k.pulse = true; }
		if (!L || !R) { this.msg = 'Show both hands to the headset'; this.hist = []; this.progress = 0; this.panel.dirty = true; return; }
		const li = L.tipWorld[1].clone(), ri = R.tipWorld[1].clone();
		const pad = (L.tipWorld[1].y - L.tipRadius[1] * 0.85 + R.tipWorld[1].y - R.tipRadius[1] * 0.85) / 2;
		const xlo = keyCenterX(this.range.lo), xhi = keyCenterX(this.range.hi);
		const d = new THREE.Vector3().subVectors(ri, li); d.y = 0;
		const span = d.length();
		const S = span / (xhi - xlo);
		const yaw = Math.atan2(-d.z, d.x);
		const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
		const local = new THREE.Vector3(xlo * S, 0, -0.035 * S).applyQuaternion(q);
		const pos = new THREE.Vector3(li.x, pad, li.z).sub(local);

		this.hist.push({ t: now, l: li, r: ri });
		while (this.hist.length && now - this.hist[0].t > 1.3) this.hist.shift();
		let still = true;
		for (const h of this.hist) if (h.l.distanceTo(li) > 0.012 || h.r.distanceTo(ri) > 0.012) { still = false; break; }
		const sizeOk = S > 0.88 && S < 1.12;
		const g = piano.group;
		const k = 1 - Math.exp(-dt * 10);
		g.position.lerp(pos, k); g.quaternion.slerp(q, k);
		g.scale.setScalar(g.scale.x + (S - g.scale.x) * k);
		const held = this.hist.length ? now - this.hist[0].t : 0;
		this.progress = still && sizeOk && now - this.t0 > 1 ? Math.min(1, held / 1.25) : 0;
		this.msg = !sizeOk
			? (S < 0.88 ? 'Hands are too close for ' + this.size + ' keys - check the size above' : 'Hands are too far apart for ' + this.size + ' keys - check the size above')
			: still ? 'Hold still…' : 'Rest both index fingers on the end keys';
		this.panel.dirty = true;
		if (this.progress >= 1) {
			g.position.copy(pos); g.quaternion.copy(q); g.scale.setScalar(S);
			this.finishCalibration(true);
		}
	}

	update(now, dt) {
		if (!this.active) return;
		if (this.calibrating) this._calibrate(now, dt);
		const exp = this.app.player.expectedNotes(this._exp, MIC_LAG);
		if (this.checkC && !this.app.player.playing) exp.add(60);
		this.listener.expected = exp;
		const mc = this.app.piano.keys.get(60);
		if (mc) mc.pulse = this.checkC && !this.calibrating;
		this.listener.update(this.app.audio.ctx ? this.app.audio.ctx.currentTime : now);
	}

	_heard(m, strength, expected) {
		if (!expected || this.calibrating) return;
		const app = this.app;
		if (this.checkC && m === 60 && !app.player.playing) {
			this.checkC = false;
			app.toastXR('Heard middle C - you\'re lined up!');
			app.flyNote(60, 'R');
			app.piano.flash(60, new THREE.Color('#5dff8a'));
			return;
		}
		app.player.userNoteOn(m, MIC_LAG);
		app.player.userNoteOff(m);
	}

	get status() {
		if (!this.active) return '';
		if (this.micError) return this.micError;
		if (this.checkC && !this.app.player.playing) return 'Play middle C on your piano to check it lines up';
		return null;
	}
}
