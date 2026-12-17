import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Piano, DIM, KEYBOARD_HALF, keyCenterX, HAND_COLORS } from './piano.js';
import { PianoAudio } from './audio.js';
import { InputRig } from './hands.js';
import { KeyContacts } from './contacts.js';
import { Waterfall, HIGHWAY } from './waterfall.js';
import { Player } from './player.js';
import { Coach, store } from './coach.js';
import { PanelInput, Panel, THEME } from './ui.js';
import { importFile } from './song.js';
import { RealPiano } from './realpiano.js';

const SETTINGS_KEY = 'keystone-settings-v1';
const PLACE_KEY = 'keystone-placement-v1';
const TOUCH = { light: 0.003, normal: 0.004, firm: 0.0055 };
const FALL = { slow: 0.11, normal: 0.16, fast: 0.23 };

class App {
	constructor() {
		this.settings = Object.assign({ handStyle: 'natural', skinTone: 'light', labels: 'c', touch: 'normal', fall: 'normal', sustain: false }, store.get(SETTINGS_KEY, {}));
		this._lastT = null;
		this.mode = 'desktop';         // 'desktop' | 'vr' | 'ar'
		this.placing = false; this.placeMsg = '';
		this.showNudge = false;
		this.mouseKeys = new Set();
		this.kbKeys = new Map();
		this._initRenderer();
		this._initScene();
		this._initModules();
		this._initDesktopInput();
		this._initDom();
		this.renderer.setAnimationLoop((t, frame) => this.frame(t, frame));
	}

	_initRenderer() {
		const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
		r.setPixelRatio(Math.min(2, window.devicePixelRatio));
		r.setSize(window.innerWidth, window.innerHeight);
		r.outputColorSpace = THREE.SRGBColorSpace;
		r.toneMapping = THREE.ACESFilmicToneMapping;
		r.toneMappingExposure = 1.0;
		r.xr.enabled = true;
		r.xr.setReferenceSpaceType('local-floor');
		r.xr.setFoveation(0.5);
		document.getElementById('app').appendChild(r.domElement);
		window.addEventListener('resize', () => {
			this.camera.aspect = window.innerWidth / window.innerHeight; this.camera.updateProjectionMatrix();
			r.setSize(window.innerWidth, window.innerHeight);
		});
	}

	_initScene() {
		const scene = this.scene = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.02, 60);
		this.camTarget = new THREE.Vector3(0, 0.95, -0.42);
		this.camOrbit = { yaw: 0, pitch: 0.36, dist: 1.2 };
		this._placeDesktopCamera();

		const pmrem = new THREE.PMREMGenerator(this.renderer);
		scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
		scene.environmentIntensity = 0.55;

		scene.add(new THREE.HemisphereLight('#c9d6ff', '#3a2a22', 0.55));
		const key = new THREE.DirectionalLight('#fff1dc', 1.6);
		key.position.set(0.6, 2.6, 1.2);
		scene.add(key);
		const rim = new THREE.DirectionalLight('#9ec5ff', 0.5);
		rim.position.set(-1.5, 1.5, -2);
		scene.add(rim);

		this.room = new THREE.Group();
		scene.add(this.room);
		this._buildRoom();
	}

	_buildRoom() {
		// soft gradient sky dome
		const sky = new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), new THREE.ShaderMaterial({
			side: THREE.BackSide, depthWrite: false,
			uniforms: { top: { value: new THREE.Color('#0d1022') }, mid: { value: new THREE.Color('#2a2440') }, bottom: { value: new THREE.Color('#120e10') } },
			vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
			fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP;
				void main(){ float h = normalize(vP).y; vec3 c = h > 0.0 ? mix(mid, top, pow(h, 0.6)) : mix(mid, bottom, pow(-h, 0.4)); gl_FragColor = vec4(c,1.0);
#include <colorspace_fragment>
}`,
		}));
		this.room.add(sky);
		// warm wooden floor with a soft light pool
		const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
		const g = c.getContext('2d');
		g.fillStyle = '#3b2a1f'; g.fillRect(0, 0, 1024, 1024);
		for (let i = 0; i < 32; i++) {
			const y = i * 32; const shade = 40 + Math.random() * 18;
			g.fillStyle = `rgb(${shade + 22},${shade + 4},${shade - 10})`; g.fillRect(0, y + 1, 1024, 30);
			for (let k = 0; k < 40; k++) { g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(Math.random() * 1024, y + 1 + Math.random() * 30, 80 + Math.random() * 200, 1); }
			let x = (i % 3) * 170; while (x < 1024) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x, y, 2, 32); x += 340 + Math.random() * 200; }
		}
		const floorTex = new THREE.CanvasTexture(c); floorTex.colorSpace = THREE.SRGBColorSpace;
		floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(4, 4); floorTex.anisotropy = 8;
		const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.55, metalness: 0 }));
		floor.rotation.x = -Math.PI / 2;
		this.room.add(floor);
		// vignette so the room fades into the dark
		const vc = document.createElement('canvas'); vc.width = vc.height = 256;
		const vg = vc.getContext('2d');
		const grad = vg.createRadialGradient(128, 128, 20, 128, 128, 128);
		grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(0.35, 'rgba(0,0,0,0.1)'); grad.addColorStop(1, 'rgba(10,8,12,1)');
		vg.fillStyle = grad; vg.fillRect(0, 0, 256, 256);
		const vig = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(vc), transparent: true, depthWrite: false }));
		vig.rotation.x = -Math.PI / 2; vig.position.y = 0.002;
		this.room.add(vig);
		// rug under the piano
		const rc = document.createElement('canvas'); rc.width = 512; rc.height = 256;
		const rg = rc.getContext('2d');
		rg.fillStyle = '#5a1f2b'; rg.fillRect(0, 0, 512, 256);
		rg.strokeStyle = '#c9a35d'; rg.lineWidth = 6; rg.strokeRect(18, 18, 476, 220);
		rg.strokeStyle = 'rgba(201,163,93,0.5)'; rg.lineWidth = 2; rg.strokeRect(34, 34, 444, 188);
		for (let i = 0; i < 2000; i++) { rg.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; rg.fillRect(Math.random() * 512, Math.random() * 256, 2, 2); }
		const rugTex = new THREE.CanvasTexture(rc); rugTex.colorSpace = THREE.SRGBColorSpace;
		this.rug = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.6), new THREE.MeshStandardMaterial({ map: rugTex, roughness: 1 }));
		this.rug.rotation.x = -Math.PI / 2; this.rug.position.y = 0.004;
		this.room.add(this.rug);
	}

	_initModules() {
		this.piano = new Piano();
		this.scene.add(this.piano.group);
		this.piano.group.position.set(0, 0.78, -0.35);

		this.audio = new PianoAudio();
		this.audio.onProgress = (n, t) => this._setStatus(n < t ? `Loading piano sound… ${Math.round(100 * n / t)}%` : '');
		this.waterfall = new Waterfall(this.piano);
		this.waterfall.setVisible(false);
		this.contacts = new KeyContacts(this.piano);
		this.contacts.onNoteOn = (m, v, f) => this.userNoteOn(m, v, f);
		this.contacts.onNoteOff = (m) => this.userNoteOff(m);
		this.rig = new InputRig(this.renderer, this.scene);
		this.player = new Player({ piano: this.piano, audio: this.audio });
		this.player.onHit = (x, ok) => this._onHit(x, ok);
		this.player.onEnd = (r) => this.coach.onResult(r);
		this.player.onChange = () => this.coach?.dirty();

		this.coach = new Coach(this);
		const lib = this.coach.libPanel.mesh, co = this.coach.coachPanel.mesh, hud = this.coach.hud.mesh;
		lib.position.set(-0.93, 0.27, 0.02); lib.rotation.set(-0.12, 0.95, 0, 'YXZ');
		co.position.set(0.93, 0.27, 0.02); co.rotation.set(-0.12, -0.95, 0, 'YXZ');
		hud.position.set(0, HIGHWAY.y0 + HIGHWAY.height * Math.cos(HIGHWAY.tilt) + 0.05, HIGHWAY.z - HIGHWAY.height * Math.sin(HIGHWAY.tilt) - 0.01);
		hud.rotation.x = -HIGHWAY.tilt * 0.5;
		this.piano.group.add(lib, co, hud);

		// placement helper panel (floats in front of you while placing the piano)
		this.placePanel = new Panel({ width: 0.42, height: 0.2, pxPerM: 2200, draw: (p) => this._drawPlacePanel(p) });
		this.placePanel.setVisible(false);
		this.scene.add(this.placePanel.mesh);

		this.real = new RealPiano(this);
		this.panelInput = new PanelInput([...this.coach.panels, this.placePanel, this.real.panel]);
		this._buildHandles();
		this._buildSparkles();
		this._buildFlyNotes();
		this.applySettings();
		this.coach.init();
	}

	_buildHandles() {
		this.handles = [];
		const mat = new THREE.MeshPhysicalMaterial({ color: '#c9a35d', metalness: 0.9, roughness: 0.25, emissive: '#000000' });
		for (const s of [-1, 1]) {
			const h = new THREE.Mesh(new THREE.CapsuleGeometry(0.0075, 0.11, 6, 16), mat.clone());
			h.rotation.x = Math.PI / 2;
			h.position.set(s * (KEYBOARD_HALF + 0.0245), 0.023, -0.13);
			this.piano.group.add(h);
			this.handles.push(h);
		}
		this.grabs = new Map(); // grabber -> {handle, offset}
	}

	_buildSparkles() {
		const c = document.createElement('canvas'); c.width = c.height = 64;
		const g = c.getContext('2d');
		const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
		grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.25, 'rgba(255,255,255,0.6)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
		g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
		const tex = new THREE.CanvasTexture(c);
		this.sparkles = [];
		for (let i = 0; i < 60; i++) {
			const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
			s.visible = false; s.renderOrder = 9;
			this.scene.add(s);
			this.sparkles.push({ s, life: 0, vel: new THREE.Vector3() });
		}
		this._sparkI = 0;
	}

	_buildFlyNotes() {
		const c = document.createElement('canvas'); c.width = c.height = 128;
		const g = c.getContext('2d');
		g.shadowColor = '#fff'; g.shadowBlur = 18; g.fillStyle = '#fff';
		g.beginPath(); g.ellipse(48, 92, 20, 15, -0.45, 0, Math.PI * 2); g.fill();   // note head
		g.fillRect(64, 26, 7, 68);                                                     // stem
		g.beginPath(); g.moveTo(71, 26); g.quadraticCurveTo(100, 44, 92, 70); g.quadraticCurveTo(90, 50, 71, 46); g.fill(); // flag
		const tex = new THREE.CanvasTexture(c);
		this.flyNotes = [];
		for (let i = 0; i < 24; i++) {
			const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
			s.visible = false; s.renderOrder = 9;
			this.scene.add(s);
			this.flyNotes.push({ s, life: 0, base: new THREE.Vector3(), phase: 0 });
		}
		this._flyI = 0;
	}

	// A glowing note that floats up off the key you just played correctly.
	flyNote(midi, hand) {
		const f = this.flyNotes[this._flyI++ % this.flyNotes.length];
		this.piano.keyTopWorld(midi, f.base);
		f.up = new THREE.Vector3(0, 1, 0);
		f.s.material.color.copy(hand === 'L' ? HAND_COLORS.L : HAND_COLORS.R).lerp(new THREE.Color('#ffffff'), 0.25);
		f.life = f.max = 1.3; f.phase = Math.random() * 6;
		f.s.visible = true;
	}

	_updateFlyNotes(dt) {
		for (const f of this.flyNotes) {
			if (f.life <= 0) continue;
			f.life -= dt;
			if (f.life <= 0) { f.s.visible = false; continue; }
			const k = 1 - f.life / f.max; // 0 -> 1
			const rise = 0.38 * (1 - Math.pow(1 - k, 2));
			f.s.position.copy(f.base);
			f.s.position.y += 0.015 + rise;
			f.s.position.x += Math.sin(f.phase + k * 7) * 0.01;
			f.s.scale.setScalar(0.022 + 0.02 * Math.min(1, k * 3));
			f.s.material.opacity = Math.min(1, (1 - k) * 1.6) * Math.min(1, k * 8);
		}
	}

	toastXR(msg, secs = 3) { this.xrToast = { msg, until: (this._lastT || 0) + secs }; this.coach.dirty(); }
	listenerSuppress(secs) { const c = this.audio.ctx; if (c) this.real.listener.ignoreUntil = c.currentTime + secs; }

	_spark(midi, color) {
		const pos = this.piano.keyTopWorld(midi);
		const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.piano.group.quaternion);
		for (let i = 0; i < 7; i++) {
			const sp = this.sparkles[this._sparkI++ % this.sparkles.length];
			sp.s.position.copy(pos);
			sp.s.material.color.copy(color);
			sp.vel.set((Math.random() - 0.5) * 0.12, 0, (Math.random() - 0.5) * 0.12).addScaledVector(up, 0.12 + Math.random() * 0.18);
			sp.life = 0.5 + Math.random() * 0.3; sp.max = sp.life;
			sp.s.visible = true;
		}
	}

	_updateSparkles(dt) {
		for (const sp of this.sparkles) {
			if (sp.life <= 0) continue;
			sp.life -= dt;
			if (sp.life <= 0) { sp.s.visible = false; continue; }
			sp.s.position.addScaledVector(sp.vel, dt);
			sp.vel.multiplyScalar(1 - dt * 2.5);
			const k = sp.life / sp.max;
			sp.s.material.opacity = k;
			sp.s.scale.setScalar(0.006 + 0.012 * k);
		}
	}

	// ---------------------------------------------------------------- notes
	userNoteOn(m, vel = 0.7) {
		this.audio.noteOn(m, vel);
		this.player.userNoteOn(m);
	}
	userNoteOff(m) {
		this.audio.noteOff(m);
		this.player.userNoteOff(m);
	}
	_onHit(x, ok) {
		if (ok) { this._spark(x.m, x.h === 'L' ? HAND_COLORS.L : HAND_COLORS.R); this.flyNote(x.m, x.h); }
		else this.piano.flash(x.m, HAND_COLORS.bad);
	}

	onSongOpened(song) {
		this.waterfall.setVisible(!!song);
		this.piano.clearGuides();
		if (!song) this.setKeyLabels(this.settings.labels);
		this.coach.dirty();
	}

	setKeyLabels(mode) { this.piano.setLabelMode(mode); }

	// ------------------------------------------------------------- settings
	setSetting(k, v) {
		this.settings[k] = v;
		store.set(SETTINGS_KEY, this.settings);
		this.applySettings();
	}

	applySettings() {
		const s = this.settings;
		this.rig.setHandStyle(s.handStyle, s.skinTone);
		if (!this.coach.song) this.piano.setLabelMode(s.labels);
		this.contacts.triggerDepth = TOUCH[s.touch] || TOUCH.normal;
		this.contacts.releaseDepth = this.contacts.triggerDepth * 0.45;
		this.waterfall.speed = FALL[s.fall] || FALL.normal;
		this.audio.setSustain(!!s.sustain);
	}

	// ------------------------------------------------------------ placement
	savePlacement() {
		const g = this.piano.group;
		const yaw = new THREE.Euler().setFromQuaternion(g.quaternion, 'YXZ').y;
		store.set(PLACE_KEY, { p: g.position.toArray(), yaw });
		this._fitStand();
	}

	loadPlacement() {
		const s = store.get(PLACE_KEY, null);
		if (!s) return false;
		this.piano.group.position.fromArray(s.p);
		this.piano.group.rotation.set(0, s.yaw, 0);
		this._fitStand();
		return true;
	}

	_fitStand() { this.piano.fitStand(this.piano.group.position.y); }

	nudge(dx, dy, dz, rotDeg = 0) {
		const g = this.piano.group;
		const v = new THREE.Vector3(dx, dy, dz).applyQuaternion(g.quaternion);
		g.position.add(v);
		if (rotDeg) {
			// rotate around the keyboard centre
			const c = new THREE.Vector3(0, 0, -0.07).applyMatrix4(g.matrixWorld);
			g.rotateY(THREE.MathUtils.degToRad(rotDeg));
			g.updateMatrixWorld();
			const c2 = new THREE.Vector3(0, 0, -0.07).applyMatrix4(g.matrixWorld);
			g.position.add(c.sub(c2));
		}
		this.savePlacement();
	}

	// Put the piano in front of the viewer (used before placement / if nothing is saved)
	placeInFront() {
		const cam = this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
		const head = new THREE.Vector3(); cam.getWorldPosition(head);
		const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
		fwd.y = 0; if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1); fwd.normalize();
		const yaw = Math.atan2(-fwd.x, -fwd.z);
		const g = this.piano.group;
		g.rotation.set(0, yaw, 0);
		g.position.copy(head).addScaledVector(fwd, 0.42);
		g.position.y = Math.max(0.55, head.y - 0.45);
		// shift so middle C sits in front of you
		g.position.add(new THREE.Vector3(-keyCenterX(60), 0, 0).applyQuaternion(g.quaternion));
		this._fitStand();
	}

	startPlacement() {
		this.placing = true;
		this.placeHist = [];
		this.placeStart = this._lastT || 0;
		this.placeMsg = 'Rest both hands where you want the keys…';
		this.contacts.reset();
		// show the instruction panel in front of the face
		const cam = this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
		const head = new THREE.Vector3(); cam.getWorldPosition(head);
		const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
		fwd.y = 0; fwd.normalize();
		const p = this.placePanel.mesh;
		p.position.copy(head).addScaledVector(fwd, 0.55); p.position.y -= 0.05;
		p.lookAt(head.x, p.position.y, head.z);
		this.placePanel.setVisible(true);
		this.placeProgress = 0;
		this.placePanel.dirty = true;
		this.coach.dirty();
	}

	endPlacement(save) {
		this.placing = false;
		this.placePanel.setVisible(false);
		if (save) { this.savePlacement(); this.audio.chime(); }
		this.coach.dirty();
	}

	_drawPlacePanel(p) {
		p.text('Place your piano', 40, 78, { size: 46, weight: 800 });
		p.para('Rest your fingertips on your desk (or hold them in the air) where the keys should go, about shoulder-width apart, and hold still. The piano follows your hands and locks in.', 40, 100, p.W - 80, { size: 25, color: THEME.dim });
		const w = p.W - 80;
		p.g.fillStyle = 'rgba(255,255,255,0.1)'; p.g.fillRect(40, 300, w, 14);
		p.g.fillStyle = THEME.accent2; p.g.fillRect(40, 300, w * (this.placeProgress || 0), 14);
		p.text(this.placeMsg, 40, 350, { size: 26, color: THEME.text, base: 'middle' });
		p.button(40, p.H - 100, 260, 70, 'Keep it here', () => this.endPlacement(true), { size: 26 });
		p.button(p.W - 40 - 200, p.H - 100, 200, 70, 'Cancel', () => { this.loadPlacement(); this.endPlacement(false); }, { size: 26 });
	}

	_updatePlacement(now, dt) {
		const L = this.rig.hand('left'), R = this.rig.hand('right');
		if (!L || !R) {
			this.placeMsg = 'Show both hands to the headset…';
			this.placeHist = []; this.placeProgress = 0; this.placePanel.dirty = true;
			return;
		}
		const lm = L.tipWorld[2], rm = R.tipWorld[2];
		let pad = 0;
		for (const h of [L, R]) for (let i = 0; i < 5; i++) pad += h.tipWorld[i].y - h.tipRadius[i] * 0.85;
		pad /= 10;
		const span = lm.distanceTo(rm);
		this.placeHist.push({ t: now, l: lm.clone(), r: rm.clone() });
		while (this.placeHist.length && now - this.placeHist[0].t > 1.2) this.placeHist.shift();
		let still = true;
		for (const h of this.placeHist) if (h.l.distanceTo(lm) > 0.015 || h.r.distanceTo(rm) > 0.015) { still = false; break; }
		// only accept a "playing" pose: hands out in front, below the eyes, fingers
		// roughly level (not hanging at your sides)
		const head = new THREE.Vector3(); this.renderer.xr.getCamera().getWorldPosition(head);
		let pose = true;
		for (const h of [L, R]) {
			const wrist = h.hand.joints['wrist'].getWorldPosition(new THREE.Vector3());
			let ty = 0, tmin = 1e9, tmax = -1e9;
			for (let i = 1; i < 5; i++) { const y = h.tipWorld[i].y; ty += y / 4; tmin = Math.min(tmin, y); tmax = Math.max(tmax, y); }
			const flatEnough = wrist.y - ty < 0.09 && tmax - tmin < 0.06;
			const inFront = Math.hypot(h.tipWorld[2].x - head.x, h.tipWorld[2].z - head.z) > 0.15 && head.y - ty > 0.12;
			if (!flatEnough || !inFront) pose = false;
		}
		const ok = span > 0.12 && span < 1.0 && pose && now - this.placeStart > 0.8;
		const xdir = new THREE.Vector3().subVectors(rm, lm); xdir.y = 0; xdir.normalize();
		const yaw = Math.atan2(-xdir.z, xdir.x);
		const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
		const local = new THREE.Vector3((keyCenterX(52) + keyCenterX(64)) / 2, 0, -0.05);
		const target = new THREE.Vector3((lm.x + rm.x) / 2, pad + 0.006, (lm.z + rm.z) / 2);
		const pos = target.sub(local.applyQuaternion(q));
		// follow smoothly (only while the hands are in a playing pose)
		const g = this.piano.group;
		if (pose && span > 0.12 && span < 1.0) {
			const k = 1 - Math.exp(-dt * 10);
			g.position.lerp(pos, k);
			g.quaternion.slerp(q, k);
			this._fitStand();
		}
		const held = this.placeHist.length ? now - this.placeHist[0].t : 0;
		this.placeProgress = ok && still ? Math.min(1, held / 1.15) : 0;
		this.placeMsg = !pose ? 'Hold your hands out in front, like playing' : !ok ? 'Spread your hands about shoulder-width apart' : still ? 'Hold still…' : 'Rest your fingertips where the keys should be';
		this.placePanel.dirty = true;
		if (this.placeProgress >= 1) {
			g.position.copy(pos); g.quaternion.copy(q);
			this.endPlacement(true);
		}
	}

	// ---------------------------------------------------------- grab handles
	_updateGrabs() {
		const grabbers = [];
		for (const h of this.rig.hands) if (h.tipValid) grabbers.push({ id: h, on: h.pinching, p: h.pinchPoint });
		for (const c of this.rig.controllers) if (c.connected && !c.isHand) grabbers.push({ id: c, on: c.squeezing, p: c.grip.getWorldPosition(new THREE.Vector3()) });
		const g = this.piano.group;
		const hw = this.handles.map(h => h.getWorldPosition(new THREE.Vector3()));
		let changed = false;
		for (const gr of grabbers) {
			const st = this.grabs.get(gr.id);
			if (gr.on && !st && !gr.id._wasOn) {
				let best = -1, bd = 0.07;
				hw.forEach((p, i) => { const d = p.distanceTo(gr.p); if (d < bd) { bd = d; best = i; } });
				if (best >= 0) this.grabs.set(gr.id, { handle: best, start: gr.p.clone(), pos0: g.position.clone(), quat0: g.quaternion.clone() });
			} else if (!gr.on && st) { this.grabs.delete(gr.id); changed = true; }
		}
		for (const [id] of this.grabs) if (!grabbers.find(x => x.id === id)) this.grabs.delete(id);
		const active = [...this.grabs.entries()].map(([id, st]) => ({ st, p: grabbers.find(x => x.id === id).p }));
		if (active.length === 1) {
			const { st, p } = active[0];
			g.position.copy(st.pos0).add(p.clone().sub(st.start));
		} else if (active.length >= 2) {
			const [a, b] = active;
			const v0 = new THREE.Vector3().subVectors(b.st.start, a.st.start); v0.y = 0;
			const v1 = new THREE.Vector3().subVectors(b.p, a.p); v1.y = 0;
			const ang = Math.atan2(-v1.z, v1.x) - Math.atan2(-v0.z, v0.x);
			const qd = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
			const m0 = a.st.start.clone().add(b.st.start).multiplyScalar(0.5);
			const m1 = a.p.clone().add(b.p).multiplyScalar(0.5);
			g.quaternion.copy(qd).multiply(a.st.quat0);
			g.position.copy(a.st.pos0).sub(m0).applyQuaternion(qd).add(m1);
		}
		if (active.length) this._fitStand();
		if (changed && !this.grabs.size) this.savePlacement();
		// glow handles when a hand is near
		this.handles.forEach((h, i) => {
			let near = 1;
			for (const gr of grabbers) near = Math.min(near, gr.p.distanceTo(hw[i]) / 0.15);
			const grabbed = [...this.grabs.values()].some(s => s.handle === i);
			h.material.emissive.set(grabbed ? '#ffcf7a' : '#7a5a20').multiplyScalar(grabbed ? 0.8 : Math.max(0, 1 - near) * 0.9);
		});
		for (const gr of grabbers) gr.id._wasOn = gr.on;
	}

	// -------------------------------------------------------------- XR / DOM
	async enterXR(kind) {
		await this.audio.start();
		if (this.renderer.xr.isPresenting) return;
		if (kind === 'real') {
			// ask for the microphone BEFORE entering passthrough (the prompt can't show inside it)
			const ok = await this.real.startMic();
			if (!ok) { this._toast((this.real.micError || 'Microphone not available') + '. Allow the microphone and try again.', true); return; }
		}
		const sessionInit = { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking', 'bounded-floor', 'layers'] };
		let session;
		try {
			session = await navigator.xr.requestSession(kind === 'vr' ? 'immersive-vr' : 'immersive-ar', sessionInit);
		} catch (e) {
			this._toast('Could not start ' + (kind === 'vr' ? 'VR' : 'mixed reality') + ': ' + e.message, true);
			return;
		}
		this.mode = kind;
		this.room.visible = kind === 'vr';
		this.piano.stand.visible = kind === 'vr';
		this.scene.background = null;
		this.renderer.setClearAlpha(kind === 'vr' ? 1 : 0);
		session.addEventListener('end', () => {
			if (this.real.active) this.real.exit();
			this.mode = 'desktop'; this.room.visible = true; this.piano.stand.visible = true;
			this.renderer.setClearAlpha(1);
			this.contacts.reset(); this.audio.allOff();
			document.body.classList.remove('in-xr');
			this.piano.group.position.set(0, 0.78, -0.35); this.piano.group.rotation.set(0, 0, 0); this._fitStand();
		});
		await this.renderer.xr.setSession(session);
		document.body.classList.add('in-xr');
		this._needsPlace = true;
		const ref = this.renderer.xr.getReferenceSpace();
		ref?.addEventListener?.('reset', () => { this._needsPlace = true; });
	}

	_initDom() {
		const vrBtn = document.getElementById('enter-vr'), arBtn = document.getElementById('enter-ar');
		const xr = navigator.xr;
		const setUnsupported = (btn, txt) => { btn.disabled = true; btn.title = txt; btn.classList.add('off'); };
		if (!xr) {
			setUnsupported(vrBtn, 'WebXR not available'); setUnsupported(arBtn, 'WebXR not available');
			document.getElementById('no-xr').hidden = false;
		} else {
			xr.isSessionSupported('immersive-vr').then(ok => { if (!ok) setUnsupported(vrBtn, 'VR not supported here'); });
			xr.isSessionSupported('immersive-ar').then(ok => { if (!ok) setUnsupported(arBtn, 'Mixed reality not supported here'); });
		}
		vrBtn.addEventListener('click', () => this.enterXR('vr'));
		arBtn.addEventListener('click', () => this.enterXR('ar'));
		const realBtn = document.getElementById('enter-real');
		realBtn.addEventListener('click', () => this.enterXR('real'));
		if (xr) xr.isSessionSupported('immersive-ar').then(ok => { if (!ok) setUnsupported(realBtn, 'Passthrough not supported here'); });
		else setUnsupported(realBtn, 'WebXR not available');
		const file = document.getElementById('file');
		document.getElementById('add-song').addEventListener('click', () => file.click());
		file.addEventListener('change', async () => {
			for (const f of file.files) {
				try {
					const json = await importFile(f);
					if (!json.notes?.length && !json.parts) throw new Error('No notes found');
					this.coach.addUserSong(json);
					await this.coach.open('user:' + json.id);
					this._toast(`Added "${json.title}" - find it under My songs`);
				} catch (e) { this._toast('Could not import ' + f.name + ': ' + e.message, true); }
			}
			file.value = '';
		});
		document.getElementById('help-btn').addEventListener('click', () => { document.getElementById('help').hidden = false; });
		document.getElementById('help-close').addEventListener('click', () => { document.getElementById('help').hidden = true; });
		// any first click unlocks audio on desktop
		window.addEventListener('pointerdown', () => this.audio.start(), { once: true });
		window.addEventListener('keydown', () => this.audio.start(), { once: true });
	}

	_setStatus(s) { const el = document.getElementById('status'); if (el) el.textContent = s; }
	_toast(msg, bad) {
		const el = document.getElementById('toast'); el.textContent = msg; el.className = bad ? 'bad show' : 'show';
		clearTimeout(this._tt); this._tt = setTimeout(() => { el.className = ''; }, 4500);
	}

	// ------------------------------------------------------- desktop input
	_placeDesktopCamera() {
		const o = this.camOrbit, t = this.camTarget;
		this.camera.position.set(t.x + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist, t.y + Math.sin(o.pitch) * o.dist, t.z + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist);
		this.camera.lookAt(t);
	}

	_initDesktopInput() {
		const el = this.renderer.domElement;
		const ray = new THREE.Raycaster();
		const ndc = new THREE.Vector2();
		const setNdc = (e) => { ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1); ray.setFromCamera(ndc, this.camera); };
		let drag = null;
		this._mouseRay = null;
		el.addEventListener('pointermove', (e) => {
			setNdc(e);
			this._mouseRay = { origin: ray.ray.origin.clone(), dir: ray.ray.direction.clone(), select: false };
			if (drag) {
				this.camOrbit.yaw -= (e.clientX - drag.x) * 0.004; this.camOrbit.pitch = Math.min(1.3, Math.max(0.05, this.camOrbit.pitch + (e.clientY - drag.y) * 0.004));
				drag.x = e.clientX; drag.y = e.clientY; this._placeDesktopCamera();
			}
		});
		el.addEventListener('pointerdown', (e) => {
			if (this.renderer.xr.isPresenting) return;
			setNdc(e);
			const hitPanel = ray.intersectObjects(this.panelInput.meshes(), false)[0];
			if (hitPanel) { this._mouseRay = { origin: ray.ray.origin.clone(), dir: ray.ray.direction.clone(), select: true }; return; }
			const keyMeshes = [...this.piano.keys.values()].map(k => k.mesh);
			const hit = ray.intersectObjects(keyMeshes, false)[0];
			if (hit) {
				const m = hit.object.userData.midi;
				this.mouseKeys.add(m); this._mouseKey = m;
				this.userNoteOn(m, 0.7);
				el.setPointerCapture(e.pointerId);
				return;
			}
			drag = { x: e.clientX, y: e.clientY };
		});
		el.addEventListener('pointerup', () => {
			drag = null;
			if (this._mouseKey != null) { this.userNoteOff(this._mouseKey); this.mouseKeys.delete(this._mouseKey); this._mouseKey = null; }
		});
		el.addEventListener('wheel', (e) => { this.camOrbit.dist = Math.min(3, Math.max(0.4, this.camOrbit.dist * (1 + e.deltaY * 0.001))); this._placeDesktopCamera(); }, { passive: true });

		// computer keyboard: two rows like a piano (A = middle C)
		const map = { a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67, y: 68, h: 69, u: 70, j: 71, k: 72, o: 73, l: 74, p: 75, ';': 76, z: 48, x: 50, c: 52, v: 53, b: 55, n: 57, m: 59 };
		window.addEventListener('keydown', (e) => {
			if (e.repeat || e.target.tagName === 'INPUT') return;
			if (e.key === ' ') { this.coach.startStop(); e.preventDefault(); return; }
			const m = map[e.key.toLowerCase()];
			if (m != null && !this.kbKeys.has(e.key)) { this.kbKeys.set(e.key, m); this.userNoteOn(m, 0.7); }
		});
		window.addEventListener('keyup', (e) => {
			const m = this.kbKeys.get(e.key);
			if (m != null) { this.kbKeys.delete(e.key); this.userNoteOff(m); }
		});
	}

	// ------------------------------------------------------------- frame
	frame(t, xrFrame) {
		const now = t / 1000;
		const dt = this._lastT == null ? 0.016 : Math.min(0.05, Math.max(0, now - this._lastT));
		this._lastT = now;
		const xrOn = this.renderer.xr.isPresenting;

		if (xrOn && this._needsPlace) {
			const cam = this.renderer.xr.getCamera();
			const p = new THREE.Vector3(); cam.getWorldPosition(p);
			if (p.lengthSq() > 0) {
				this._needsPlace = false;
				if (this.mode === 'real') { this.placeInFront(); this.real.enter(); }
				else {
					const had = this.loadPlacement();
					if (!had) { this.placeInFront(); this.startPlacement(); }
				}
			}
		}

		this.rig.update();
		const fingers = this.rig.fingers(this._fingers || (this._fingers = []));
		this.piano.group.updateMatrixWorld(true);

		if (this.placing) this._updatePlacement(now, dt);
		else if (!this.real.active) this._updateGrabs();
		this.piano.group.updateMatrixWorld(true);

		// panels: poke with index fingers, point with rays / mouse
		this.panelInput.begin();
		const tips = fingers.filter(f => f.finger === 2 || f.finger === 0);
		this.panelInput.updatePoke(tips, now);
		const rays = [];
		for (const c of this.rig.controllers) {
			if (!c.connected) { c.line.visible = false; c.cursor.visible = false; continue; }
			const origin = c.ray.getWorldPosition(new THREE.Vector3());
			const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(c.ray.getWorldQuaternion(new THREE.Quaternion()));
			rays.push({ origin, dir, select: c.selectEdge, c });
			c.selectEdge = false;
		}
		const hits = this.panelInput.updateRays(rays, now);
		rays.forEach((r, i) => {
			const hit = hits[i], c = r.c;
			// hand rays only show when pointing at a menu from a distance
			const show = !!hit && (!c.isHand || hit.distance > 0.18);
			c.line.visible = show; c.cursor.visible = show;
			if (show) { c.line.scale.z = hit.distance; c.cursor.position.copy(hit.point); c.cursor.quaternion.copy(hit.object.getWorldQuaternion(new THREE.Quaternion())); }
		});
		if (!xrOn && this._mouseRay) { this.panelInput.updateRays([this._mouseRay], now); this._mouseRay.select = false; }
		this.panelInput.end();

		// keys
		const depth = this.placing || this.real.active ? new Map() : this.contacts.update(fingers, now);
		for (const [m, key] of this.piano.keys) {
			let d = depth.get(m) || 0;
			if (this.player.autoDepth.has(m)) d = Math.max(d, this.player.autoDepth.get(m));
			if (this.mouseKeys.has(m)) d = DIM.travel;
			for (const v of this.kbKeys.values()) if (v === m) d = DIM.travel;
			key.targetDepth = d;
		}
		// let the rendered hands rest on the keys instead of sinking through them
		for (const h of this.rig.hands) {
			const side = h.handedness === 'left' ? 'L' : 'R';
			const target = Math.min(0.025, this.contacts.maxPenetration[side] || 0);
			h.lift += (target - h.lift) * Math.min(1, dt * 18);
		}

		this.player.update(dt);
		this.real.update(now, dt);
		// fingertip cues
		const cue = { L: [0, 0, 0, 0, 0, 0], R: [0, 0, 0, 0, 0, 0] };
		for (const c of this.player.cues || []) cue[c.h][c.f] = Math.max(cue[c.h][c.f], c.s);
		for (const h of this.rig.hands) {
			if (!h.handedness) continue;
			const arr = cue[h.handedness === 'left' ? 'L' : 'R'];
			for (let f = 1; f <= 5; f++) h.setFingerCue(f, arr[f]);
		}
		if (this.coach.song) this.waterfall.update(this.player.displayNotes(), this.player.nowSeconds, this.player.displayBars());

		this.piano.update(dt);
		this._updateSparkles(dt);
		this._updateFlyNotes(dt);
		this._hudT = (this._hudT || 0) + dt;
		if (this._hudT > 0.12) { this._hudT = 0; this.coach.hud.dirty = true; }
		for (const p of this.panelInput.panels) p.update(now);

		this.renderer.render(this.scene, this.camera);
	}
}

window.app = new App();
