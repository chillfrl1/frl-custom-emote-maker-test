// Sanity-checks the tracking maths with synthetic landmarks.
// Run with: npm test
import { buildEmote, serialize, validate } from '../src/emote.js';
import { AXES, BONES, FPS, mirror, pt, smooth } from '../src/rig.js';
import { fillGaps } from '../src/track.js';
import { validateImport } from '../src/import.js';
import { analyzePoses, assessEmoteSafety, assessTrackedSafety } from '../src/safety.js';

const W = 1280;
const H = 720;
const N = 60;

// A standing figure, ~0.95 m tall, hips at the world origin, y up.
// Landmarks are assigned by their real MediaPipe index.
function makeFrame(t) {
  const wave = Math.sin(t * 0.15) * 0.12;
  // [image x, image y, world x, world y, world z]
  const L = [
    [640, 90, 0, 0.95, 0], // 0 nose
    [630, 90, -0.03, 0.94, 0], // 1 left eye inner
    [626, 90, -0.05, 0.94, 0], // 2 left eye
    [622, 91, -0.07, 0.94, 0], // 3 left eye outer
    [650, 90, 0.03, 0.94, 0], // 4 right eye inner
    [654, 90, 0.05, 0.94, 0], // 5 right eye
    [658, 91, 0.07, 0.94, 0], // 6 right eye outer
    [614, 92, -0.11, 0.92, 0], // 7 left ear
    [666, 92, 0.11, 0.92, 0], // 8 right ear
    [634, 106, -0.03, 0.87, 0], // 9 mouth left
    [646, 106, 0.03, 0.87, 0], // 10 mouth right
    [560, 250, -0.25, 0.5, 0], // 11 left shoulder
    [720, 250, 0.25, 0.5, 0], // 12 right shoulder
    [520, 380, -0.32 + wave, 0.15, 0], // 13 left elbow
    [760, 380, 0.32 + wave, 0.15, 0], // 14 right elbow
    [505, 480, -0.36 + wave, -0.1, 0], // 15 left wrist
    [775, 480, 0.36 + wave, -0.1, 0], // 16 right wrist
    [498, 494, -0.39 + wave, -0.15, 0], // 17 left pinky
    [782, 494, 0.39 + wave, -0.15, 0], // 18 right pinky
    [510, 488, -0.37 + wave, -0.13, 0], // 19 left index
    [770, 488, 0.37 + wave, -0.13, 0], // 20 right index
    [502, 470, -0.34 + wave, -0.05, 0], // 21 left thumb
    [778, 470, 0.34 + wave, -0.05, 0], // 22 right thumb
    [600, 400, -0.1, 0, 0], // 23 left hip
    [680, 400, 0.1, 0, 0], // 24 right hip
    [590, 590, -0.11, -0.45, 0], // 25 left knee
    [690, 590, 0.11, -0.45, 0], // 26 right knee
    [588, 700, -0.11, -0.9, 0], // 27 left ankle
    [692, 700, 0.11, -0.9, 0], // 28 right ankle
    [586, 712, -0.11, -0.93, 0.05], // 29 left heel
    [694, 712, 0.11, -0.93, 0.05], // 30 right heel
    [584, 716, -0.11, -0.93, 0.12], // 31 left foot index
    [696, 716, 0.11, -0.93, 0.12], // 32 right foot index
  ];
  return {
    img: L.map(([x, y, , , z]) => ({ x: x / W, y: y / H, z: z / W, visibility: 1 })),
    world: L.map(([, , x, y, z]) => ({ x, y, z, visibility: 1 })),
  };
}

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const frames = Array.from({ length: N }, (_, i) => makeFrame(i));
const tracked = {
  world: frames.map((f) => f.world),
  image: frames.map((f) => f.img),
  visibility: frames.map(() => 1),
  missed: 0,
  total: N,
};

const video = { videoWidth: W, videoHeight: H };
const { emote, stats } = buildEmote(tracked, video, {
  smoothing: 0.5,
  loop: true,
  depth: false,
  mirror: false,
});

check('frame count', emote.frames.length === N, `${emote.frames.length}`);
check(
  'frame width',
  emote.frames.every((f) => f.length === 3 + BONES.length * 3 + AXES.length * 3),
  `${emote.frames[0].length}`
);
check('finite numbers', emote.frames.every((f) => f.every(Number.isFinite)));
check(
  'directions unit length',
  emote.frames.every((f) => {
    for (let i = 3; i < f.length; i += 3) {
      const l = Math.hypot(f[i], f[i + 1], f[i + 2]);
      if (Math.abs(l - 1) > 0.02) return false;
    }
    return true;
  })
);
check('hips near x=0', Math.abs(emote.frames[0][0]) < 0.05, emote.frames[0][0].toFixed(3));
check('bone lengths present', emote.boneLengths?.length === BONES.length);
check(
  'bone lengths positive',
  emote.boneLengths.every((v) => v > 0.01),
  emote.boneLengths.map((v) => v.toFixed(2)).join(',')
);
check(
  'widths present',
  emote.widths && emote.widths.hips > 0 && emote.widths.shoulders > 0 && emote.widths.head > 0,
  JSON.stringify(emote.widths)
);
check('orientation detected', stats.flipY === false, `flipY=${stats.flipY}`);
// Spine points from the hips to the shoulders, i.e. up in our frame.
check(
  'spine points parent to child',
  Math.abs(emote.frames[0][4] - 1) < 0.05,
  emote.frames[0][4].toFixed(3)
);
check(
  'neck points up',
  Math.abs(emote.frames[0][7] - 1) < 0.05,
  emote.frames[0][7].toFixed(3)
);
check(
  'hips above floor',
  emote.frames[0][1] > 0.8 && emote.frames[0][1] < 1.6,
  emote.frames[0][1].toFixed(3)
);
check('z is zero when depth is off', emote.frames.every((f) => f[2] === 0));

const first = emote.frames[0];
const lastFrame = emote.frames[emote.frames.length - 1];
const loopGap = Math.hypot(
  first[0] - lastFrame[0],
  first[1] - lastFrame[1],
  first[2] - lastFrame[2]
);
check('loop closes', loopGap < 0.25, `gap ${loopGap.toFixed(3)}`);

check('metadata', emote.format === 'frl-emote' && emote.fps === FPS && emote.loop === true);
check('bone names', emote.bones.length === BONES.length && emote.bones[0] === 'spine');
check('serialises', JSON.parse(serialize(emote)).frames.length === N);
check('no warnings', validate(emote, stats).length === 0, validate(emote, stats).join(' '));

// Mirroring swaps left and right and flips x.
const src = frames[0].world;
const mirrored = mirror(src, false);
check('mirror flips x', Math.abs(mirrored[23].x + src[24].x) < 1e-9);
check('mirror swaps hips', Math.abs(mirrored[23].x - src[23].x) < 1e-9);
check('mirror keeps depth', mirrored[31].z === src[31].z);
check(
  'mirror keeps length',
  Math.abs(
    Math.hypot(mirrored[23].x - mirrored[24].x, mirrored[23].y - mirrored[24].y) -
      Math.hypot(src[23].x - src[24].x, src[23].y - src[24].y)
  ) < 1e-9
);

// Smoothing must not shift the sequence.
const s = smooth(frames.map((f) => f.world), 0.5);
check('smooth keeps length', s.length === N);
check(
  'smooth keeps endpoints close',
  Math.abs(s[0][23].x - frames[0].world[23].x) < 0.02
);

// --- Jank regression tests -------------------------------------------------
// A single bad detection must not leave a visible spike in the output.
function trackedWith(mutator) {
  const fs = Array.from({ length: N }, (_, i) => makeFrame(i));
  mutator(fs);
  return {
    world: fs.map((f) => f.world),
    image: fs.map((f) => f.img),
    visibility: fs.map(() => 1),
    missed: 0,
    total: N,
  };
}

// Spikes: on frame 30 the wrist is yanked to the opposite side for one frame.
{
  const spiky = trackedWith((fs) => {
    fs[30].world[15] = { x: 0.4, y: 0.9, z: 0, visibility: 1 };
  });
  const out = buildEmote(spiky, video, { smoothing: 0, loop: false, depth: false }).emote;
  // hand direction, frames 29..31: index of bone hand_L is 4 -> offset 3 + 3*4
  const dirAt = (k) => out.frames[k].slice(3 + 3 * 4, 6 + 3 * 4);
  const jump = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  check(
    'one-frame wrist spike is filtered',
    jump(dirAt(30), dirAt(29)) < 0.25 && jump(dirAt(30), dirAt(31)) < 0.25,
    `spike step ${jump(dirAt(30), dirAt(29)).toFixed(3)}`
  );
  check('spike filter keeps unit vectors', out.frames.every((f) =>
    [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51].every((o) =>
      Math.abs(Math.hypot(f[o], f[o + 1], f[o + 2]) - 1) < 0.02
    )
  ));
}

// Fast real motion: the whole arm swings 180 degrees in four frames. That must
// survive filtering, otherwise the preview stutters exactly when motion is quick.
{
  const shoulder = { x: -0.25, y: 0.5 };
  const rotate = (p, ang) => {
    const dx = p.x - shoulder.x;
    const dy = p.y - shoulder.y;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    return { x: shoulder.x + dx * c - dy * s, y: shoulder.y + dx * s + dy * c, z: p.z };
  };
  const fast = trackedWith((fs) => {
    for (let k = 10; k <= 14; k++) {
      const ang = (Math.PI * (k - 10)) / 4; // 0 -> pi
      for (const i of [13, 15, 17, 19, 21]) {
        fs[k].world[i] = { ...rotate(fs[k].world[i], ang), visibility: 1 };
      }
    }
  });
  const out = buildEmote(fast, video, { smoothing: 0, loop: false, depth: false }).emote;
  const dirAt = (k) => out.frames[k].slice(3 + 3 * 2, 6 + 3 * 2); // upper_arm_L
  const dotOf = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  check(
    'fast arm swing is not frozen',
    dotOf(dirAt(10), dirAt(14)) < -0.5,
    `start/end dot ${dotOf(dirAt(10), dirAt(14)).toFixed(2)}`
  );
}

// Degenerate pair (elbow exactly on the shoulder) must not emit NaN.
{
  const flat = trackedWith((fs) => {
    for (const f of fs) f.world[13] = { ...f.world[11] };
  });
  const out = buildEmote(flat, video, { smoothing: 0, loop: false, depth: false }).emote;
  check('degenerate bone still emits finite numbers', out.frames.every((f) => f.every(Number.isFinite)));
}

// Lost-body frames must be blended, not frozen.
{
  const pose = (x) => ({ w: [{ x, y: 0, z: 0, visibility: 1 }], im: [{ x, y: 0, z: 0, visibility: 1 }] });
  const slots = [pose(0), null, null, pose(3)];
  const { filled, missed } = fillGaps(slots);
  check('gap count reported', missed === 2, `${missed}`);
  check(
    'gap frames are blended',
    Math.abs(filled[1].w[0].x - 1) < 1e-9 && Math.abs(filled[2].w[0].x - 2) < 1e-9,
    `${filled[1].w[0].x}, ${filled[2].w[0].x}`
  );
  check('gap frames marked interpolated', filled[1].interpolated && filled[2].interpolated);
  check('good frames untouched', filled[0].w[0].x === 0 && !filled[0].interpolated);

  const edges = fillGaps([null, pose(2), null]);
  check(
    'leading/trailing gaps use nearest good frame',
    edges.filled[0].w[0].x === 2 && edges.filled[2].w[0].x === 2
  );
  const empty = fillGaps([null, null]);
  check('no detections at all', empty.filled.length === 0 && empty.missed === 2);
}

// Virtual joints resolve to the expected midpoints.
check('mid hips', Math.abs(pt(frames[0].world, -1).x) < 1e-9);

// --- Import and pose-safety regressions -----------------------------------
const roundTripped = validateImport(JSON.parse(serialize(emote)));
check('import round trip', roundTripped.frames.length === N && roundTripped.format === 'frl-emote');
const invalidImport = JSON.parse(serialize(emote));
invalidImport.frames[0][3] = 2;
let importRejected = false;
try { validateImport(invalidImport); } catch { importRejected = true; }
check('invalid import direction rejected', importRejected);
const safeTracked = assessTrackedSafety(tracked);
check('ordinary tracked pose is not blocked', !safeTracked.blocked, safeTracked.status);
const importedSafety = assessEmoteSafety(roundTripped);
check('safe imported emote passes safety check', !importedSafety.blocked, importedSafety.status);

// Upright hip sway is dance motion, not an automatic NSFW result.
const twerk = trackedWith((fs) => {
  fs.forEach((f, i) => {
    const shift = Math.sin(i * 0.45) * 0.05;
    for (const index of [11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26]) {
      f.world[index].x += shift;
      f.img[index].x += shift;
    }
  });
});
const twerkSafety = assessTrackedSafety(twerk);
check(
  'twerk-like hip motion is allowed',
  !twerkSafety.blocked && twerkSafety.twerkLike,
  `${twerkSafety.status}, twerkLike=${twerkSafety.twerkLike}`
);

// A sustained horizontal, wide, hand-near-pelvis combination is a conservative
// graphic-posture candidate. This is deliberately a pose heuristic, not an
// image classifier or a definitive NSFW label.
const graphicPose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
const setPosePoint = (index, x, y) => { graphicPose[index] = { x, y, z: 0, visibility: 1 }; };
setPosePoint(7, 0.78, 0.65); setPosePoint(8, 0.82, 0.65);
setPosePoint(11, 0.75, 0.7); setPosePoint(12, 0.85, 0.7);
setPosePoint(15, 0.46, 0.7); setPosePoint(19, 0.47, 0.7);
setPosePoint(16, 0.54, 0.7); setPosePoint(20, 0.53, 0.7);
setPosePoint(23, 0.45, 0.7); setPosePoint(24, 0.55, 0.7);
setPosePoint(25, 0.35, 0.8); setPosePoint(26, 0.65, 0.8);
setPosePoint(27, 0.25, 0.9); setPosePoint(28, 0.75, 0.9);
const graphicSafety = analyzePoses(Array.from({ length: 20 }, () => graphicPose));
check('sustained graphic posture is blocked', graphicSafety.blocked, graphicSafety.status);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
