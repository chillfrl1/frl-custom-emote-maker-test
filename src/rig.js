// Rig definition and the small vector helpers used by the tracker and preview.
//
// MediaPipe pose landmarks are the source of every joint position:
//   0 nose, 7 left ear, 8 right ear, 11/12 shoulders, 13/14 elbows,
//   15/16 wrists, 19/20 index fingers, 23/24 hips, 25/26 knees,
//   27/28 ankles, 31/32 foot index.
// Negative indices are virtual joints resolved by pt().

export const FPS = 30;

// [bone name, from landmark, to landmark]
export const BONES = [
  ['spine', -1, -2],
  ['neck', -2, -3],
  ['upper_arm_L', 11, 13],
  ['forearm_L', 13, 15],
  ['hand_L', 15, 19],
  ['upper_arm_R', 12, 14],
  ['forearm_R', 14, 16],
  ['hand_R', 16, 20],
  ['thigh_L', 23, 25],
  ['shin_L', 25, 27],
  ['foot_L', 27, 31],
  ['thigh_R', 24, 26],
  ['shin_R', 26, 28],
  ['foot_R', 28, 32],
];

// Reference axes: unit vectors that orient the preview rig.
export const AXES = [
  ['hips_right', 23, 24],
  ['chest_right', 11, 12],
  ['head_right', 7, 8],
];

// Virtual-joint map. -1 mid hips, -2 mid shoulders, -3 mid ears.
export function pt(landmarks, i) {
  if (i >= 0) return landmarks[i];
  if (i === -1) return mid(landmarks[23], landmarks[24]);
  if (i === -2) return mid(landmarks[11], landmarks[12]);
  if (i === -3) return mid(landmarks[7], landmarks[8]);
  throw new Error(`unknown joint ${i}`);
}

export const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
export const len = (v) => Math.hypot(v[0], v[1], v[2]) || 1;
export const unit = (v) => {
  const l = len(v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
export const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

// Left/right landmark pairs, used to mirror a pose horizontally.
const PAIRS = [
  [1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14],
  [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26],
  [27, 28], [29, 30], [31, 32],
];

// Flip a landmark set horizontally. `image` true for normalised image
// coordinates (x is 0..1, so mirror is 1-x), false for world metres (x is -x).
export function mirror(landmarks, image) {
  const out = new Array(landmarks.length);
  for (let i = 0; i < landmarks.length; i++) out[i] = i;
  for (const [a, b] of PAIRS) {
    out[a] = b;
    out[b] = a;
  }
  // Image: x is a 0..1 normalised coordinate, so a mirror is 1-x.
  // World: x is a metre offset and depth (z) is unchanged by a mirror.
  return out.map((src) => ({
    x: image ? 1 - landmarks[src].x : -landmarks[src].x,
    y: landmarks[src].y,
    z: landmarks[src].z,
  }));
}

// Forward then backward pass, so smoothing adds no delay.
export function smooth(list, amount) {
  if (amount <= 0) return list;
  const pass = (l) =>
    l.reduce((out, frame) => {
      const prev = out[out.length - 1];
      out.push(
        prev
          ? frame.map((p, i) => ({
              x: p.x + (prev[i].x - p.x) * amount,
              y: p.y + (prev[i].y - p.y) * amount,
              z: p.z + (prev[i].z - p.z) * amount,
            }))
          : frame
      );
      return out;
    }, []);
  return pass(pass(list).slice().reverse()).reverse();
}

export const median = (values) => {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
