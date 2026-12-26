// Sanity-checks the tracking maths with synthetic landmarks.
// Run with: npm test
import { buildEmote, serialize, validate } from '../src/emote.js';
import { AXES, BONES, FPS, mirror, pt, smooth } from '../src/rig.js';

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

// Virtual joints resolve to the expected midpoints.
check('mid hips', Math.abs(pt(frames[0].world, -1).x) < 1e-9);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
