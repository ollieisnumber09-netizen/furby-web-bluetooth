// The 3D keyboard: real 88-key dimensions, keys that pivot like a real action,
// guide highlights, note-name labels, and the cabinet around the keys.
//
// Piano-local frame (metres): x runs left->right along the keyboard (0 = centre
// of the 88 keys), y is up (0 = top surface of the white keys), z points toward
// the player (0 = front edge of the white keys).

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { LOWEST, HIGHEST, isBlack, pitchClass, octaveOf, noteName } from './theory.js';

export const DIM = {
	whitePitch: 0.0235,     // 23.5 mm per white key (a real octave = 164.5 mm)
	whiteGap: 0.0011,
	whiteLen: 0.150,
	whiteThick: 0.022,
	blackLen: 0.095,
	blackTopW: 0.0094,
	blackBotW: 0.0128,
	blackRise: 0.0125,      // black key top sits 12.5 mm above the white keys
	blackThick: 0.022,
	travel: 0.010,          // 10 mm key dip at the front edge, like an acoustic piano
	pivotZ: -0.33,          // keys hinge well behind the visible part, inside the case
};

const OCT = 7 * DIM.whitePitch;
const WHITE_IN_OCT = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6];
// x of the left edge of A0 measured from C0's left edge is 5 white keys; the
// keyboard has 52 white keys so its centre is 26 white keys further.
const X_SHIFT = 5 * DIM.whitePitch + 26 * DIM.whitePitch;

// Black keys on real pianos are NOT centred between the white keys: at the back
// of the keyboard all 12 keys of an octave share the width equally. Using that
// rule puts C#/D# and F#/G#/A# exactly where a pianist expects them.
export function keyCenterX(midi) {
	const oct = octaveOf(midi), pc = pitchClass(midi);
	const c0 = (oct + 1) * OCT; // left edge of this octave's C (C-1 at 0)
	const raw = isBlack(midi)
		? c0 + (pc + 0.5) * (OCT / 12)
		: c0 + (WHITE_IN_OCT[pc] + 0.5) * DIM.whitePitch;
	return raw - X_SHIFT - OCT; // OCT: octave numbering starts at -1
}

export function keyWidth(midi) {
	return isBlack(midi) ? DIM.blackBotW : DIM.whitePitch;
}

export function keySurfaceY(midi) { return isBlack(midi) ? DIM.blackRise : 0; }

export const KEYBOARD_HALF = 26 * DIM.whitePitch; // 0.611 m

// Which key is under a point (piano-local x,z)? Black keys win where they exist.
// tol widens the hit box a little (used to keep a key held while the finger wobbles).
export function keyAt(x, z, tol = 0) {
	if (z > tol || z < -DIM.whiteLen - tol) return null;
	if (z < -(DIM.whiteLen - DIM.blackLen) + tol) {
		// in the black-key zone: check the nearest black keys
		const approx = whiteKeyAtX(x);
		if (approx != null) {
			for (const m of [approx - 1, approx + 1]) {
				if (m < LOWEST || m > HIGHEST || !isBlack(m)) continue;
				const cx = keyCenterX(m);
				if (Math.abs(x - cx) <= DIM.blackBotW / 2 + tol) return m;
			}
		}
	}
	return whiteKeyAtX(x, tol);
}

function whiteKeyAtX(x, tol = 0) {
	const leftEdge = -KEYBOARD_HALF;
	if (x < leftEdge - tol || x > -leftEdge + tol) return null;
	let wi = Math.floor((x - leftEdge) / DIM.whitePitch);
	wi = Math.max(0, Math.min(51, wi));
	return WHITE_MIDI[wi];
}

const WHITE_MIDI = [];
for (let m = LOWEST; m <= HIGHEST; m++) if (!isBlack(m)) WHITE_MIDI.push(m);

// ---------------------------------------------------------------------------

function blackKeyGeometry() {
	const L = DIM.blackLen, tw = DIM.blackTopW / 2, bw = DIM.blackBotW / 2;
	const yb = DIM.blackRise - DIM.blackThick, yt = DIM.blackRise;
	const zb = -DIM.whiteLen, zf = zb + L, zft = zf - 0.006; // sloped front face
	// 8 corners of a tapered block
	const v = [
		[-bw, yb, zb], [bw, yb, zb], [bw, yb, zf], [-bw, yb, zf],
		[-tw, yt, zb], [tw, yt, zb], [tw, yt, zft], [-tw, yt, zft],
	];
	const faces = [
		[4, 7, 6, 5], // top
		[3, 2, 6, 7], // front (sloped)
		[0, 3, 7, 4], // left
		[1, 5, 6, 2], // right
		[0, 4, 5, 1], // back
		[0, 1, 2, 3], // bottom
	];
	const pos = [], uv = [];
	for (const f of faces) {
		const [a, b, c, d] = f.map(i => v[i]);
		pos.push(...a, ...b, ...c, ...a, ...c, ...d);
		uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	g.computeVertexNormals();
	return g;
}

function labelTexture(text, { color = '#3a3a3a', bg = null, size = 128, bold = true } = {}) {
	const c = document.createElement('canvas');
	c.width = size; c.height = size;
	const g = c.getContext('2d');
	if (bg) { g.fillStyle = bg; g.beginPath(); g.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2); g.fill(); }
	g.fillStyle = color;
	g.textAlign = 'center'; g.textBaseline = 'middle';
	const fs = text.length > 2 ? size * 0.42 : size * 0.6;
	g.font = `${bold ? '700' : '500'} ${fs}px system-ui, sans-serif`;
	g.fillText(text, size / 2, size / 2 + size * 0.03);
	const t = new THREE.CanvasTexture(c);
	t.colorSpace = THREE.SRGBColorSpace;
	t.anisotropy = 4;
	return t;
}

export const HAND_COLORS = {
	R: new THREE.Color('#ff9a3c'), // warm orange for the right hand
	L: new THREE.Color('#3fa9ff'), // cool blue for the left hand
	good: new THREE.Color('#5dff8a'),
	bad: new THREE.Color('#ff3b4a'),
};

export class Piano {
	constructor() {
		this.group = new THREE.Group();          // placed in the room by the app
		this.group.name = 'piano';
		this.keys = new Map();                   // midi -> key record
		this.labelMode = 'c';                    // 'off' | 'c' | 'all'
		this._buildKeys();
		this._buildCase();
		this._buildLabels();
	}

	_buildKeys() {
		const whiteGeo = new RoundedBoxGeometry(DIM.whitePitch - DIM.whiteGap, DIM.whiteThick, DIM.whiteLen, 2, 0.0016);
		whiteGeo.translate(0, -DIM.whiteThick / 2, -DIM.whiteLen / 2);
		const blackGeo = blackKeyGeometry();

		const whiteBase = new THREE.MeshPhysicalMaterial({
			color: '#f3efe6', roughness: 0.32, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.25,
		});
		const blackBase = new THREE.MeshPhysicalMaterial({
			color: '#121214', roughness: 0.28, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.12,
		});

		this.keyRoot = new THREE.Group();
		this.group.add(this.keyRoot);

		for (let m = LOWEST; m <= HIGHEST; m++) {
			const black = isBlack(m);
			const pivot = new THREE.Group();
			pivot.position.set(keyCenterX(m), 0, DIM.pivotZ);
			const mat = (black ? blackBase : whiteBase).clone();
			mat.emissive = new THREE.Color(0, 0, 0);
			const mesh = new THREE.Mesh(black ? blackGeo : whiteGeo, mat);
			mesh.position.set(0, 0, -DIM.pivotZ); // key geometry is authored relative to the front edge
			mesh.userData.midi = m;
			pivot.add(mesh);
			this.keyRoot.add(pivot);
			this.keys.set(m, {
				midi: m, black, pivot, mesh, mat,
				baseColor: mat.color.clone(),
				depth: 0,          // current physical dip (m), from fingers or playback
				targetDepth: 0,
				guide: null,       // {color, strength}
				flash: 0, flashColor: null,
			});
		}
	}

	_buildCase() {
		const lacquer = new THREE.MeshPhysicalMaterial({ color: '#0b0b0d', roughness: 0.22, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.06 });
		const satin = new THREE.MeshStandardMaterial({ color: '#141417', roughness: 0.55, metalness: 0.1 });
		const felt = new THREE.MeshStandardMaterial({ color: '#7a0f1c', roughness: 1 });
		const half = KEYBOARD_HALF;
		const cheekW = 0.045;
		const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); this.case.add(m); return m; };
		this.case = new THREE.Group();
		this.group.add(this.case);

		// key bed under the keys
		add(new THREE.BoxGeometry(half * 2 + 0.004, 0.012, 0.20), satin, 0, -DIM.whiteThick - 0.008, -0.095);
		// front rail (key slip) below the key fronts
		add(new RoundedBoxGeometry(half * 2 + cheekW * 2, 0.034, 0.02, 2, 0.004), lacquer, 0, -DIM.whiteThick - 0.017, 0.004);
		// back block behind the keys (fallboard area)
		const back = add(new RoundedBoxGeometry(half * 2 + cheekW * 2, 0.085, 0.16, 3, 0.008), lacquer, 0, -0.012, -DIM.whiteLen - 0.081);
		back.name = 'backblock';
		// red key felt along the back of the keys
		add(new THREE.BoxGeometry(half * 2, 0.016, 0.004), felt, 0, 0.004, -DIM.whiteLen - 0.002);
		// end cheeks
		for (const s of [-1, 1]) {
			const ch = add(new RoundedBoxGeometry(cheekW, 0.07, 0.345, 3, 0.008), lacquer, s * (half + cheekW / 2 + 0.002), -0.02, -0.165);
			ch.userData.cheek = s;
		}
		// bottom shell
		add(new RoundedBoxGeometry(half * 2 + cheekW * 2, 0.03, 0.345, 2, 0.006), lacquer, 0, -0.058, -0.165);

		// little brass-style nameplate on the back block
		const c = document.createElement('canvas'); c.width = 1024; c.height = 96;
		const g = c.getContext('2d');
		g.fillStyle = '#d8b56a'; g.font = '600 54px Georgia, "Times New Roman", serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
		g.fillText('K E Y S T O N E', 512, 50);
		const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
		const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.0225), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
		plate.rotation.x = -Math.PI / 2;
		plate.position.set(0, 0.0315, -DIM.whiteLen - 0.07);
		this.case.add(plate);

		// stand (VR only: in mixed reality the piano sits on your real table)
		this.stand = new THREE.Group();
		const legMat = satin;
		for (const s of [-1, 1]) {
			const leg = new THREE.Mesh(new THREE.BoxGeometry(0.035, 1, 0.30), legMat);
			leg.position.set(s * (half - 0.02), -0.5, -0.17);
			this.stand.add(leg);
			const foot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.42), legMat);
			foot.position.set(s * (half - 0.02), -1, -0.17);
			foot.userData.foot = true;
			this.stand.add(foot);
		}
		const brace = new THREE.Mesh(new THREE.BoxGeometry(half * 2 - 0.04, 0.12, 0.02), legMat);
		brace.position.set(0, -0.5, -0.30);
		this.stand.add(brace);
		this.case.add(this.stand);
		this.standLegs = this.stand.children;
	}

	// Stretch the stand so its feet reach the floor. floorY is in piano-local y.
	fitStand(heightAboveFloor) {
		const top = -0.073;
		const len = Math.max(0.05, heightAboveFloor + top);
		for (const ch of this.stand.children) {
			if (ch.userData.foot) { ch.position.y = top - len + 0.015; continue; }
			if (ch.geometry.parameters.height === 1) { ch.scale.y = len; ch.position.y = top - len / 2; }
			else { ch.position.y = top - len * 0.55; }
		}
	}

	_buildLabels() {
		this.labelGroup = new THREE.Group();
		this.keyRoot.add(this.labelGroup);
		this.labels = new Map();
		const geo = new THREE.PlaneGeometry(0.016, 0.016);
		const cache = {};
		for (let m = LOWEST; m <= HIGHEST; m++) {
			if (isBlack(m)) continue;
			const name = noteName(m, { octave: false });
			const isC = name === 'C';
			const key = isC ? noteName(m) : name;
			if (!cache[key]) cache[key] = new THREE.MeshBasicMaterial({ map: labelTexture(isC ? noteName(m) : name, { color: m === 60 ? '#c2410c' : '#55524c' }), transparent: true, depthWrite: false });
			const lab = new THREE.Mesh(geo, cache[key]);
			lab.rotation.x = -Math.PI / 2;
			// labels ride on the key so they dip with it
			lab.position.set(0, 0.0004, -DIM.pivotZ - 0.022);
			lab.renderOrder = 2;
			this.keys.get(m).pivot.add(lab);
			this.labels.set(m, { mesh: lab, isC });
		}
		// "Middle C" tag
		const mc = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.0125), new THREE.MeshBasicMaterial({ map: wideLabel('Middle C', '#c2410c'), transparent: true, depthWrite: false }));
		mc.rotation.x = -Math.PI / 2;
		mc.position.set(0, 0.0004, -DIM.pivotZ - 0.042);
		this.keys.get(60).pivot.add(mc);
		this.middleCTag = mc;
		this.setLabelMode(this.labelMode);
	}

	// Glows laid on top of a REAL keyboard (passthrough mode).
	buildOverlay() {
		if (this.overlay) return;
		const c = document.createElement('canvas'); c.width = 64; c.height = 128;
		const g = c.getContext('2d');
		const img = g.createImageData(64, 128);
		for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x++) {
			const dx = Math.max(0, Math.abs(x - 31.5) - 18) / 14, dy = Math.max(0, Math.abs(y - 63.5) - 44) / 20;
			const a = Math.max(0, 1 - Math.hypot(dx, dy));
			const i = (y * 64 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = Math.round(255 * a * a);
		}
		g.putImageData(img, 0, 0);
		const tex = new THREE.CanvasTexture(c);
		this.overlay = new THREE.Group();
		this.overlay.visible = false;
		this.group.add(this.overlay);
		const wGeo = new THREE.PlaneGeometry(DIM.whitePitch * 1.0, 0.06); wGeo.rotateX(-Math.PI / 2);
		const bGeo = new THREE.PlaneGeometry(DIM.blackTopW * 1.25, 0.085); bGeo.rotateX(-Math.PI / 2);
		for (const key of this.keys.values()) {
			const mat = new THREE.MeshBasicMaterial({ map: tex, color: '#000000', transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, depthWrite: false });
			const m = new THREE.Mesh(key.black ? bGeo : wGeo, mat);
			m.position.set(keyCenterX(key.midi), key.black ? DIM.blackRise + 0.0012 : 0.0012, key.black ? -DIM.whiteLen + DIM.blackLen / 2 + 0.004 : -0.032);
			m.renderOrder = 6;
			this.overlay.add(m);
			key.glow = m;
		}
		this.overlayRange = [LOWEST, HIGHEST];
	}

	setRealMode(on) {
		this.realMode = on;
		this.buildOverlay();
		this.overlay.visible = on;
		for (const k of this.keys.values()) k.mesh.visible = !on;
		this.case.visible = !on;
	}

	setLabelMode(mode) {
		this.labelMode = mode;
		for (const { mesh, isC } of this.labels.values()) mesh.visible = mode === 'all' || (mode === 'c' && isC);
		this.middleCTag.visible = mode !== 'off';
	}

	// Called each frame. pressDepth: Map midi->depth (m) from fingers/playback.
	update(dt) {
		const k = 1 - Math.exp(-dt * 40);
		for (const key of this.keys.values()) {
			// keys go down instantly with the finger, come back up with a short spring
			if (key.targetDepth >= key.depth) key.depth = key.targetDepth;
			else key.depth += (key.targetDepth - key.depth) * k;
			const lever = -DIM.pivotZ - (key.black ? DIM.whiteLen - DIM.blackLen : 0);
			key.pivot.rotation.x = Math.atan2(key.depth, lever);

			// colour: guide tint + hit flash
			const col = key.mat.color, em = key.mat.emissive;
			col.copy(key.baseColor); em.setRGB(0, 0, 0);
			if (key.guide) {
				const s = key.guide.strength;
				col.lerp(key.guide.color, key.black ? s * 0.85 : s * 0.75);
				em.copy(key.guide.color).multiplyScalar(s * (key.black ? 0.45 : 0.25));
			}
			if (key.glow && this.realMode) {
				const inRange = key.midi >= this.overlayRange[0] && key.midi <= this.overlayRange[1];
				const gc = key.glow.material.color;
				gc.setRGB(0, 0, 0);
				if (inRange && key.guide) gc.copy(key.guide.color).multiplyScalar(0.25 + 1.1 * key.guide.strength);
				if (inRange && key.flash > 0) gc.lerp(key.flashColor, Math.min(1, key.flash));
				if (inRange && key.pulse) gc.setRGB(1, 1, 1).multiplyScalar(0.4 + 0.4 * Math.sin(performance.now() / 160));
				// unlit glows must not draw at all: in passthrough even black pixels write alpha
				key.glow.visible = gc.r + gc.g + gc.b > 0.02;
			}
			if (key.flash > 0) {
				col.lerp(key.flashColor, Math.min(1, key.flash) * 0.8);
				em.lerp(key.flashColor, Math.min(1, key.flash) * 0.5);
				key.flash = Math.max(0, key.flash - dt * 3);
			}
		}
	}

	flash(midi, color) {
		const key = this.keys.get(midi); if (!key) return;
		key.flash = 1.2; key.flashColor = color;
	}

	clearGuides() { for (const k of this.keys.values()) k.guide = null; }

	// world position of the middle of a key's top surface (for effects)
	keyTopWorld(midi, out = new THREE.Vector3()) {
		const key = this.keys.get(midi);
		out.set(keyCenterX(midi), keySurfaceY(midi) - key.depth * 0.6, key.black ? -DIM.whiteLen + DIM.blackLen * 0.5 : -0.045);
		return this.group.localToWorld(out);
	}
}

function wideLabel(text, color) {
	const c = document.createElement('canvas'); c.width = 256; c.height = 64;
	const g = c.getContext('2d');
	g.fillStyle = color; g.font = '700 38px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
	g.fillText(text, 128, 34);
	const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export { labelTexture, WHITE_MIDI };
