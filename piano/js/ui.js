// Floating 3D menu panels drawn on a canvas. You can poke the buttons with a
// fingertip, point + pinch from a distance, use a controller trigger, or click
// with a mouse on a desktop browser.

import * as THREE from 'three';

export const THEME = {
	bg: 'rgba(16,18,28,0.92)', bg2: 'rgba(255,255,255,0.06)', line: 'rgba(255,255,255,0.12)',
	text: '#f2f0ea', dim: '#a9adbb', faint: '#6d7283',
	accent: '#ff9a3c', accent2: '#3fa9ff', good: '#5ddc8a', bad: '#ff5a64', gold: '#f2c45a',
	font: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
};

export class Panel {
	constructor({ width = 0.5, height = 0.4, pxPerM = 2000, draw }) {
		this.w = width; this.h = height;
		this.canvas = document.createElement('canvas');
		this.canvas.width = Math.round(width * pxPerM); this.canvas.height = Math.round(height * pxPerM);
		this.g = this.canvas.getContext('2d');
		this.scale = pxPerM / 2000; // drawing units: 2000 per metre
		this.tex = new THREE.CanvasTexture(this.canvas);
		this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
		this.tex.generateMipmaps = true; this.tex.minFilter = THREE.LinearMipmapLinearFilter;
		this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false }));
		this.mesh.renderOrder = 8;
		this.mesh.userData.panel = this;
		this.drawFn = draw;
		this.regions = [];
		this.hover = null;
		this.pressed = null; this.pressedT = 0;
		this.dirty = true;
		this.visible = true;
	}

	get W() { return this.canvas.width / this.scale; }
	get H() { return this.canvas.height / this.scale; }

	setVisible(v) { this.visible = v; this.mesh.visible = v; }

	redraw() {
		const g = this.g;
		g.setTransform(this.scale, 0, 0, this.scale, 0, 0);
		g.clearRect(0, 0, this.W, this.H);
		this.regions = [];
		roundRect(g, 4, 4, this.W - 8, this.H - 8, 34);
		g.fillStyle = THEME.bg; g.fill();
		g.lineWidth = 3; g.strokeStyle = THEME.line; g.stroke();
		this.drawFn(this);
		this.tex.needsUpdate = true;
		this.dirty = false;
	}

	update(now) {
		if (this.pressed && now - this.pressedT > 0.18) { this.pressed = null; this.dirty = true; }
		if (this.dirty && this.visible) this.redraw();
	}

	// ---- drawing helpers (units: 2000 per metre, origin top-left) ----
	text(str, x, y, { size = 34, color = THEME.text, weight = 500, align = 'left', base = 'alphabetic', font = THEME.font } = {}) {
		const g = this.g;
		g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = base;
		g.fillText(str, x, y);
	}

	// wrapped paragraph; returns the y after the last line
	para(str, x, y, w, { size = 32, color = THEME.text, lh = 1.32, weight = 400, maxLines = 99 } = {}) {
		const g = this.g;
		g.font = `${weight} ${size}px ${THEME.font}`; g.fillStyle = color; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
		let lines = 0;
		for (const paraText of String(str).split('\n')) {
			const words = paraText.split(' ');
			let line = '';
			for (const word of words) {
				const test = line ? line + ' ' + word : word;
				if (g.measureText(test).width > w && line) {
					if (lines < maxLines) g.fillText(line, x, y + size);
					y += size * lh; lines++; line = word;
				} else line = test;
			}
			if (lines < maxLines) g.fillText(line, x, y + size);
			y += size * lh; lines++;
			y += size * 0.25;
		}
		return y;
	}

	button(x, y, w, h, label, onClick, { active = false, color = null, size = 30, disabled = false, sub = null, align = 'center', icon = null, weight = 600, tone = null } = {}) {
		const g = this.g;
		const id = label + '@' + Math.round(x) + ',' + Math.round(y);
		const hov = this.hover === id, prs = this.pressed === id;
		roundRect(g, x, y, w, h, Math.min(22, h / 2.4));
		let fill = active ? (color || THEME.accent) : (tone || THEME.bg2);
		if (hov && !active && !disabled) fill = 'rgba(255,255,255,0.16)';
		if (prs) fill = 'rgba(255,255,255,0.35)';
		g.fillStyle = fill; g.fill();
		g.lineWidth = 2.5; g.strokeStyle = active ? 'rgba(255,255,255,0.5)' : hov ? 'rgba(255,255,255,0.45)' : THEME.line; g.stroke();
		const tc = disabled ? THEME.faint : active ? '#1a1206' : THEME.text;
		const cy = sub ? y + h * 0.37 : y + h / 2;
		const tx = align === 'left' ? x + 24 : x + w / 2;
		this.text(label, tx, cy + 1, { size, color: tc, weight, align, base: 'middle' });
		if (sub) this.text(sub, tx, y + h * 0.77, { size: size * 0.68, color: active ? '#3a2a10' : THEME.dim, align, base: 'middle' });
		if (!disabled && onClick) this.regions.push({ id, x, y, w, h, onClick });
	}

	chip(x, y, label, { color = THEME.bg2, text = THEME.text, size = 24 } = {}) {
		const g = this.g;
		g.font = `600 ${size}px ${THEME.font}`;
		const w = g.measureText(label).width + size * 1.1, h = size * 1.6;
		roundRect(g, x, y, w, h, h / 2); g.fillStyle = color; g.fill();
		this.text(label, x + w / 2, y + h / 2 + 1, { size, color: text, weight: 600, align: 'center', base: 'middle' });
		return w;
	}

	stars(x, y, n, size = 26, max = 3) {
		for (let i = 0; i < max; i++) this.text('★', x + i * size * 1.05, y, { size, color: i < n ? THEME.gold : 'rgba(255,255,255,0.18)', base: 'middle' });
	}

	rule(y, x0 = 40, x1 = null) {
		const g = this.g; g.fillStyle = THEME.line; g.fillRect(x0, y, (x1 ?? this.W - 40) - x0, 2);
	}

	// ---- interaction ----
	regionAt(u, v) {
		const x = u * this.W, y = (1 - v) * this.H;
		for (let i = this.regions.length - 1; i >= 0; i--) {
			const r = this.regions[i];
			if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r;
		}
		return null;
	}

	setHover(id) { if (this.hover !== id) { this.hover = id; this.dirty = true; } }

	click(r, now) {
		this.pressed = r.id; this.pressedT = now; this.dirty = true;
		r.onClick();
	}
}

export function roundRect(g, x, y, w, h, r) {
	g.beginPath();
	g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
	g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// Routes fingertips, rays and the mouse to panels.
export class PanelInput {
	constructor(panels) {
		this.panels = panels;
		this.poke = new Map(); // finger id -> {panel, armed}
		this.lastClick = 0;
		this.ray = new THREE.Raycaster();
		this.onTick = null;
		this._v = new THREE.Vector3();
		this._hov = new Map();
	}

	meshes() { return this.panels.filter(p => p.visible && p.mesh.visible).map(p => p.mesh); }

	_click(p, r, now) {
		if (now - this.lastClick < 0.25) return;
		this.lastClick = now;
		p.click(r, now);
		this.onTick?.();
	}

	// fingertips: [{id, pos(world)}]; returns true if any fingertip is near a panel
	updatePoke(tips, now) {
		let near = false;
		for (const f of tips) {
			let st = this.poke.get(f.id);
			if (!st) { st = { armed: true }; this.poke.set(f.id, st); }
			let hit = null;
			for (const p of this.panels) {
				if (!p.visible || !p.mesh.visible) continue;
				const v = p.mesh.worldToLocal(this._v.copy(f.pos));
				if (Math.abs(v.x) > p.w / 2 || Math.abs(v.y) > p.h / 2 || v.z > 0.05 || v.z < -0.04) continue;
				hit = { p, v }; break;
			}
			if (!hit) { st.armed = true; continue; }
			near = true;
			const { p, v } = hit;
			const r = p.regionAt(v.x / p.w + 0.5, v.y / p.h + 0.5);
			if (r) this._hov.set(p, r.id);
			if (v.z > 0.012) st.armed = true;
			else if (v.z < 0.004 && st.armed) {
				st.armed = false;
				if (r) this._click(p, r, now);
			}
		}
		return near;
	}

	// rays: [{origin, dir, select (edge), source}] -> returns hit info per ray
	updateRays(rays, now) {
		const results = [];
		const meshes = this.meshes();
		for (const r of rays) {
			this.ray.set(r.origin, r.dir);
			this.ray.far = 4;
			const hit = this.ray.intersectObjects(meshes, false)[0];
			if (!hit) { results.push(null); continue; }
			const p = hit.object.userData.panel;
			const reg = p.regionAt(hit.uv.x, hit.uv.y);
			if (reg) this._hov.set(p, reg.id);
			if (r.select && reg) this._click(p, reg, now);
			results.push(hit);
		}
		return results;
	}

	begin() { this._hov = new Map(); }
	end() { for (const p of this.panels) p.setHover(this._hov.get(p) ?? null); }
}
