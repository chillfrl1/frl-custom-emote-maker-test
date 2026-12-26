// MediaPipe pose tracking. Everything runs locally in the browser; the video
// never leaves the device.
//
// Preferred path is requestVideoFrameCallback: the clip plays at normal speed and
// each displayed frame is detected once, which keeps MediaPipe's temporal tracking
// intact. Seeking frame-by-frame (the fallback) is both slower and worse — the
// tracker loses its motion history and jitters.

import { FPS } from './rig.js';

export const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
export const MODEL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

let landmarkerPromise = null;

export function loadLandmarker(onStatus = () => {}) {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      onStatus('Loading the tracker…');
      let mod;
      try {
        mod = await import(/* @vite-ignore */ `${CDN}/vision_bundle.mjs`);
      } catch {
        throw new Error(
          'Could not load the pose tracker from the CDN. Check your connection and reload.'
        );
      }
      const files = await mod.FilesetResolver.forVisionTasks(`${CDN}/wasm`);
      return mod.PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    })();
    landmarkerPromise.catch(() => {
      landmarkerPromise = null; // allow retry after a failure
    });
  }
  return landmarkerPromise;
}

const seek = (video, t) =>
  new Promise((resolve, reject) => {
    if (video.readyState < 2) return reject(new Error('Video is not ready yet.'));
    const done = () => {
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', fail);
      resolve();
    };
    const fail = () => {
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', fail);
      reject(new Error('Could not read that part of the video.'));
    };
    video.addEventListener('seeked', done, { once: true });
    video.addEventListener('error', fail, { once: true });
    video.currentTime = Math.min(Math.max(t, 0), Math.max(0, video.duration - 0.001));
  });

/**
 * Replace frames where the body was lost with a blend of the nearest good frames,
 * instead of freezing the pose. A frozen pose reads as a stutter; a blend reads as
 * fast motion, which is much less noticeable.
 *
 * @param {Array<{w:Array, im:Array}|null>} slots one entry per output frame
 * @returns {{filled:Array<{w:Array, im:Array, interpolated:boolean}>, missed:number}}
 */
export function fillGaps(slots) {
  if (!slots.some(Boolean)) return { filled: [], missed: slots.length };
  // Nearest good frame before / after each index, so gaps are O(n) overall.
  const prev = new Array(slots.length).fill(-1);
  const next = new Array(slots.length).fill(-1);
  let last = -1;
  for (let i = 0; i < slots.length; i++) {
    if (slots[i]) last = i;
    prev[i] = last;
  }
  last = -1;
  for (let i = slots.length - 1; i >= 0; i--) {
    if (slots[i]) last = i;
    next[i] = last;
  }
  let missed = 0;
  const blend = (a, b, t) =>
    a.map((landmark, j) => ({
      x: landmark.x + (b[j].x - landmark.x) * t,
      y: landmark.y + (b[j].y - landmark.y) * t,
      z: (landmark.z ?? 0) + ((b[j].z ?? 0) - (landmark.z ?? 0)) * t,
      visibility: (landmark.visibility ?? 1) + ((b[j].visibility ?? 1) - (landmark.visibility ?? 1)) * t,
    }));
  const filled = slots.map((slot, i) => {
    if (slot) return { w: slot.w, im: slot.im, interpolated: false };
    missed++;
    const p = prev[i];
    const n = next[i];
    if (p < 0) return { w: slots[n].w, im: slots[n].im, interpolated: true };
    if (n < 0) return { w: slots[p].w, im: slots[p].im, interpolated: true };
    const t = (i - p) / (n - p);
    return {
      w: blend(slots[p].w, slots[n].w, t),
      im: blend(slots[p].im, slots[n].im, t),
      interpolated: true,
    };
  });
  return { filled, missed };
}

/**
 * Walk the clip and collect world + image landmarks, sampled at `fps`.
 *
 * @param {HTMLVideoElement} video
 * @param {{start:number, end:number}} opts
 * @param {(done:number,total:number,label:string)=>void} onProgress
 * @param {(landmarks:Array<{x:number,y:number,z:number,visibility:number}>)=>void} [onFrame]
 *        called with the image landmarks of each accepted frame, for a live overlay
 */
export async function track(video, { start, end }, onProgress, onFrame) {
  const landmarker = await loadLandmarker();
  const total = Math.max(1, Math.ceil((end - start) * FPS));
  const slots = [];

  /** Keep a detection, or a hole that fillGaps() will blend later. */
  const accept = (result) => {
    const w = result?.worldLandmarks?.[0];
    const im = result?.landmarks?.[0];
    slots.push(w && im ? { w, im } : null);
    if (im) onFrame?.(im);
  };

  if (video.requestVideoFrameCallback) {
    await seek(video, start);
    await video.play();
    let ts = 0;
    let lastT = -1;
    await new Promise((resolve, reject) => {
      let id = 0;
      const finish = () => {
        video.pause();
        video.removeEventListener('ended', finish);
        resolve();
      };
      video.addEventListener('ended', finish, { once: true });
      const tick = (now, meta) => {
        const t = video.currentTime;
        if (t >= end - 1e-4) {
          finish();
          return;
        }
        // Sample at the output rate regardless of the display refresh rate.
        if (t - lastT < 1 / FPS - 1e-4) {
          id = video.requestVideoFrameCallback(tick);
          return;
        }
        lastT = t;
        const stamp = Math.round(((meta?.performanceNow ?? now) || performance.now()) * 1000);
        ts = Math.max(ts + 1, stamp);
        try {
          accept(landmarker.detectForVideo(video, ts));
        } catch (err) {
          video.pause();
          video.removeEventListener('ended', finish);
          reject(err);
          return;
        }
        const done = Math.round((t - start) * FPS);
        onProgress(Math.min(done, total), total, `Tracking frame ${Math.min(done, total) + 1} of ${total}`);
        id = video.requestVideoFrameCallback(tick);
      };
      id = video.requestVideoFrameCallback(tick);
    });
  } else {
    await video.play();
    video.pause();
    let ts = 0;
    for (let i = 0; i < total; i++) {
      await seek(video, start + i / FPS + 0.001);
      ts += 33;
      accept(landmarker.detectForVideo(video, ts));
      onProgress(i + 1, total, `Tracking frame ${i + 1} of ${total}`);
    }
  }

  // Normalise the count: playback can stop early, and the display refresh rate can
  // make us sample a frame twice.
  while (slots.length < total) slots.push(null);
  slots.length = total;

  const { filled, missed } = fillGaps(slots);
  if (!filled.length) {
    throw new Error(
      'No person found in that range. Use a clip that shows one person, full body, in good light.'
    );
  }
  if (missed > total * 0.5) {
    throw new Error(
      `Only ${total - missed} of ${total} frames had a visible person. Pick a clearer clip or a shorter range.`
    );
  }

  return {
    world: filled.map((f) => f.w),
    image: filled.map((f) => f.im),
    visibility: filled.map((f) => (f.interpolated ? 0 : avgVisibility(f.im))),
    missed,
    total,
  };
}

function avgVisibility(landmarks) {
  const v = landmarks.map((p) => p.visibility ?? 1);
  return v.reduce((a, b) => a + b, 0) / v.length;
}
