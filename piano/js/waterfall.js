// Falling notes: rounded, glowing bars that fall down a lane behind each key
// and land on the "now" line just behind the keys. Each bar shows the finger
// number to use. Right hand = orange, left hand = blue (darker on black keys).

import * as THREE from 'three';
import { keyCenterX, DIM, KEYBOARD_HALF, HAND_COLORS } from './piano.js';
import { isBlack, LOWEST, HIGHEST, pitchClass } from './theory.js';

const MAX = 400;
export const HIGHWAY = { z: -0.205, y0: 0.036, height: 0.52, tilt: 0.16 };

const noteVS = /* glsl */`
attribute vec3 aColor; attribute vec2 aSize; attribute float aState;
varying vec2 vUv; varying vec2 vSize; varying vec3 vColor; varying float vState;
void main() {
	vUv = uv; vSize = aSize; vColor = aColor; vState = aState;
	vec3 p = position * vec3(aSize, 1.0);
	gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
}`;
const noteFS = /* glsl */`
varying vec2 vUv; varying vec2 vSize; varying vec3 vColor; varying float vState;
uniform float uOpacity;
float sdRound(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void main() {
	vec2 p = (vUv - 0.5) * vSize;
	float r = min(0.0045, min(vSize.x, vSize.y) * 0.45);
	float d = sdRound(p, vSize * 0.5, r);
	if (d > 0.0) discard;
	float edge = smoothstep(-0.0016, 0.0, d);
	vec3 col = vColor;
	// soft vertical sheen + bright rim
	col *= 0.78 + 0.35 * vUv.y;
	col = mix(col, vec3(1.0), edge * 0.55);
	float a = uOpacity;
	if (vState > 1.5) { col = mix(col, vec3(1.0), 0.35); }           // active: touching the line
	if (vState > 2.5) { col = mix(vec3(0.42, 1.0, 0.6), vec3(1.0), edge * 0.5); } // played correctly
	if (vState > 3.5) { col = vec3(0.35); a *= 0.55; }                // missed
	if (vState < 0.5) { a *= 0.28; }                                   // other hand (auto-played / muted)
	gl_FragColor = vec4(col, a);
	#include <colorspace_fragment>
}`;

export class Waterfall {
	constructor(piano) {
		this.piano = piano;
		this.group = new THREE.Group();
		this.group.position.set(0, HIGHWAY.y0, HIGHWAY.z);
		this.group.rotation.x = -HIGHWAY.tilt; // lean back a little for comfortable reading
		piano.group.add(this.group);
		this.speed = 0.16; // metres per second of music
		this._buildBackdrop();

		const geo = new THREE.PlaneGeometry(1, 1);
		geo.translate(0, 0.5, 0); // origin at the bottom edge (note start)
		this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
		this.aSize = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2);
		this.aState = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
		geo.setAttribute('aColor', this.aColor); geo.setAttribute('aSize', this.aSize); geo.setAttribute('aState', this.aState);
		this.mat = new THREE.ShaderMaterial({ vertexShader: noteVS, fragmentShader: noteFS, transparent: true, depthWrite: false, uniforms: { uOpacity: { value: 0.95 } } });
		this.mesh = new THREE.InstancedMesh(geo, this.mat, MAX);
		this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.renderOrder = 3;
		this.group.add(this.mesh);

		// finger-number badges
		const atlas = document.createElement('canvas'); atlas.width = 640; atlas.height = 128;
		const g = atlas.getContext('2d');
		g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 96px system-ui, sans-serif';
		for (let i = 0; i < 5; i++) { g.lineWidth = 14; g.strokeStyle = 'rgba(0,0,0,0.55)'; g.strokeText(String(i + 1), i * 128 + 64, 70); g.fillStyle = '#fff'; g.fillText(String(i + 1), i * 128 + 64, 70); }
		const tex = new THREE.CanvasTexture(atlas); tex.colorSpace = THREE.SRGBColorSpace;
		const dgeo = new THREE.PlaneGeometry(1, 1);
		this.aDigit = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
		dgeo.setAttribute('aDigit', this.aDigit);
		this.dmat = new THREE.ShaderMaterial({
			transparent: true, depthWrite: false, uniforms: { map: { value: tex } },
			vertexShader: `attribute float aDigit; varying vec2 vUv; void main(){ vUv = vec2((uv.x + aDigit) / 5.0, uv.y); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.0); }`,
			fragmentShader: `uniform sampler2D map; varying vec2 vUv; void main(){ vec4 c = texture2D(map, vUv); if (c.a < 0.05) discard; gl_FragColor = c;
#include <colorspace_fragment>
}`,
		});
		this.digits = new THREE.InstancedMesh(dgeo, this.dmat, MAX);
		this.digits.frustumCulled = false; this.digits.count = 0; this.digits.renderOrder = 4;
		this.group.add(this.digits);

		this.barLabels = [];
		this._m = new THREE.Matrix4();
		this._c = new THREE.Color();
	}

	_buildBackdrop() {
		const w = KEYBOARD_HALF * 2, h = HIGHWAY.height;
		// dark glass panel
		const c = document.createElement('canvas'); c.width = 8; c.height = 256;
		const g = c.getContext('2d');
		const grad = g.createLinearGradient(0, 0, 0, 256);
		grad.addColorStop(0, 'rgba(10,12,20,0)'); grad.addColorStop(0.25, 'rgba(10,12,20,0.55)'); grad.addColorStop(1, 'rgba(10,12,20,0.8)');
		g.fillStyle = grad; g.fillRect(0, 0, 8, 256);
		const tex = new THREE.CanvasTexture(c);
		this.backdropMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
		const back = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.backdropMat);
		back.position.set(0, h / 2, -0.002); back.renderOrder = 1;
		this.group.add(back);
		this.backdrop = back;

		// lane lines at every B|C (strong) and E|F (faint) boundary, like a real keyboard's groups
		const pts = [], cols = [];
		for (let m = LOWEST; m <= HIGHEST; m++) {
			const pc = pitchClass(m);
			if (pc !== 0 && pc !== 5) continue;
			const x = keyCenterX(m) - DIM.whitePitch / 2;
			const a = pc === 0 ? 0.35 : 0.14;
			pts.push(x, 0, -0.001, x, h, -0.001);
			cols.push(a, a, a, 0, 0, 0);
		}
		const lg = new THREE.BufferGeometry();
		lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
		lg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
		this.lanes = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
		this.lanes.renderOrder = 2;
		this.group.add(this.lanes);

		// glowing "now" line
		const lc = document.createElement('canvas'); lc.width = 4; lc.height = 64;
		const lg2 = lc.getContext('2d');
		const gr = lg2.createLinearGradient(0, 0, 0, 64);
		gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,240,210,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
		lg2.fillStyle = gr; lg2.fillRect(0, 0, 4, 64);
		const line = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.008), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(lc), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
		line.position.set(0, 0.0, 0.001); line.renderOrder = 5;
		this.group.add(line);
		this.nowLine = line;

		// bar lines (pooled)
		this.barLines = [];
		const bmat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.1, depthWrite: false });
		for (let i = 0; i < 12; i++) {
			const b = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.0012), bmat);
			b.visible = false; b.renderOrder = 2; this.group.add(b); this.barLines.push(b);
		}
		this.barText = [];
		for (let i = 0; i < 12; i++) {
			const cv = document.createElement('canvas'); cv.width = 128; cv.height = 64;
			const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
			const s = new THREE.Mesh(new THREE.PlaneGeometry(0.04, 0.02), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
			s.userData = { cv, t, n: null }; s.visible = false; s.renderOrder = 3;
			this.group.add(s); this.barText.push(s);
		}
	}

	setVisible(v) { this.group.visible = v; }

	// notes: [{ts, te, m, h, f, state}] (seconds), now: seconds,
	// bars: [{t (seconds), n (bar number)}]
	update(notes, now, bars = []) {
		const H = HIGHWAY.height, sp = this.speed;
		let i = 0, di = 0;
		for (const n of notes) {
			if (i >= MAX) break;
			const y0 = (n.ts - now) * sp;
			const y1 = (n.te - now) * sp;
			if (y0 > H || y1 < -0.004) continue;
			const yb = Math.max(0, y0), yt = Math.min(H, y1 - 0.0015);
			if (yt <= yb) continue;
			const black = isBlack(n.m);
			const w = black ? 0.0105 : 0.019;
			this._m.makeTranslation(keyCenterX(n.m), yb, 0.0005 + (black ? 0.0005 : 0));
			this.mesh.setMatrixAt(i, this._m);
			const col = this._c.copy(n.h === 'L' ? HAND_COLORS.L : HAND_COLORS.R);
			if (black) col.multiplyScalar(0.72);
			this.aColor.setXYZ(i, col.r, col.g, col.b);
			this.aSize.setXY(i, w, yt - yb);
			this.aState.setX(i, n.state);
			i++;
			if (n.f && n.state > 0.5 && n.state < 3.5 && yt - yb > 0.012 && di < MAX) {
				const s = 0.0125;
				this._m.makeScale(s, s, 1).setPosition(keyCenterX(n.m), yb + s * 0.62, 0.002);
				this.digits.setMatrixAt(di, this._m);
				this.aDigit.setX(di, n.f - 1);
				di++;
			}
		}
		this.mesh.count = i; this.digits.count = di;
		this.mesh.instanceMatrix.needsUpdate = true; this.digits.instanceMatrix.needsUpdate = true;
		this.aColor.needsUpdate = true; this.aSize.needsUpdate = true; this.aState.needsUpdate = true; this.aDigit.needsUpdate = true;

		let bi = 0;
		for (const b of bars) {
			const y = (b.t - now) * sp;
			if (y < 0 || y > H - 0.01 || bi >= this.barLines.length) continue;
			const line = this.barLines[bi], lab = this.barText[bi];
			line.visible = true; line.position.set(0, y, 0);
			lab.visible = true; lab.position.set(-KEYBOARD_HALF - 0.025, y + 0.006, 0);
			if (lab.userData.n !== b.n) {
				const { cv, t } = lab.userData; const g = cv.getContext('2d');
				g.clearRect(0, 0, 128, 64); g.fillStyle = 'rgba(255,255,255,0.75)'; g.font = '600 34px system-ui, sans-serif'; g.textAlign = 'right'; g.textBaseline = 'middle';
				g.fillText(String(b.n), 120, 32); t.needsUpdate = true; lab.userData.n = b.n;
			}
			bi++;
		}
		for (; bi < this.barLines.length; bi++) { this.barLines[bi].visible = false; this.barText[bi].visible = false; }
	}
}
