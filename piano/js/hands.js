// Hand tracking + controllers.
//  * Draws skinned hand meshes driven by the 25 WebXR hand joints, so the
//    virtual hands sit exactly on your real ones.
//  * Exposes fingertips (thumb..pinky = fingers 1..5, the numbering pianists use)
//    for pressing keys, pinch for grabbing, and pointer rays for menus.
//  * Controllers work too: each controller gets a small "mallet" tip.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { HAND_COLORS } from './piano.js';

export const JOINTS = [
	'wrist',
	'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
	'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
	'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
	'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
	'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];
const TIPS = ['thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'];
const DISTALS = ['thumb-phalanx-distal', 'index-finger-phalanx-distal', 'middle-finger-phalanx-distal', 'ring-finger-phalanx-distal', 'pinky-finger-phalanx-distal'];

export const SKIN_TONES = {
	light: '#f1c7a5', medium: '#d29a6d', tan: '#a8744b', deep: '#6b4430',
};

function makeHandMaterial(style, tone) {
	if (style === 'ghost') {
		const m = new THREE.MeshPhysicalMaterial({
			color: '#cfe8ff', roughness: 0.4, metalness: 0, transparent: true, opacity: 0.5,
			emissive: '#3a6d9a', emissiveIntensity: 0.25, depthWrite: true,
		});
		addRim(m, new THREE.Color('#9fd4ff'), 1.6);
		return m;
	}
	const m = new THREE.MeshPhysicalMaterial({
		color: SKIN_TONES[tone] || SKIN_TONES.light, roughness: 0.62, metalness: 0,
		sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffd9c7'),
	});
	addRim(m, new THREE.Color('#ffe3d3'), 0.35);
	return m;
}

// soft fresnel rim light so the hands read clearly against the room/passthrough
function addRim(mat, color, strength) {
	mat.onBeforeCompile = (shader) => {
		shader.uniforms.rimColor = { value: color };
		shader.uniforms.rimStrength = { value: strength };
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nuniform vec3 rimColor; uniform float rimStrength;')
			.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
				{ float rim = 1.0 - abs(dot(normalize(vViewPosition), normal));
				  totalEmissiveRadiance += rimColor * pow(rim, 3.0) * rimStrength; }`);
	};
	mat.customProgramCacheKey = () => 'rim' + strength;
}

function digitTexture(n, color) {
	const c = document.createElement('canvas'); c.width = 96; c.height = 96;
	const g = c.getContext('2d');
	g.fillStyle = color; g.beginPath(); g.arc(48, 48, 44, 0, Math.PI * 2); g.fill();
	g.lineWidth = 6; g.strokeStyle = 'rgba(255,255,255,0.9)'; g.stroke();
	g.fillStyle = '#fff'; g.font = '800 60px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
	g.fillText(String(n), 48, 52);
	const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

class TrackedHand {
	constructor(rig, index) {
		this.rig = rig;
		this.hand = rig.renderer.xr.getHand(index);
		this.handedness = null;
		this.connected = false;
		this.isHand = false;
		this.model = null;
		this.bones = [];
		this.view = new THREE.Group();   // rendered hand (may be lifted so it rests on keys)
		this.lift = 0;
		rig.scene.add(this.hand);
		rig.scene.add(this.view);
		this.hand.addEventListener('connected', (e) => {
			this.connected = true;
			this.isHand = !!e.data.hand;
			this.handedness = e.data.handedness;
			if (this.isHand) this._ensureModel();
		});
		this.hand.addEventListener('disconnected', () => { this.connected = false; this.isHand = false; });

		// fingertip markers (glow when a finger is "up next")
		this.tipMarkers = [];
		for (let f = 0; f < 5; f++) {
			const mk = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false }));
			mk.scale.setScalar(0.009); mk.visible = false; mk.renderOrder = 5;
			const badge = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
			badge.scale.setScalar(0.016); badge.position.y = 2.4; badge.renderOrder = 6; badge.visible = false;
			mk.add(badge);
			this.view.add(mk);
			this.tipMarkers.push({ mk, badge, on: 0 });
		}
		this.tipWorld = TIPS.map(() => new THREE.Vector3());
		this.tipRadius = [0.008, 0.008, 0.008, 0.008, 0.008];
		this.tipValid = false;
		this.pinching = false;
		this.pinchPoint = new THREE.Vector3();
	}

	_ensureModel() {
		if (this.model || !this.handedness) return;
		this.rig.loadHandAsset(this.handedness).then((gltf) => {
			if (this.model) return;
			const obj = skeletonClone(gltf.scene.children[0]);
			const mesh = obj.getObjectByProperty('type', 'SkinnedMesh');
			mesh.frustumCulled = false;
			mesh.material = this.rig.handMaterial;
			this.mesh = mesh;
			this.bones = JOINTS.map(n => { const b = obj.getObjectByName(n); if (b) b.jointName = n; return b; });
			this.model = obj;
			this.view.add(obj);
		});
	}

	update() {
		const joints = this.hand.joints;
		const ok = this.connected && this.isHand && joints && joints['index-finger-tip'] && joints['wrist']?.visible;
		this.tipValid = !!ok;
		this.view.visible = !!ok;
		if (this.model) this.model.visible = this.rig.handStyle !== 'hidden' && !this.rig.forceHidden;
		if (!ok) { for (const t of this.tipMarkers) t.mk.visible = false; return; }
		for (let i = 0; i < 5; i++) {
			const j = joints[TIPS[i]];
			j.getWorldPosition(this.tipWorld[i]);
			this.tipRadius[i] = j.jointRadius || 0.008;
		}
		if (this.model) {
			for (const b of this.bones) {
				if (!b) continue;
				const j = joints[b.jointName];
				if (j && j.visible) { b.position.copy(j.position); b.quaternion.copy(j.quaternion); }
			}
		}
		this.view.position.set(0, this.lift, 0);
		// pinch: thumb tip close to index tip
		const d = this.tipWorld[0].distanceTo(this.tipWorld[1]);
		if (!this.pinching && d < 0.016) this.pinching = true;
		else if (this.pinching && d > 0.032) this.pinching = false;
		this.pinchPoint.copy(this.tipWorld[0]).add(this.tipWorld[1]).multiplyScalar(0.5);

		for (let i = 0; i < 5; i++) {
			const t = this.tipMarkers[i];
			t.mk.position.copy(this.tipWorld[i]);
			t.mk.visible = t.on > 0.01;
			t.mk.material.opacity = 0.55 * t.on;
			t.badge.visible = t.on > 0.3;
		}
	}

	setFingerCue(finger, strength) {
		// finger 1..5, strength 0..1
		const t = this.tipMarkers[finger - 1];
		if (!t) return;
		if (strength > 0 && t.on === 0) {
			const col = this.handedness === 'left' ? HAND_COLORS.L : HAND_COLORS.R;
			t.mk.material.color.copy(col);
			const key = (this.handedness === 'left' ? 'L' : 'R') + finger;
			t.badge.material.map = this.rig.digitTex(key, finger, '#' + col.getHexString());
			t.badge.material.needsUpdate = true;
		}
		t.on = strength;
	}
}

class TrackedController {
	constructor(rig, index) {
		this.rig = rig;
		this.ray = rig.renderer.xr.getController(index);     // target ray (hands + controllers)
		this.grip = rig.renderer.xr.getControllerGrip(index);
		rig.scene.add(this.ray); rig.scene.add(this.grip);
		this.connected = false; this.isHand = false; this.handedness = null;
		this.selectEdge = false; this.selecting = false; this.squeezing = false;
		this.gamepad = null;
		this.ray.addEventListener('connected', (e) => {
			this.connected = true; this.isHand = !!e.data.hand; this.handedness = e.data.handedness; this.gamepad = e.data.gamepad || null;
			this.body.visible = !this.isHand;
		});
		this.ray.addEventListener('disconnected', () => { this.connected = false; this.body.visible = false; });
		this.ray.addEventListener('selectstart', () => { this.selecting = true; this.selectEdge = true; });
		this.ray.addEventListener('selectend', () => { this.selecting = false; });
		this.ray.addEventListener('squeezestart', () => { this.squeezing = true; });
		this.ray.addEventListener('squeezeend', () => { this.squeezing = false; });

		// a simple controller body with a soft "mallet" tip you can play keys with
		this.body = new THREE.Group(); this.body.visible = false;
		const handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.07, 6, 16), new THREE.MeshStandardMaterial({ color: '#2a2d33', roughness: 0.5 }));
		handle.rotation.x = Math.PI / 2 - 0.5; handle.position.set(0, -0.01, 0.03);
		this.body.add(handle);
		this.tip = new THREE.Mesh(new THREE.SphereGeometry(0.009, 16, 12), new THREE.MeshStandardMaterial({ color: '#f5f5f5', roughness: 0.3, emissive: '#333' }));
		this.tip.position.set(0, -0.045, -0.06);
		this.body.add(this.tip);
		this.grip.add(this.body);
		this.tipWorld = new THREE.Vector3();

		// pointer line + cursor
		const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
		this.line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7 }));
		this.line.visible = false;
		this.ray.add(this.line);
		this.cursor = new THREE.Mesh(new THREE.RingGeometry(0.005, 0.008, 24), new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true }));
		this.cursor.visible = false; this.cursor.renderOrder = 10;
		rig.scene.add(this.cursor);
	}

	update() {
		if (this.connected && !this.isHand) this.tip.getWorldPosition(this.tipWorld);
	}
}

export class InputRig {
	constructor(renderer, scene) {
		this.renderer = renderer; this.scene = scene;
		this.handStyle = 'natural';
		this.forceHidden = false; // real-piano mode: your real hands show in passthrough
		this.skinTone = 'light';
		this.handMaterial = makeHandMaterial(this.handStyle, this.skinTone);
		this.loader = new GLTFLoader().setPath('assets/hands/');
		this._assets = {};
		this._digits = {};
		this.hands = [new TrackedHand(this, 0), new TrackedHand(this, 1)];
		this.controllers = [new TrackedController(this, 0), new TrackedController(this, 1)];
	}

	loadHandAsset(handedness) {
		if (!this._assets[handedness]) this._assets[handedness] = this.loader.loadAsync(`${handedness}.glb`);
		return this._assets[handedness];
	}

	digitTex(key, n, color) {
		if (!this._digits[key]) this._digits[key] = digitTexture(n, color);
		return this._digits[key];
	}

	setHandStyle(style, tone = this.skinTone) {
		this.handStyle = style; this.skinTone = tone;
		const m = makeHandMaterial(style === 'hidden' ? 'natural' : style, tone);
		this.handMaterial.dispose();
		this.handMaterial = m;
		for (const h of this.hands) if (h.mesh) h.mesh.material = m;
	}

	hand(side) { return this.hands.find(h => h.tipValid && h.handedness === side); }

	update() {
		for (const h of this.hands) h.update();
		for (const c of this.controllers) c.update();
	}

	// Everything that can press a key this frame.
	fingers(out = []) {
		out.length = 0;
		for (const h of this.hands) {
			if (!h.tipValid) continue;
			const side = h.handedness === 'left' ? 'L' : 'R';
			for (let i = 0; i < 5; i++) out.push({ id: side + (i + 1), hand: side, finger: i + 1, pos: h.tipWorld[i], radius: h.tipRadius[i], owner: h });
		}
		for (const c of this.controllers) {
			if (!c.connected || c.isHand) continue;
			const side = c.handedness === 'left' ? 'L' : 'R';
			out.push({ id: side + 'c', hand: side, finger: 0, pos: c.tipWorld, radius: 0.009, owner: c });
		}
		return out;
	}
}
