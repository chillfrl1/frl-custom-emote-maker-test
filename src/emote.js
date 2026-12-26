// Turns tracked landmarks into the emote file.
//
// File format ("frl-emote" v1) — one JSON object:
//   name, fps, loop, rig, bones[], boneLengths[], axes[], widths{}, frames[]
// Each frame is a flat number array:
//   [hipX, hipY, hipZ, ...14 bone directions (unit xyz), ...3 axis directions]
//
// One coordinate system for everything: x right, y up, z toward the camera.
// Positions are relative to the first frame, in leg lengths. Bone directions point
// from the parent joint to the child joint, so a limb is drawn as
// `joint + direction * boneLengths[i]`.

import { AXES, BONES, FPS, median, mirror, pt, smooth, sub, unit } from './rig.js';

export const FORMAT = 'frl-emote';
export const VERSION = 1;
export const RIG = 'STIG_NO1';

const round = (v) => +v.toFixed(3);

/** Median of a small array, used for 3-frame filtering. */
const median3 = (a, b, c) => [a, b, c].sort((x, y) => x - y)[1];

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
  const srcWorld = mirrorVideo ? tracked.world.map((l) => mirror(l, false)) : tracked.world;
  const srcImage = mirrorVideo ? tracked.image.map((l) => mirror(l, true)) : tracked.image;
  const W = video.videoWidth;
  const H = video.videoHeight;
  if (!W || !H) throw new Error('Video dimensions are not available.');

  const world = smooth(srcWorld, smoothing);
  const img = smooth(srcImage, smoothing);
  const visible = smooth(
    visibility.map((v) => [{ x: v, y: 0, z: 0 }]),
    smoothing
  ).map((f) => f[0].x);

  const px = (L, i) => {
    const p = pt(L, i);
    return { x: p.x * W, y: p.y * H };
  };

  // Metres per pixel, from the torso. Assumes a still camera.
  const torsoPx = img.map((L) => Math.hypot(px(L, -2).x - px(L, -1).x, px(L, -2).y - px(L, -1).y));
  const torsoM = world.map((L) => len3(sub(pt(L, -2), pt(L, -1))));
  const ratios = torsoPx.map((p, i) => (p > 1 ? torsoM[i] / p : 0)).filter((v) => v > 0);
  const scale = median(ratios);
  if (!(scale > 0)) throw new Error('Could not work out the clip scale.');

  // Leg length in metres, averaged over both legs and all frames.
  const leg = median(
    world.map(
      (L) =>
        (len3(sub(L[25], L[23])) + len3(sub(L[27], L[25])) +
          len3(sub(L[26], L[24])) + len3(sub(L[28], L[26]))) /
        2
    )
  );
  if (!(leg > 0)) throw new Error('Could not measure the legs. Keep the whole body in frame.');

  // Vertical orientation: MediaPipe world landmarks put +y roughly downward, so the
  // shoulders sit above the hips at a *negative* y. If a clip disagrees, don't flip.
  const spineY = median(world.map((L) => sub(pt(L, -2), pt(L, -1))[1]));
  const flipY = spineY <= 0;
  const toOurs = (v) => ({ x: v.x, y: flipY ? -v.y : v.y, z: v.z });

  // Floor: high percentile of the lowest visible point, in image pixels.
  const lows = img.map((L) => Math.max(...L.map((p) => p.y * H))).sort((a, b) => a - b);
  const floor = lows[Math.floor(lows.length * 0.9)] ?? lows[lows.length - 1];
  const x0 = px(img[0], -1).x;

  // Bone lengths and body widths, measured once from the clip rather than guessed.
  const boneLengths = BONES.map(([, from, to]) =>
    round(
      median(
        world.map((L) => {
          const a = toOurs(pt(L, from));
          const b = toOurs(pt(L, to));
          return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        })
      ) / leg
    )
  );
  const widths = {
    hips: round(median(world.map((L) => Math.hypot(...sub(L[23], L[24])) / 2)) / leg),
    shoulders: round(median(world.map((L) => Math.hypot(...sub(L[11], L[12])) / 2)) / leg),
    head: round(median(world.map((L) => Math.hypot(...sub(L[7], L[8]))) ) / leg),
  };

  // Hips position, then a direction per bone and per axis.
  const hips = world.map((L, k) => {
    const hipPx = px(img[k], -1);
    const hipX = ((hipPx.x - x0) * scale) / leg;
    const hipY = ((floor - hipPx.y) * scale) / leg;
    // Closer to the camera means fewer metres per pixel, which is positive z here.
    const hipZ = depth ? (scale / (torsoM[k] / (torsoPx[k] || 1)) - 1) * 1.5 : 0;
    return [hipX, hipY, hipZ];
  });

  // 3-frame median on the hips: kills the single-frame position spikes that make
  // the preview look like it is twitching.
  for (let k = 0; k < hips.length; k++) {
    const a = hips[Math.max(0, k - 1)];
    const b = hips[k];
    const c = hips[Math.min(hips.length - 1, k + 1)];
    b[0] = median3(a[0], b[0], c[0]);
    b[1] = median3(a[1], b[1], c[1]);
    b[2] = median3(a[2], b[2], c[2]);
  }

  // Raw direction per bone per frame, straight from the detections.
  const all = [...BONES, ...AXES];
  const raw = world.map((L) =>
    all.map(([, from, to]) => {
      const a = toOurs(pt(L, from));
      const b = toOurs(pt(L, to));
      const v = [b.x - a.x, b.y - a.y, b.z - a.z];
      return Math.hypot(...v) > 1e-6 ? unit(v) : null;
    })
  );

  // A landmark pair can collapse for one frame (occlusion, hands crossing the body).
  // Fill those gaps from the nearest good frame instead of inventing a direction.
  for (let i = 0; i < all.length; i++) {
    for (let k = 0; k < raw.length; k++) {
      if (raw[k][i]) continue;
      let from = k - 1;
      while (from >= 0 && !raw[from][i]) from--;
      let to = k + 1;
      while (to < raw.length && !raw[to][i]) to++;
      raw[k][i] =
        (raw[from]?.[i] ?? raw[to]?.[i] ?? [0, 1, 0]).slice();
    }
  }

  // 3-frame median per component, then renormalise. A median leaves a steadily
  // rotating limb alone (the middle value *is* the current value) but throws away
  // a one-frame spike, which is what made the old preview twitch. Rejecting on a
  // fixed angle threshold instead did the opposite: it froze fast arm swings.
  const filtered = raw.map((frame, k) =>
    frame.map((_, i) => {
      const a = raw[Math.max(0, k - 1)][i];
      const b = frame[i];
      const c = raw[Math.min(raw.length - 1, k + 1)][i];
      const m = unit([median3(a[0], b[0], c[0]), median3(a[1], b[1], c[1]), median3(a[2], b[2], c[2])]);
      return m;
    })
  );

  const frames = world.map((_, k) => [
    ...hips[k].map(round),
    ...filtered[k].slice(0, BONES.length).flat().map(round),
    ...filtered[k].slice(BONES.length).flat().map(round),
  ]);

  if (loop && frames.length > 8) {
    const n = Math.min(10, frames.length >> 2);
    for (let k = 0; k < n; k++) {
      const f = frames[frames.length - n + k];
      const w = (k + 1) / (n + 1);
      for (let i = 0; i < f.length; i++) f[i] = round(f[i] + (frames[0][i] - f[i]) * w);
    }
  }

  const emote = {
    format: FORMAT,
    version: VERSION,
    name: 'MY EMOTE',
    fps: FPS,
    loop,
    rig: RIG,
    space: 'x right, y up, z toward camera; positions in leg lengths; directions point parent to child',
    bones: BONES.map((b) => b[0]),
    boneLengths,
    axes: AXES.map((b) => b[0]),
    widths,
    frames,
  };

  return { emote, stats: { scale, leg, floor, x0, visibility: visible, flipY } };
}

const len3 = (v) => Math.hypot(v[0], v[1], v[2]);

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
  if (emote.boneLengths?.some((v) => !(v > 0.01))) {
    warnings.push('Some bone lengths came out near zero — the legs may be cropped in the clip.');
  }
  return warnings;
}

export function serialize(emote) {
  return JSON.stringify(emote);
}

export function filename(emote) {
  return `${emote.name.replace(/[^A-Z0-9]+/gi, '_') || 'EMOTE'}.frlemote.json`;
}
