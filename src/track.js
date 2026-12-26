// MediaPipe pose tracking. Everything runs locally in the browser; the video
// never leaves the device.

import { FPS, pt, sub, len } from './rig.js';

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
      } catch (err) {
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
 * Walk the clip frame by frame and collect world + image landmarks.
 *
 * @param {HTMLVideoElement} video
 * @param {{start:number, end:number}} opts
 * @param {(done:number,total:number,label:string)=>void} onProgress
 */
export async function track(video, { start, end }, onProgress) {
  const landmarker = await loadLandmarker();
  const total = Math.max(1, Math.ceil((end - start) * FPS));
  const world = [];
  const image = [];
  const visibility = [];
  let missed = 0;
  let clock = 0;
  let lastGood = null;

  await video.play();
  video.pause();

  for (let i = 0; i < total; i++) {
    await seek(video, start + i / FPS + 0.001);
    const result = landmarker.detectForVideo(video, (clock += 33));
    const w = result.worldLandmarks?.[0];
    const im = result.landmarks?.[0];

    if (w && im) {
      lastGood = { w, im };
      world.push(w);
      image.push(im);
      visibility.push(avgVisibility(im));
    } else {
      missed++;
      if (lastGood) {
        // Hold the last known pose so a single dropped frame does not jerk.
        world.push(lastGood.w.map((p) => ({ ...p })));
        image.push(lastGood.im.map((p) => ({ ...p })));
        visibility.push(0);
      }
    }
    onProgress(i + 1, total, `Tracking frame ${i + 1} of ${total}`);
  }

  if (!world.length) {
    throw new Error(
      'No person found in that range. Use a clip that shows one person, full body, in good light.'
    );
  }
  if (world.length < total * 0.5) {
    throw new Error(
      `Only ${world.length} of ${total} frames had a visible person. Pick a clearer clip or a shorter range.`
    );
  }

  return { world, image, visibility, missed, total };
}

function avgVisibility(landmarks) {
  const v = landmarks.map((p) => p.visibility ?? 1);
  return v.reduce((a, b) => a + b, 0) / v.length;
}

/** Median torso length in metres — used to scale the clip to the rig. */
export function torsoMetres(world) {
  const values = world.map((l) => len(sub(pt(l, -2), pt(l, -1))));
  return medianOf(values);
}

function medianOf(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
