// Music theory helpers: note names, MIDI numbers, keyboard facts.

export const LOWEST = 21;   // A0
export const HIGHEST = 108; // C8
export const MIDDLE_C = 60; // C4

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function isBlack(midi) {
	const pc = ((midi % 12) + 12) % 12;
	return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

export function pitchClass(midi) { return ((midi % 12) + 12) % 12; }
export function octaveOf(midi) { return Math.floor(midi / 12) - 1; }

// "C4", "F#3", "Bb5" (prefer flats when asked)
export function noteName(midi, { flats = false, octave = true } = {}) {
	const n = (flats ? FLAT_NAMES : SHARP_NAMES)[pitchClass(midi)];
	return octave ? n + octaveOf(midi) : n;
}

// Friendly name used in lesson text: "F♯4" etc.
export function prettyName(midi, opts = {}) {
	return noteName(midi, opts).replace('#', '♯').replace(/([A-G])b/, '$1♭');
}

// Parse "C4", "c#4", "Eb3", "F##2", "Cb4" -> midi. Returns null if invalid.
export function parseNote(str) {
	const m = /^([A-Ga-g])([#b♯♭x]*)(-?\d)$/.exec(str.trim());
	if (!m) return null;
	let pc = LETTER_PC[m[1].toUpperCase()];
	for (const ch of m[2]) {
		if (ch === '#' || ch === '♯') pc += 1;
		else if (ch === 'x') pc += 2;
		else pc -= 1;
	}
	const midi = (parseInt(m[3], 10) + 1) * 12 + pc;
	if (midi < 0 || midi > 127) return null;
	return midi;
}

export function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

export const FINGER_NAMES = ['', 'thumb', 'index', 'middle', 'ring', 'pinky'];

export function handName(h) { return h === 'L' ? 'left hand' : 'right hand'; }
