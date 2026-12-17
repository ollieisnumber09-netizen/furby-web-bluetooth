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
		app.piano.overlayRange = [21, 108];
		app.rig.forceHidden = true;
		app.handles.forEach(h => { h.visible = false; });
		app.player.autoOther = false; // the mic must not hear the headset playing the other hand
		this.listener.sensitivity = SENS[this.sens];
		this.listener.range = [21, 108];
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
		if (!s || !s.p) return false;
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

	// Auto line-up: you press three C's the app asks for. The mic tells us WHICH key
	// went down, your tracked fingertip tells us WHERE it is. Three points give the
	// keyboard's position, direction and height - no measuring needed.
	startCalibration() {
		this.calibrating = true; this.checkC = false;
		this.steps = [
			{ m: 60, hand: 'right', text: 'Press MIDDLE C with your right pointer finger', hint: 'Middle C is the white key just left of the two black keys nearest the middle of your piano.' },
			{ m: 36, hand: 'left', text: 'Press the C two octaves LOWER (C2) with your left pointer finger', hint: 'Count down: skip one C to your left, then play the next C.' },
			{ m: 84, hand: 'right', text: 'Press the C two octaves HIGHER (C6) with your right pointer finger', hint: 'Count up: skip one C to your right, then play the next C.' },
		];
		this.step = 0; this.points = {}; this.msg = '';
		this.trail = { left: [], right: [] };
		const cam = this.app.renderer.xr.getCamera();
		const head = new THREE.Vector3(); cam.getWorldPosition(head);
		const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
		fwd.y = 0; if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1); fwd.normalize();
		const p = this.panel.mesh;
		p.position.copy(head).addScaledVector(fwd, 0.65); p.position.y += 0.12;
		p.lookAt(head.x, p.position.y, head.z);
		this.panel.setVisible(true); this.panel.dirty = true;
		this.app.piano.overlay.visible = false; // nothing to show until we know where the piano is
		this.app.coach.dirty();
	}

	finishCalibration(ok) {
		this.calibrating = false;
		this.panel.setVisible(false);
		this.app.piano.overlay.visible = true;
		if (ok) { this.save(); this.app.audio.chime(); this.app.listenerSuppress(1.2); this.app.toastXR('Piano found! Pick a lesson and play', 4); }
		else this.loadPlacement();
		this.app.coach.dirty();
	}

	_draw(p) {
		const W = p.W;
		p.text('Finding your piano', 40, 74, { size: 44, weight: 800 });
		const st = this.steps?.[this.step];
		// step dots
		for (let i = 0; i < 3; i++) {
			p.g.fillStyle = i < this.step ? THEME.good : i === this.step ? THEME.accent : 'rgba(255,255,255,0.15)';
			p.g.beginPath(); p.g.arc(W - 160 + i * 50, 60, 15, 0, Math.PI * 2); p.g.fill();
		}
		if (st) {
			let y = p.para(`${this.step + 1}. ${st.text}`, 40, 108, W - 80, { size: 33, weight: 700, color: st.hand === 'left' ? THEME.accent2 : THEME.accent });
			p.para(st.hint, 40, y + 4, W - 80, { size: 25, color: THEME.dim });
		}
		if (this.msg) p.text(this.msg, 40, p.H - 150, { size: 25, color: THEME.gold, base: 'middle' });
		p.button(40, p.H - 112, 220, 70, 'Start over', () => this.startCalibration(), { size: 26 });
		p.button(W - 40 - 200, p.H - 112, 200, 70, 'Cancel', () => this.finishCalibration(false), { size: 26 });
	}

	// remember where each fingertip pad has been lately (the key is heard a moment after it goes down)
	_track(now) {
		for (const side of ['left', 'right']) {
			const h = this.app.rig.hand(side);
			const tr = this.trail[side];
			if (h) for (let i = 0; i < 5; i++) tr.push({ t: now, f: i, p: new THREE.Vector3(h.tipWorld[i].x, h.tipWorld[i].y - h.tipRadius[i] * 0.85, h.tipWorld[i].z) });
			while (tr.length && now - tr[0].t > 0.6) tr.shift();
		}
	}

	_capture(side) {
		// the finger that pressed the key is the one that came down the furthest just now;
		// use where it is at this moment (it is still holding the key down)
		const h = this.app.rig.hand(side); if (!h) return null;
		const tr = this.trail[side];
		let best = null, bestDrop = -1;
		for (let f = 1; f < 5; f++) { // thumbs are rarely used for this
			const cur = new THREE.Vector3(h.tipWorld[f].x, h.tipWorld[f].y - h.tipRadius[f] * 0.85, h.tipWorld[f].z);
			let hi = cur.y;
			for (const e of tr) if (e.f === f && e.p.distanceTo(cur) < 0.12 && e.p.y > hi) hi = e.p.y; // ignore tracking jumps
			const drop = hi - cur.y;
			if (drop > bestDrop) { bestDrop = drop; best = cur; }
		}
		return best;
	}

	_solve() {
		const P = this.points, piano = this.app.piano;
		const a = P[36], b = P[84], c = P[60];
		const d = new THREE.Vector3().subVectors(b, a); d.y = 0;
		const span = d.length(), want = keyCenterX(84) - keyCenterX(36);
		let S = span / want;
		if (!(S > 0.85 && S < 1.15)) return { error: S < 1 ? 'Those keys seemed too close together' : 'Those keys seemed too far apart' };
		S = Math.min(1.06, Math.max(0.94, S));
		const yaw = Math.atan2(-d.z, d.x);
		const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
		// each pressed point says where the keyboard origin must be; average them
		const FINGER_Z = -0.045; // fingertips usually press a white key ~4.5 cm in from its front edge
		const origin = new THREE.Vector3();
		let topY = 0;
		for (const [m, p] of [[36, a], [60, c], [84, b]]) {
			const local = new THREE.Vector3(keyCenterX(m) * S, 0, FINGER_Z * S).applyQuaternion(q);
			origin.add(new THREE.Vector3(p.x, 0, p.z).sub(local));
			topY += p.y + 0.008; // the key was pressed down ~8-10 mm when it sounded
		}
		origin.multiplyScalar(1 / 3); origin.y = topY / 3;
		const g = piano.group;
		g.position.copy(origin); g.quaternion.copy(q); g.scale.setScalar(S);
		return { ok: true };
	}

	_calibrate(now) {
		this._track(now);
		const st = this.steps[this.step];
		this.listener.expected = new Set([st.m]);
	}

	_calibHeard(m) {
		const st = this.steps[this.step];
		if (m !== st.m) return;
		const p = this._capture(st.hand);
		if (!p) { this.msg = `Couldn't see your ${st.hand} hand - try again`; this.panel.dirty = true; return; }
		this.points[st.m] = p;
		this.msg = '';
		this.app.audio.noteOn(st.m + 24, 0.25); setTimeout(() => this.app.audio.noteOff(st.m + 24), 200);
		this.app.listenerSuppress(0.5);
		this.step++;
		if (this.step >= this.steps.length) {
			const r = this._solve();
			if (r.error) { this.msg = r.error + ' - let\'s try again'; this.step = 0; this.points = {}; this.panel.dirty = true; return; }
			this.finishCalibration(true);
			return;
		}
		this.panel.dirty = true;
	}

	update(now, dt) {
		if (!this.active) return;
		if (this.calibrating) this._calibrate(now);
		else {
			const exp = this.app.player.expectedNotes(this._exp, MIC_LAG);
			if (this.checkC && !this.app.player.playing) exp.add(60);
			this.listener.expected = exp;
		}
		const mc = this.app.piano.keys.get(60);
		if (mc) mc.pulse = false;
		this.listener.update(this.app.audio.ctx ? this.app.audio.ctx.currentTime : now);
	}

	_heard(m, strength, expected) {
		if (this.calibrating) { if (expected) this._calibHeard(m); return; }
		if (!expected) return;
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
		if (this.checkC && !this.app.player.playing) return 'Play middle C to check the lights line up (Settings → Find piano to redo)';
		return null;
	}
}
