// Import the app-defined emote JSON without confusing it with a native .frlw file.

import { AXES, BONES, FPS } from './rig.js';
import { FORMAT, VERSION } from './emote.js';

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_FRAMES = 3600;
const EXPECTED_BONES = BONES.map(([name]) => name);
const EXPECTED_AXES = AXES.map(([name]) => name);
const DEFAULT_LENGTHS = [
  0.5, 0.45, 0.35, 0.32, 0.12, 0.35, 0.32, 0.12, 0.5, 0.5, 0.15, 0.5, 0.5, 0.15,
];
const DEFAULT_WIDTHS = { hips: 0.13, shoulders: 0.22, head: 0.16 };

const sameNames = (actual, expected) =>
  Array.isArray(actual) && actual.length === expected.length && actual.every((v, i) => v === expected[i]);

function finiteArray(value, length, label, { positive = false } = {}) {
  if (!Array.isArray(value) || value.length !== length || value.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    throw new Error(`${label} must contain ${length} finite numbers.`);
  }
  if (positive && value.some((v) => v <= 0)) throw new Error(`${label} values must be positive.`);
}

/** Validate and normalize an imported object. Throws a user-readable Error. */
export function validateImport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('The selected file does not contain an emote object.');
  }
  if (value.format !== FORMAT) throw new Error(`Expected format “${FORMAT}”.`);
  if (value.version !== VERSION) throw new Error(`Unsupported emote version; expected ${VERSION}.`);
  if (!Array.isArray(value.frames) || !value.frames.length) throw new Error('The emote has no frames.');
  if (value.frames.length > MAX_IMPORT_FRAMES) throw new Error(`Import is limited to ${MAX_IMPORT_FRAMES} frames.`);
  if (value.bones !== undefined && !sameNames(value.bones, EXPECTED_BONES)) {
    throw new Error('The bone list does not match this emote format.');
  }
  if (value.axes !== undefined && !sameNames(value.axes, EXPECTED_AXES)) {
    throw new Error('The axis list does not match this emote format.');
  }

  const fps = value.fps === undefined ? FPS : value.fps;
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps < 1 || fps > 120) {
    throw new Error('Frame rate must be between 1 and 120 fps.');
  }
  value.frames.forEach((frame, index) => {
    finiteArray(frame, 54, `Frame ${index + 1}`);
    for (let offset = 3; offset < frame.length; offset += 3) {
      const length = Math.hypot(frame[offset], frame[offset + 1], frame[offset + 2]);
      if (length < 0.98 || length > 1.02) {
        throw new Error(`Frame ${index + 1} has a non-unit direction.`);
      }
    }
  });

  const boneLengths = value.boneLengths === undefined ? DEFAULT_LENGTHS : value.boneLengths;
  finiteArray(boneLengths, BONES.length, 'boneLengths', { positive: true });
  const widths = { ...DEFAULT_WIDTHS, ...(value.widths || {}) };
  for (const key of ['hips', 'shoulders', 'head']) {
    if (typeof widths[key] !== 'number' || !Number.isFinite(widths[key]) || widths[key] <= 0) {
      throw new Error(`widths.${key} must be a positive number.`);
    }
  }

  return {
    ...value,
    name: typeof value.name === 'string' && value.name.trim()
      ? value.name.toUpperCase().slice(0, 14)
      : 'IMPORTED EMOTE',
    fps,
    loop: value.loop !== false,
    rig: typeof value.rig === 'string' && value.rig ? value.rig : 'STIG_NO1',
    bones: EXPECTED_BONES,
    axes: EXPECTED_AXES,
    boneLengths: [...boneLengths],
    widths,
  };
}

export async function readEmoteFile(file) {
  if (!file) throw new Error('Choose an emote JSON file first.');
  if (/\.frlw$/i.test(file.name || '')) {
    throw new Error('Native .frlw files are not supported yet. Choose a .frlemote.json file exported by this app.');
  }
  if (file.size > MAX_IMPORT_BYTES) throw new Error('Emote JSON is limited to 10 MB.');
  let text;
  try {
    text = await file.text();
  } catch {
    throw new Error('The selected file could not be read.');
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  return validateImport(value);
}
