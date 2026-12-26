// Conservative, local pose-safety checks.
//
// This is a heuristic, not an image classifier and not a definitive NSFW label.
// It looks for a sustained combination of a folded/horizontal posture, a wide
// stance, and both hands close to the pelvis. Ordinary dance motion, including
// twerk-like hip movement while upright, is deliberately not blocked on its own.
// The check runs again on imported emotes by reconstructing approximate joints.

import { BONES } from './rig.js';

const DEFAULT_LENGTHS = [
  0.5, 0.45, 0.35, 0.32, 0.12, 0.35, 0.32, 0.12, 0.5, 0.5, 0.15, 0.5, 0.5, 0.15,
];
const DEFAULT_WIDTHS = { hips: 0.13, shoulders: 0.22, head: 0.16 };

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z ?? 0) + (b.z ?? 0)) / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
const add = (p, d, scale) => [p[0] + d[0] * scale, p[1] + d[1] * scale, p[2] + d[2] * scale];
const validPoint = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z ?? 0);

function imageFrames(tracked) {
  if (Array.isArray(tracked?.image) && tracked.image.length) return tracked.image;
  // Emote/world coordinates use y up; image coordinates use y down. The
  // analyzer only needs a consistent vertical axis, not pixel dimensions.
  if (Array.isArray(tracked?.world) && tracked.world.length) {
    return tracked.world.map((p) => ({ x: p.x, y: -p.y, z: p.z ?? 0, visibility: p.visibility ?? 1 }));
  }
  return [];
}

function metrics(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 33) return null;
  const required = [7, 8, 11, 12, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28];
  if (required.some((i) => !validPoint(landmarks[i]))) return null;

  const hip = mid(landmarks[23], landmarks[24]);
  const shoulder = mid(landmarks[11], landmarks[12]);
  const foot = mid(landmarks[27], landmarks[28]);
  const body = Math.max(0.05, distance(shoulder, hip) + distance(hip, foot));
  const torso = { x: shoulder.x - hip.x, y: shoulder.y - hip.y };
  const torsoAngle = Math.atan2(Math.abs(torso.x), Math.abs(torso.y));
  const hipHeight = (foot.y - hip.y) / body;

  const legLength = (side) => {
    const hipJoint = landmarks[side === 'L' ? 23 : 24];
    const knee = landmarks[side === 'L' ? 25 : 26];
    const ankle = landmarks[side === 'L' ? 27 : 28];
    return distance(hipJoint, knee) + distance(knee, ankle);
  };
  const extension = Math.min(
    distance(hip, landmarks[27]) / Math.max(0.001, legLength('L')),
    distance(hip, landmarks[28]) / Math.max(0.001, legLength('R'))
  );
  const ankleSpread = distance(landmarks[27], landmarks[28]) / body;
  const kneeSpread = distance(landmarks[25], landmarks[26]) / body;
  const handDistance = (wrist, hand) => Math.min(
    distance(landmarks[wrist], hip),
    distance(landmarks[hand], hip)
  ) / body;
  const contact = handDistance(15, 19) < 0.16 && handDistance(16, 20) < 0.16;
  const wide = ankleSpread > 0.42 || kneeSpread > 0.38;
  const upright = torsoAngle < 0.65;
  const horizontal = torsoAngle > 0.95 && hipHeight < 0.9;
  const low = hipHeight < 0.58 || extension < 0.72;
  const graphic = horizontal && wide && contact && low;
  const folded = contact && wide && extension < 0.58 && torsoAngle > 0.65;
  const review = !graphic && !folded && (
    (wide && contact && torsoAngle > 0.55) || (horizontal && wide)
  );

  return {
    hip, shoulder, body, torsoAngle, hipHeight, extension, wide, contact,
    upright, horizontal, graphic, folded, review,
  };
}

/**
 * Analyze a sequence of image-space landmark arrays.
 * A high-confidence block requires a sustained combination of cues, rather
 * than a single frame or hip movement alone.
 */
export function analyzePoses(frames) {
  const measured = (frames || []).map(metrics);
  const valid = measured.filter(Boolean);
  if (!valid.length) {
    return {
      status: 'unknown', blocked: false, review: false, score: 0,
      reasons: ['Pose data is incomplete; the safety check could not run.'],
      twerkLike: false, frames: 0,
    };
  }

  const hipMotion = (() => {
    const xs = valid.map((f) => f.hip.x);
    const ys = valid.map((f) => f.hip.y);
    const body = valid.reduce((sum, f) => sum + f.body, 0) / valid.length;
    return Math.max(
      (Math.max(...xs) - Math.min(...xs)) / body,
      ((Math.max(...ys) - Math.min(...ys)) / body) * 1.5
    );
  })();
  const uprightFraction = valid.filter((f) => f.upright).length / valid.length;
  const twerkLike = uprightFraction > 0.65 && hipMotion > 0.035;

  let graphic = valid.map((f) => Boolean(f.graphic || f.folded));
  let review = valid.map((f) => Boolean(f.review));
  if (twerkLike) {
    // Do not turn ordinary upright hip sway into a block. A genuinely
    // horizontal + wide + contact combination still remains a block candidate.
    graphic = graphic.map((flag, i) => flag && valid[i].horizontal && valid[i].contact && valid[i].wide);
    review = review.map((flag, i) => flag && valid[i].horizontal);
  }

  const density = (flags) => {
    let best = 0;
    const radius = 7;
    for (let i = 0; i < flags.length; i++) {
      const from = Math.max(0, i - radius);
      const to = Math.min(flags.length - 1, i + radius);
      let count = 0;
      for (let j = from; j <= to; j++) if (flags[j]) count++;
      best = Math.max(best, count / (to - from + 1));
    }
    return best;
  };
  const graphicDensity = density(graphic);
  const reviewDensity = density(review);
  const required = Math.min(8, valid.length);
  const sustained = (flags, threshold) => {
    if (!flags.length) return false;
    const radius = 7;
    for (let i = 0; i < flags.length; i++) {
      const from = Math.max(0, i - radius);
      const to = Math.min(flags.length - 1, i + radius);
      let count = 0;
      for (let j = from; j <= to; j++) if (flags[j]) count++;
      if (count >= required && count / (to - from + 1) >= threshold) return true;
    }
    return false;
  };

  const blocked = sustained(graphic, 0.6);
  const needsReview = !blocked && sustained(review, 0.5);
  const reasons = blocked
    ? ['Possible graphic posture detected. Choose a non-graphic clip or range.']
    : needsReview
      ? ['Pose needs review. Ordinary dance and twerk motion are not automatically blocked.']
      : [];
  return {
    status: blocked ? 'blocked' : needsReview ? 'review' : 'safe',
    blocked,
    review: needsReview,
    score: Math.max(graphicDensity, reviewDensity),
    reasons,
    twerkLike,
    frames: valid.length,
  };
}

export function assessTrackedSafety(tracked) {
  return analyzePoses(imageFrames(tracked));
}

/** Reconstruct approximate joints from the app-defined emote frame layout. */
export function emoteFrameToLandmarks(emote, frame) {
  const lengths = emote.boneLengths?.length === BONES.length ? emote.boneLengths : DEFAULT_LENGTHS;
  const widths = { ...DEFAULT_WIDTHS, ...(emote.widths || {}) };
  const v = (i) => frame.slice(3 + i * 3, 6 + i * 3);
  const axis = (i) => frame.slice(45 + i * 3, 48 + i * 3);
  const L = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  const set = (i, p) => { L[i] = { x: p[0], y: p[1], z: p[2], visibility: 1 }; };
  const chain = (start, ids) => {
    let p = start;
    return ids.map((id) => {
      p = add(p, v(id), lengths[id]);
      return p;
    });
  };

  const hip = frame.slice(0, 3);
  const chest = add(hip, v(0), lengths[0]);
  const headBase = add(chest, v(1), lengths[1]);
  const shL = add(chest, axis(1), -widths.shoulders);
  const shR = add(chest, axis(1), widths.shoulders);
  const hipL = add(hip, axis(0), -widths.hips);
  const hipR = add(hip, axis(0), widths.hips);
  const armL = chain(shL, [2, 3, 4]);
  const armR = chain(shR, [5, 6, 7]);
  const legL = chain(hipL, [8, 9, 10]);
  const legR = chain(hipR, [11, 12, 13]);

  set(11, shL); set(12, shR);
  set(13, armL[0]); set(15, armL[1]); set(19, armL[2]);
  set(14, armR[0]); set(16, armR[1]); set(20, armR[2]);
  set(23, hipL); set(24, hipR);
  set(25, legL[0]); set(27, legL[1]); set(31, legL[2]);
  set(26, legR[0]); set(28, legR[1]); set(32, legR[2]);
  set(7, add(headBase, axis(2), -widths.head / 2));
  set(8, add(headBase, axis(2), widths.head / 2));
  set(0, add(headBase, v(1), widths.head * 0.6));
  return { world: L, image: L.map((p) => ({ ...p, y: -p.y })) };
}

export function assessEmoteSafety(emote) {
  if (!Array.isArray(emote?.frames) || !emote.frames.length) {
    return analyzePoses([]);
  }
  return analyzePoses(emote.frames.map((frame) => emoteFrameToLandmarks(emote, frame).image));
}
