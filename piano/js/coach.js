// Lesson flow + the two big menus (library on the left, coach on the right)
// and the small status strip above the falling notes.

import { Panel, THEME, roundRect } from './ui.js';
import { loadSongJSON, groupByTime as groupByTimeLocal } from './song.js';
import { prettyName, FINGER_NAMES, isBlack as isBlackKey } from './theory.js';
import { SKIN_TONES } from './hands.js';

const PROGRESS_KEY = 'keystone-progress-v1';
const USER_SONGS_KEY = 'keystone-user-songs-v1';

export const store = {
	get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
	set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};

const STEP_LABEL = { listen: 'Listen', wait: 'Learn', play: 'Play along' };

export function stepsFor(song, sec) {
	const present = sec.handsPresent.length ? sec.handsPresent : ['R'];
	const both = present.length > 1 ? 'both' : present[0];
	const tokens = sec.steps || song.steps || (present.length > 1
		? ['listen', 'R', 'L', 'both', 'play@0.75', 'play@1']
		: ['listen', present[0], 'play@0.75', 'play@1']);
	const out = [];
	for (const tok of tokens) {
		const [name, t] = tok.split('@');
		const tempo = t ? parseFloat(t) : null;
		let s;
		if (name === 'listen') s = { mode: 'listen', hands: 'both', tempo: tempo || 1 };
		else if (name === 'R' || name === 'L') { if (!present.includes(name)) continue; s = { mode: 'wait', hands: name, tempo: tempo || 0.7 }; }
		else if (name === 'both') s = { mode: 'wait', hands: both, tempo: tempo || 0.7 };
		else if (name === 'play' || name === 'play100') s = { mode: 'play', hands: both, tempo: tempo || (name === 'play100' ? 1 : 0.75) };
		else continue;
		s.label = s.mode === 'listen' ? 'Listen' : s.mode === 'wait'
			? (s.hands === 'R' ? 'Right hand' : s.hands === 'L' ? 'Left hand' : 'Both hands')
			: `Play along ${Math.round(s.tempo * 100)}%`;
		out.push(s);
	}
	return out;
}

export class Coach {
	constructor(app) {
		this.app = app;
		this.progress = store.get(PROGRESS_KEY, {});
		this.userSongs = store.get(USER_SONGS_KEY, []);
		this.course = null; this.library = [];
		this.cache = new Map();
		this.tab = 'lessons'; this.page = 0;
		this.song = null; this.secIdx = 0; this.stepIdx = 0;
		this.result = null;
		this.message = null;

		this.libPanel = new Panel({ width: 0.62, height: 0.52, pxPerM: 1900, draw: (p) => this.drawLibrary(p) });
		this.coachPanel = new Panel({ width: 0.62, height: 0.52, pxPerM: 1900, draw: (p) => this.drawCoach(p) });
		this.hud = new Panel({ width: 0.42, height: 0.075, pxPerM: 2200, draw: (p) => this.drawHud(p) });
		this.panels = [this.libPanel, this.coachPanel, this.hud];
	}

	async init() {
		const [course, lib] = await Promise.all([
			fetch('lessons/course.json').then(r => r.json()),
			fetch('songs/library.json').then(r => r.json()),
		]);
		this.course = course; this.library = lib.songs;
		// preload titles for the menus
		const ids = new Set(lib.songs.map(s => 'song:' + s));
		for (const u of course.units) for (const l of u.lessons) ids.add(l);
		await Promise.all([...ids].map(id => this.fetchJSON(id).catch(() => null)));
		this.dirty();
	}

	async fetchJSON(ref) {
		if (this.cache.has(ref)) return this.cache.get(ref);
		let json;
		if (ref.startsWith('user:')) json = this.userSongs.find(s => s.id === ref.slice(5));
		else {
			const [kind, id] = ref.split(':');
			json = await fetch(`${kind === 'song' ? 'songs' : 'lessons'}/${id}.json`).then(r => r.json());
		}
		this.cache.set(ref, json);
		return json;
	}

	dirty() { for (const p of this.panels) p.dirty = true; }

	// ---------------------------------------------------------------------
	async open(ref) {
		const json = await this.fetchJSON(ref);
		if (!json) return;
		const song = loadSongJSON(json, ref);
		song.ref = ref;
		if (song.sections.length > 1) {
			song.sections.push({ title: 'The whole piece', from: song.sections[0].from, to: song.length, whole: true,
				text: 'Put it all together, from the beginning to the end. Take it slowly first, then build up to full speed.',
				steps: ['listen', 'both@0.8', 'play@0.8', 'play@1'] });
			const w = song.sections[song.sections.length - 1];
			w.notes = song.notes; w.handsPresent = [...new Set(song.notes.map(n => n.h))].sort().reverse();
		}
		if (song.warnings.length) console.warn('song warnings', song.warnings);
		this.song = song;
		this.app.player.load(song);
		const pr = this.progress[ref] || {};
		// resume at the first section that isn't finished yet
		let s = 0;
		while (s < song.sections.length - 1 && pr[s]?.done) s++;
		this.goSection(s);
		this.app.onSongOpened(song);
	}

	close() {
		this.song = null; this.app.player.stop(); this.app.player.song = null; this.app.player.section = null;
		this.app.onSongOpened(null); this.dirty();
	}

	get section() { return this.song?.sections[this.secIdx]; }
	get steps() { return this.song ? stepsFor(this.song, this.section) : []; }

	goSection(i) {
		if (!this.song) return;
		this.secIdx = Math.max(0, Math.min(this.song.sections.length - 1, i));
		const sec = this.section;
		const pr = this.progress[this.song.ref]?.[this.secIdx];
		this.stepIdx = Math.min(this.steps.length - 1, pr?.step ?? 0);
		this.result = null;
		this.app.player.setSection(sec);
		this.applyStep();
		const labels = sec.labels ?? this.song.labels;
		this.app.setKeyLabels(labels || this.app.settings.labels, !!labels);
	}

	applyStep() {
		const st = this.steps[this.stepIdx];
		if (st) this.app.player.set({ mode: st.mode, hands: st.hands, tempo: st.tempo });
		this.result = null;
		this.dirty();
	}

	startStop() {
		const p = this.app.player;
		if (p.playing) p.pause();
		else { this.result = null; p.start(); }
		this.dirty();
	}

	onResult(r) {
		this.result = r;
		const st = this.steps[this.stepIdx];
		const pass = r.mode === 'listen' || r.score >= 80;
		r.pass = pass;
		if (this.song && st) {
			const all = this.progress[this.song.ref] || (this.progress[this.song.ref] = {});
			const rec = all[this.secIdx] || (all[this.secIdx] = { step: 0, stars: 0, done: false });
			const matchesStep = st.mode === r.mode && st.hands === r.hands && r.tempo >= st.tempo - 1e-6;
			if (pass && matchesStep) {
				rec.step = Math.max(rec.step, this.stepIdx + 1);
				if (this.stepIdx + 1 >= this.steps.length) rec.done = true;
			}
			if (r.mode === 'play' && r.hands === (this.section.handsPresent.length > 1 ? 'both' : this.section.handsPresent[0])) rec.stars = Math.max(rec.stars, r.stars);
			store.set(PROGRESS_KEY, this.progress);
			if (pass && r.mode !== 'listen') this.app.audio.chime();
		}
		this.dirty();
	}

	nextStep() {
		if (this.stepIdx + 1 < this.steps.length) { this.stepIdx++; this.applyStep(); }
		else if (this.secIdx + 1 < this.song.sections.length) this.goSection(this.secIdx + 1);
		else { this.message = 'You finished the whole piece! 🎉'; this.dirty(); }
	}

	sectionDone(ref, i) { return !!this.progress[ref]?.[i]?.done; }
	lessonProgress(ref) {
		const json = this.cache.get(ref); if (!json) return { done: 0, total: 1, stars: 0 };
		const secs = (json.sections?.length || 1) + ((json.sections?.length || 1) > 1 ? 1 : 0);
		const pr = this.progress[ref] || {};
		let done = 0, stars = 0;
		for (let i = 0; i < secs; i++) { if (pr[i]?.done) done++; stars = Math.max(stars, pr[i]?.stars || 0); }
		return { done, total: secs, stars: pr[secs - 1]?.stars || 0 };
	}

	addUserSong(json) {
		this.userSongs.push(json);
		store.set(USER_SONGS_KEY, this.userSongs);
		this.tab = 'mine'; this.page = 0; this.dirty();
	}

	removeUserSong(id) {
		this.userSongs = this.userSongs.filter(s => s.id !== id);
		this.cache.delete('user:' + id);
		store.set(USER_SONGS_KEY, this.userSongs);
		this.dirty();
	}

	// ---------------------------------------------------------------------
	drawLibrary(p) {
		const W = p.W, H = p.H;
		// header
		p.text('KEYSTONE', 50, 92, { size: 46, weight: 800, color: THEME.text });
		p.text('piano coach', 312, 92, { size: 30, color: THEME.dim, weight: 500 });
		const tabs = [['lessons', 'Lessons'], ['songs', 'Songs'], ['mine', 'My songs'], ['settings', 'Settings']];
		let x = 50;
		const tw = (W - 100 - 3 * 14) / 4;
		for (const [id, label] of tabs) {
			p.button(x, 120, tw, 70, label, () => { this.tab = id; this.page = 0; this.dirty(); }, { active: this.tab === id, size: 30 });
			x += tw + 14;
		}
		const top = 214;
		if (this.tab === 'settings') return this.drawSettings(p, top);

		let rows = [];
		if (this.tab === 'lessons' && this.course) {
			for (const u of this.course.units) {
				rows.push({ header: u.title });
				for (const ref of u.lessons) rows.push({ ref });
			}
		} else if (this.tab === 'songs') {
			for (const id of this.library) rows.push({ ref: 'song:' + id });
		} else if (this.tab === 'mine') {
			for (const s of this.userSongs) { this.cache.set('user:' + s.id, s); rows.push({ ref: 'user:' + s.id, user: true }); }
			if (!rows.length) {
				let y = p.para('No songs of your own yet.', 50, top + 10, W - 100, { size: 34, weight: 600 });
				y = p.para('Add one from the web page (outside VR): tap "Add a song" and pick a MIDI (.mid), MusicXML (.musicxml / .mxl) or song (.json) file. MuseScore can export all of these from sheet music.', 50, y + 6, W - 100, { size: 29, color: THEME.dim });
				p.para('Or send your sheet music to Claude and it can be added to the Songs list for you, with sections and explanations.', 50, y + 6, W - 100, { size: 29, color: THEME.dim });
				return;
			}
		}
		const per = 8, rowH = 84;
		const pages = Math.max(1, Math.ceil(rows.length / per));
		this.page = Math.min(this.page, pages - 1);
		const slice = rows.slice(this.page * per, this.page * per + per);
		let y = top;
		for (const r of slice) {
			if (r.header) {
				p.text(r.header.toUpperCase(), 54, y + 56, { size: 25, weight: 700, color: THEME.accent });
				y += rowH - 18;
				continue;
			}
			const json = this.cache.get(r.ref);
			const title = json?.title || r.ref;
			const sub = json ? [json.composer, json.level].filter(Boolean).join(' · ') : '';
			const prog = this.lessonProgress(r.ref);
			const current = this.song?.ref === r.ref;
			const w = r.user ? W - 100 - 96 : W - 100;
			p.button(50, y, w, rowH - 12, title, () => this.open(r.ref), { align: 'left', size: 30, sub: sub.slice(0, 60), active: current, weight: 600 });
			// progress at the right
			const px = 50 + w - 150;
			if (prog.done >= prog.total) p.text('✓ done', px + 40, y + rowH / 2 - 2, { size: 26, color: current ? '#1a1206' : THEME.good, weight: 700, base: 'middle' });
			else if (prog.done) p.text(`${prog.done}/${prog.total}`, px + 70, y + rowH / 2 - 2, { size: 26, color: current ? '#1a1206' : THEME.dim, base: 'middle' });
			if (prog.stars) p.stars(px - 40, y + rowH / 2 - 4, prog.stars, 24);
			if (r.user) p.button(W - 50 - 84, y, 84, rowH - 12, '✕', () => this.removeUserSong(r.ref.slice(5)), { size: 30 });
			y += rowH;
		}
		if (pages > 1) {
			p.button(W - 50 - 220, H - 92, 100, 60, '▲', () => { this.page = Math.max(0, this.page - 1); this.dirty(); }, { disabled: this.page === 0 });
			p.button(W - 50 - 100, H - 92, 100, 60, '▼', () => { this.page = Math.min(pages - 1, this.page + 1); this.dirty(); }, { disabled: this.page >= pages - 1 });
			p.text(`page ${this.page + 1} of ${pages}`, W - 50 - 240, H - 60, { size: 24, color: THEME.dim, align: 'right', base: 'middle' });
		}
	}

	drawSettings(p, y) {
		const s = this.app.settings, W = p.W;
		const row = (label, opts, cur, set) => {
			p.text(label, 50, y + 44, { size: 28, color: THEME.dim, base: 'middle' });
			let x = 300; const bw = (W - 50 - x - (opts.length - 1) * 12) / opts.length;
			for (const [val, lab] of opts) { p.button(x, y + 8, bw, 70, lab, () => { set(val); this.dirty(); }, { active: cur === val, size: 27 }); x += bw + 12; }
			y += 88;
		};
		row('Hands', [['natural', 'Natural'], ['ghost', 'Ghost'], ['hidden', 'Hidden']], s.handStyle, v => this.app.setSetting('handStyle', v));
		// skin tones
		p.text('Skin', 50, y + 44, { size: 28, color: THEME.dim, base: 'middle' });
		let x = 300;
		const tw = (W - 50 - x - 3 * 12) / 4;
		for (const [k, col] of Object.entries(SKIN_TONES)) {
			p.button(x, y + 8, tw, 70, '', () => { this.app.setSetting('skinTone', k); this.dirty(); }, { active: s.skinTone === k, color: col, tone: col });
			x += tw + 12;
		}
		y += 88;
		row('Key names', [['off', 'Off'], ['c', 'C only'], ['all', 'All']], s.labels, v => this.app.setSetting('labels', v));
		row('Key touch', [['light', 'Light'], ['normal', 'Normal'], ['firm', 'Firm']], s.touch, v => this.app.setSetting('touch', v));
		row('Notes fall', [['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']], s.fall, v => this.app.setSetting('fall', v));
		row('Sustain', [[false, 'Pedal up'], [true, 'Pedal down']], s.sustain, v => this.app.setSetting('sustain', v));
		// piano placement
		const real = this.app.real;
		if (real?.active) {
			row('Mic', [['low', 'Strict'], ['normal', 'Normal'], ['high', 'Sensitive']], real.sens, v => real.setSensitivity(v));
		}
		p.text('Piano', 50, y + 44, { size: 28, color: THEME.dim, base: 'middle' });
		if (real?.active) p.button(300, y + 8, 330, 70, 'Find piano again…', () => real.startCalibration(), { size: 27, color: THEME.accent2 });
		else p.button(300, y + 8, 330, 70, 'Place on desk…', () => this.app.startPlacement(), { size: 27, color: THEME.accent2 });
		p.button(645, y + 8, W - 50 - 645, 70, 'Height / move…', () => { this.app.showNudge = !this.app.showNudge; this.dirty(); }, { size: 27, active: this.app.showNudge, color: THEME.accent2 });
		y += 88;
		if (this.app.showNudge) {
			const n = [['▲ up', () => this.app.nudge(0, 0.003, 0)], ['▼ down', () => this.app.nudge(0, -0.003, 0)], ['closer', () => this.app.nudge(0, 0, 0.005)], ['away', () => this.app.nudge(0, 0, -0.005)],
				['◀', () => this.app.nudge(-0.004, 0, 0)], ['▶', () => this.app.nudge(0.004, 0, 0)], ['⟲', () => this.app.nudge(0, 0, 0, 2)], ['⟳', () => this.app.nudge(0, 0, 0, -2)]];
			let nx = 50; const nw = (W - 100 - 7 * 10) / 8;
			for (const [lab, fn] of n) { p.button(nx, y + 4, nw, 62, lab, fn, { size: 24 }); nx += nw + 10; }
			y += 76;
		}
		p.para('Tip: pinch the shiny handles at either end of the piano to drag it. Grab both ends to turn it.', 50, y + 4, W - 100, { size: 24, color: THEME.faint });
	}

	drawCoach(p) {
		const W = p.W, H = p.H, pl = this.app.player;
		if (!this.song) {
			p.text('Welcome!', 50, 100, { size: 50, weight: 800 });
			let y = p.para('Pick a lesson or a song on the left. New to piano? Start with lesson 1, "Meet the keyboard".', 50, 130, W - 100, { size: 31 });
			y = p.para('How it works: notes fall toward the keys. Orange = right hand, blue = left hand. The number on each note is the finger to use (thumb = 1, pinky = 5) and that fingertip glows on your virtual hand.', 50, y + 8, W - 100, { size: 28, color: THEME.dim });
			y = p.para('Each piece is split into short sections. For every section you Listen, learn each hand in Learn mode (the music waits for you), then put the hands together and Play along at full speed.', 50, y + 4, W - 100, { size: 28, color: THEME.dim });
			p.para('You can always just play - the piano is live.', 50, y + 4, W - 100, { size: 28, color: THEME.accent });
			return;
		}
		const song = this.song, sec = this.section;
		// title
		p.text(song.title, 50, 84, { size: 40, weight: 800 });
		p.button(W - 50 - 74, 36, 74, 64, '✕', () => this.close(), { size: 28 });
		// section nav
		const n = song.sections.length;
		p.button(50, 112, 80, 70, '◀', () => this.goSection(this.secIdx - 1), { disabled: this.secIdx === 0, size: 30 });
		p.button(W - 130, 112, 80, 70, '▶', () => this.goSection(this.secIdx + 1), { disabled: this.secIdx >= n - 1, size: 30 });
		p.text(`${sec.whole ? 'Finale' : `Section ${this.secIdx + 1} of ${n - (song.sections.at(-1).whole ? 1 : 0)}`}${this.sectionDone(song.ref, this.secIdx) ? '  ✓' : ''}`, W / 2, 136, { size: 24, color: THEME.dim, align: 'center', base: 'middle' });
		p.text(sec.title || '', W / 2, 166, { size: 33, weight: 700, align: 'center', base: 'middle' });

		// explanation
		let y = 200;
		const handTag = (h) => p.chip(50 + (h === 'L' ? 0 : 0), y, h === 'L' ? 'LEFT HAND' : 'RIGHT HAND', { color: h === 'L' ? THEME.accent2 : THEME.accent, text: '#101018', size: 20 });
		let cx = 50;
		for (const h of sec.handsPresent) { const w = p.chip(cx, y, h === 'L' ? 'LEFT HAND' : 'RIGHT HAND', { color: h === 'L' ? THEME.accent2 : THEME.accent, text: '#101018', size: 20 }); cx += w + 10; }
		if (sec.bars) p.chip(cx, y, `BARS ${sec.bars}`, { size: 20, text: THEME.dim });
		y += 46;
		const text = this.message || sec.text || '';
		const bottom = H - 300;
		y = p.para(text, 50, y, W - 100, { size: 27, color: '#e7e4dc', maxLines: Math.floor((bottom - y) / 36) });
		if (!this.message && sec.notes.length && bottom - y > 150) y = this.drawKeyMap(p, sec, y + 6, bottom);
		if (!this.message && sec.notes.length && bottom - y > 70) this.drawNoteStrip(p, sec, y + 4, bottom);

		// steps
		const steps = this.steps;
		const prog = this.progress[song.ref]?.[this.secIdx];
		let sy = H - 288, sx = 50;
		p.text('STEPS', 50, sy - 8, { size: 20, color: THEME.faint, weight: 700 });
		const sw = Math.min(200, (W - 100 - (steps.length - 1) * 10) / steps.length);
		steps.forEach((st, i) => {
			const done = prog && prog.step > i;
			p.button(sx, sy, sw, 64, (done ? '✓ ' : '') + st.label, () => { this.stepIdx = i; this.applyStep(); }, { active: i === this.stepIdx, size: steps.length > 5 ? 20 : 22, color: done && i !== this.stepIdx ? THEME.good : null, tone: done ? 'rgba(93,220,138,0.18)' : null });
			sx += sw + 10;
		});

		// main action
		const ay = H - 206;
		if (this.result && !pl.playing) {
			const r = this.result;
			const msg = r.mode === 'listen' ? 'Done listening' : `${r.score}%`;
			p.text(msg, 50, ay + 44, { size: 44, weight: 800, color: r.pass ? THEME.good : THEME.gold, base: 'middle' });
			if (r.mode !== 'listen') p.stars(50 + (msg.length * 26) + 10, ay + 42, r.stars, 34);
			const detail = r.mode === 'listen' ? '' : r.mode === 'wait'
				? `${r.firstTry}/${r.total} first try · ${r.wrong} wrong keys`
				: `${r.correct}/${r.total} hit · ${r.missed} missed${r.timing.length ? ` · ${r.avgTiming > 0.03 ? 'a bit late' : r.avgTiming < -0.03 ? 'a bit early' : 'good timing'}` : ''}`;
			if (detail) p.text(detail, 50, ay + 82, { size: 22, color: THEME.dim, base: 'middle' });
			p.button(W - 50 - 520, ay, 250, 90, 'Again', () => this.startStop(), { size: 30 });
			p.button(W - 50 - 255, ay, 255, 90, r.pass ? 'Next ▶' : 'Next anyway', () => this.nextStep(), { size: 30, active: r.pass, color: THEME.good });
		} else {
			const st = steps[this.stepIdx];
			const label = pl.playing ? '❚❚  Pause' : `▶  Start: ${st ? st.label : ''}`;
			p.button(50, ay, W - 100, 90, label, () => this.startStop(), { size: 34, active: !pl.playing, color: THEME.accent });
		}

		// fine controls
		const cy = H - 100;
		const modes = [['listen', 'Listen'], ['wait', 'Learn'], ['play', 'Play']];
		let x = 50;
		for (const [m, lab] of modes) { p.button(x, cy, 120, 62, lab, () => pl.set({ mode: m }), { active: pl.mode === m, size: 24, color: THEME.accent2 }); x += 126; }
		x += 10;
		for (const [h, lab] of [['L', 'L'], ['both', 'L+R'], ['R', 'R']]) { p.button(x, cy, h === 'both' ? 90 : 64, 62, lab, () => pl.set({ hands: h }), { active: pl.hands === h, size: 24, color: THEME.accent2 }); x += (h === 'both' ? 90 : 64) + 6; }
		x += 10;
		p.button(x, cy, 56, 62, '−', () => pl.set({ tempo: Math.max(0.3, Math.round((pl.tempo - 0.1) * 10) / 10) }), { size: 30 });
		p.text(`${Math.round(pl.tempo * 100)}%`, x + 100, cy + 33, { size: 26, align: 'center', base: 'middle', weight: 700 });
		p.button(x + 144, cy, 56, 62, '+', () => pl.set({ tempo: Math.min(1.5, Math.round((pl.tempo + 0.1) * 10) / 10) }), { size: 30 });
		x += 210;
		p.button(x, cy, 96, 62, 'Loop', () => pl.set({ loop: !pl.loop }), { active: pl.loop, size: 22, color: THEME.accent2 });
		p.button(x + 102, cy, 96, 62, 'Click', () => pl.set({ metronome: !pl.metronome }), { active: pl.metronome, size: 22, color: THEME.accent2 });
	}

	// A little keyboard picture: which keys this section uses, with finger numbers.
	drawKeyMap(p, sec, y, bottom) {
		const g = p.g, W = p.W;
		const lo0 = Math.min(...sec.notes.map(n => n.m)), hi0 = Math.max(...sec.notes.map(n => n.m));
		let lo = lo0 - (lo0 % 12), hi = hi0 + (11 - (hi0 % 12));          // whole octaves C..B
		const whites = []; for (let m = lo; m <= hi; m++) if (!isBlackKey(m)) whites.push(m);
		const avail = W - 100;
		const ww = Math.min(44, avail / whites.length), wh = Math.min(130, bottom - y - 70);
		if (wh < 60) return y;
		const x0 = 50 + (avail - ww * whites.length) / 2;
		// most common finger per key per hand
		const use = new Map();
		for (const n of sec.notes) {
			const k = n.m; if (!use.has(k)) use.set(k, { R: {}, L: {} });
			const u = use.get(k)[n.h]; u[n.f || 0] = (u[n.f || 0] || 0) + 1;
		}
		const fingerOf = (u) => { let best = null, bc = 0; for (const [f, c] of Object.entries(u)) if (c > bc && f !== '0') { bc = c; best = f; } return best; };
		const colOf = (m) => { const u = use.get(m); if (!u) return null; const r = Object.keys(u.R).length, l = Object.keys(u.L).length; return r && l ? 'both' : r ? 'R' : l ? 'L' : null; };
		const xOf = (m) => { // left edge for whites, centre for blacks
			if (!isBlackKey(m)) return x0 + whites.indexOf(m) * ww;
			return x0 + whites.indexOf(m - 1) * ww + ww;
		};
		whites.forEach((m, i) => {
			const x = x0 + i * ww, c = colOf(m);
			g.fillStyle = c === 'R' ? THEME.accent : c === 'L' ? THEME.accent2 : c === 'both' ? '#c6a0ff' : '#ecebe6';
			g.fillRect(x + 1, y, ww - 2, wh);
			if (m === 60) { g.fillStyle = 'rgba(194,65,12,0.9)'; g.fillRect(x + ww / 2 - 4, y + wh - 14, 8, 8); }
		});
		for (let m = lo; m <= hi; m++) {
			if (!isBlackKey(m)) continue;
			const cx = xOf(m), c = colOf(m), bw = ww * 0.6;
			g.fillStyle = c === 'R' ? '#c06a1c' : c === 'L' ? '#1f6fb0' : c === 'both' ? '#7e5bb8' : '#15161a';
			g.fillRect(cx - bw / 2, y, bw, wh * 0.6);
		}
		// finger numbers + note names
		for (const [m, u] of use) {
			const black = isBlackKey(m);
			const cx = black ? xOf(m) : xOf(m) + ww / 2;
			const fs = [fingerOf(u.R), fingerOf(u.L)].filter(Boolean);
			const ty = black ? y + wh * 0.6 - 22 : y + wh - 26;
			if (fs.length) p.text(fs.join('/'), cx, ty, { size: Math.min(26, ww * 0.62), weight: 800, color: black ? '#fff' : '#1a1206', align: 'center', base: 'middle' });
			p.text(prettyName(m, { octave: false }), cx, y + wh + 22, { size: Math.min(22, ww * 0.5), weight: 600, color: THEME.dim, align: 'center', base: 'middle' });
		}
		return y + wh + 44;
	}

	// The notes of this section written out, bar by bar, with finger numbers.
	drawNoteStrip(p, sec, y, bottom) {
		const W = p.W;
		for (const h of sec.handsPresent) {
			if (bottom - y < 60) break;
			const ns = sec.notes.filter(n => n.h === h);
			const groups = groupByTimeLocal(ns);
			let x = 92, lineY = y;
			p.text(h, 56, lineY + 24, { size: 24, weight: 800, color: h === 'L' ? THEME.accent2 : THEME.accent, base: 'middle' });
			let lastBar = groups[0]?.[0].bar;
			for (const gr of groups) {
				const bar = gr[0].bar;
				const name = gr.map(n => prettyName(n.m, { octave: false })).join('');
				const fing = gr.map(n => n.f || '·').join('');
				p.g.font = `700 24px ${THEME.font}`;
				const w = Math.max(p.g.measureText(name).width, 18) + 14;
				if (bar !== lastBar) { x += 4; p.g.fillStyle = THEME.line; p.g.fillRect(x, lineY + 4, 2, 50); x += 12; lastBar = bar; }
				if (x + w > W - 50) { x = 92; lineY += 62; if (lineY + 56 > bottom) break; }
				p.text(name, x + w / 2, lineY + 20, { size: 24, weight: 700, color: THEME.text, align: 'center', base: 'middle' });
				p.text(String(fing), x + w / 2, lineY + 44, { size: 19, weight: 600, color: h === 'L' ? THEME.accent2 : THEME.accent, align: 'center', base: 'middle' });
				x += w;
			}
			y = lineY + 66;
		}
		return y;
	}

	drawHud(p) {
		// a compact status strip: bar + what to press next
		const g = p.g, W = p.W, H = p.H;
		g.clearRect(0, 0, W, H);
		roundRect(g, 4, 4, W - 8, H - 8, (H - 8) / 2);
		g.fillStyle = 'rgba(16,18,28,0.85)'; g.fill();
		const pl = this.app.player;
		let msg = '', col = THEME.text;
		const rs = this.app.real?.status;
		const xt = this.app.xrToast && this.app.xrToast.until > (this.app._lastT || 0) ? this.app.xrToast.msg : null;
		if (this.app.placing) { msg = this.app.placeMsg; col = THEME.accent2; }
		else if (this.app.real?.calibrating) { msg = 'Finding your piano: press the C it asks for'; col = THEME.accent2; }
		else if (xt) { msg = xt; col = THEME.good; }
		else if (rs && !(this.song && this.app.player.playing)) { msg = rs; col = THEME.gold; }
		else if (!this.song) msg = 'Free play - pick a lesson on the left';
		else if (pl.playing && pl.beat < pl.range[0]) {
			const left = Math.ceil(pl.range[0] - pl.beat);
			msg = pl.mode === 'play' ? `Get ready… ${left}` : 'Get ready…';
			col = THEME.gold;
		} else if (pl.playing && pl.mode === 'wait' && pl.waiting) {
			const g0 = pl.groups[pl.groupIdx];
			if (g0) msg = 'Play: ' + g0.filter(x => !x.done).map(x => `${prettyName(x.m)}${x.f ? ` (${x.h === 'L' ? 'L' : 'R'}${x.f})` : ''}`).join(' + ');
			col = THEME.accent;
		} else if (pl.playing) {
			const bar = Math.floor((pl.beat - (this.song.pickup || 0)) / this.song.beatsPerBar) + 1;
			msg = `${STEP_LABEL[pl.mode]} · bar ${Math.max(bar, 0)} · ${Math.round(pl.tempo * 100)}%`;
			if (pl.mode === 'play') msg += ` · ${pl.stats.correct}/${pl.stats.total}`;
		} else msg = this.result ? (this.result.pass ? 'Nice! Press Next on the right' : 'Keep practising - press Again') : 'Press Start on the right →';
		p.g.font = `700 52px ${THEME.font}`;
		const fit = Math.min(52, 52 * (W - 80) / Math.max(1, p.g.measureText(msg).width));
		p.text(msg, W / 2, H / 2 + 2, { size: fit, weight: 700, color: col, align: 'center', base: 'middle' });
		p.regions = [];
	}
}

export { FINGER_NAMES };
