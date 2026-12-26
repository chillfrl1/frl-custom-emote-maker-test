// Turns tracked landmarks into the emote file.
//
// File format ("frl-emote" v1) — one JSON object:
//   name, fps, loop, rig, bones[], axes[], frames[]
// Each frame is a flat number array:
//   [hipX, hipY, hipZ, ...14 bone directions (unit xyz), ...3 axis directions]
// Positions are in leg lengths, x right, y up, z forward (away from camera).

import { AXES, BONES, FPS, median, mirror, pt, smooth, sub, unit } from './rig.js';

export const FORMAT = 'frl-emote';
export const VERSION = 1;
export const RIG = 'STIG_NO1';

/**
 * @param {object} tracked  output of track()
 * @param {object} video    the source <video>
 * @param {{smoothing:number, loop:boolean, depth:boolean, mirror:boolean}} opts
 */
export function buildEmote(
  tracked,
  video,
  { smoothing = 0.5, loop = true, depth = false, mirror: mirrorVideo = false } = {}
) {
  const { visibility } = tracked;
  // Mirroring is a pure transform, so it can be toggled without re-tracking.
  const world = mirrorVideo ? tracked.world.map((l) => mirror(l, false)) : tracked.world;
  const image = mirrorVideo ? tracked.image.map((l) => mirror(l, true)) : tracked.image;
  const W = video.videoWidth;
  const H = video.videoHeight;
  if (!W || !H) throw new Error('Video dimensions are not available.');

  const frames = smooth(world, smoothing);
  const img = smooth(image, smoothing);
  const visible = smooth(
    visibility.map((v) => [{ x: v, y: 0, z: 0 }]),
    smoothing
  ).map((f) => f[0].x);

  const px = (L, i) => {
    const p = pt(L, i);
    return { x: p.x * W, y: p.y * H, z: 0 };
  };

  // Metres per pixel, from the torso. Assumes a still camera.
  const torsoPx = img.map((L) => Math.hypot(px(L, -2).x - px(L, -1).x, px(L, -2).y - px(L, -1).y));
  const torsoM = frames.map((L) => Math.hypot(...sub(pt(L, -2), pt(L, -1))));
  const ratios = torsoPx.map((p, i) => (p > 1 ? torsoM[i] / p : 0)).filter((v) => v > 0);
  const scale = median(ratios);
  if (!(scale > 0)) throw new Error('Could not work out the clip scale.');

  // Leg length in metres, averaged over both legs and all frames.
  const legs = frames.map(
    (L) =>
      (Math.hypot(...sub(L[25], L[23])) + Math.hypot(...sub(L[27], L[25])) +
        Math.hypot(...sub(L[26], L[24])) + Math.hypot(...sub(L[28], L[26]))) /
      2
  );
  const leg = median(legs);
  if (!(leg > 0)) throw new Error('Could not measure the legs. Keep the whole body in frame.');

  // Floor: high percentile of the lowest visible point.
  const lows = img.map((L) => Math.max(...L.map((p) => p.y * H))).sort((a, b) => a - b);
  const floor = lows[Math.floor(lows.length * 0.9)] ?? lows[lows.length - 1];
  const x0 = px(img[0], -1).x;

  // A dropped detection can leave two landmarks on top of each other. Carry
  // the last good direction forward instead of emitting a zero-length vector.
  const carried = [...BONES, ...AXES].map(() => [0, -1, 0]);

  const out = frames.map((L, k) => {
    const hip = px(img[k], -1);
    const hipX = ((x0 - hip.x) * scale) / leg;
    const hipY = ((floor - hip.y) * scale) / leg;
    // Experimental: apparent size gives a rough depth. Closer to the camera
    // means fewer metres per pixel, which maps to a negative z (toward viewer).
    const hipZ = depth ? (1 - scale / (torsoM[k] / (torsoPx[k] || 1))) * 1.5 : 0;

    const dir = ([, from, to], i) => {
      const v = sub(pt(L, to), pt(L, from));
      if (Math.hypot(...v) > 1e-6) carried[i] = unit(v).map((c) => -c);
      return carried[i];
    };

    return [
      round(hipX),
      round(hipY),
      round(hipZ),
      ...BONES.flatMap(dir).map(round),
      ...AXES.flatMap((b, i) => dir(b, BONES.length + i)).map(round),
    ];
  });

  if (loop && out.length > 8) {
    const n = Math.min(10, out.length >> 2);
    for (let k = 0; k < n; k++) {
      const f = out[out.length - n + k];
      const w = (k + 1) / (n + 1);
      for (let i = 0; i < f.length; i++) f[i] = round(f[i] + (out[0][i] - f[i]) * w);
    }
  }

  const emote = {
    format: FORMAT,
    version: VERSION,
    name: 'MY EMOTE',
    fps: FPS,
    loop,
    rig: RIG,
    space: 'x right, y up, z forward; first 3 numbers = hips position in leg lengths',
    bones: BONES.map((b) => b[0]),
    axes: AXES.map((b) => b[0]),
    frames: out,
  };

  return { emote, stats: { scale, leg, floor, x0, visibility: visible } };
}

const round = (v) => +v.toFixed(3);

/** Warn about things that usually make an emote look wrong in game. */
export function validate(emote, stats) {
  const warnings = [];
  const n = emote.frames.length;
  const lowVis = stats.visibility.filter((v) => v < 0.5).length;
  if (lowVis > n * 0.25) {
    warnings.push(`${lowVis} of ${n} frames had a partly hidden body. Expect some wobble.`);
  }
  if (emote.frames.some((f) => f.slice(3).some((v) => !Number.isFinite(v)))) {
    warnings.push('Some directions could not be calculated.');
  }
  const heights = emote.frames.map((f) => f[1]);
  const span = Math.max(...heights) - Math.min(...heights);
  if (span > 1.2) {
    warnings.push(
      `The hips move ${span.toFixed(2)} leg lengths up and down. A still camera gives cleaner results.`
    );
  }
  return warnings;
}

export function serialize(emote) {
  return JSON.stringify(emote);
}

export function filename(emote) {
  return `${emote.name.replace(/[^A-Z0-9]+/gi, '_') || 'EMOTE'}.frlemote.json`;
}
