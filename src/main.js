import { buildEmote, filename, serialize, validate } from './emote.js';
import { createPreview } from './preview.js';
import { AXES, BONES, FPS, pt } from './rig.js';
import { track } from './track.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
const preview = createPreview($('view'));

let tracked = null;
let last = null;

const say = (msg) => {
  $('status').textContent = msg;
};

const options = () => ({
  smoothing: +$('sm').value,
  loop: $('loop').checked,
  depth: $('depth').checked,
  mirror: $('mirror').checked,
});

function setProgress(done, total) {
  $('bar').hidden = done >= total;
  $('bar').firstElementChild.style.width = `${Math.round((done / total) * 100)}%`;
}

/** Live skeleton over the video, so it is obvious when tracking loses the body. */
function drawSkeleton(landmarks) {
  const w = overlay.clientWidth;
  const h = overlay.clientHeight;
  if (overlay.width !== w || overlay.height !== h) {
    overlay.width = w;
    overlay.height = h;
  }
  const g = overlay.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (!landmarks) return;

  g.lineCap = 'round';
  for (const [width, color] of [
    [6, 'rgba(0,0,0,.55)'],
    [3, '#f4f4f4'],
  ]) {
    g.lineWidth = width;
    g.strokeStyle = color;
    g.beginPath();
    for (const [, from, to] of [...BONES, ...AXES]) {
      const a = pt(landmarks, from);
      const b = pt(landmarks, to);
      g.moveTo(a.x * w, a.y * h);
      g.lineTo(b.x * w, b.y * h);
    }
    g.stroke();
  }
}

// Rebuild the emote from tracked data. Cheap, so every control can use it.
function rebuild() {
  if (!tracked) return;
  const { emote, stats } = buildEmote(tracked, video, options());
  emote.name = ($('name').value || 'MY EMOTE').toUpperCase().slice(0, 14);
  last = { emote, stats };
  preview.set(emote);
  const warnings = validate(emote, stats);
  $('meta').textContent = warnings.length ? `⚠ ${warnings.join(' ')}` : '';
  $('save').disabled = false;
}

$('file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  video.onloadedmetadata = () => {
    $('run').disabled = false;
    // Make the element box match the video so the overlay lines up exactly.
    video.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
    $('len').max = Math.min(30, video.duration).toFixed(1);
    $('start').max = Math.max(0, video.duration - 0.5).toFixed(1);
    say(
      `Loaded ${file.name} — ${video.videoWidth}×${video.videoHeight}, ${video.duration.toFixed(1)}s. ` +
        'Pick the part you want, then track it.'
    );
    $('meta').textContent = '';
  };
  video.onerror = () =>
    say('This video can’t be read here. Save it as an MP4 (H.264) and try again.');
  video.src = URL.createObjectURL(file);
  video.hidden = false;
  overlay.hidden = false;
  tracked = null;
  last = null;
  preview.set(null);
  $('run').disabled = true;
  $('save').disabled = true;
});

$('run').addEventListener('click', async () => {
  if (!video.duration || !Number.isFinite(video.duration)) {
    say('The video is not ready yet — pick it again.');
    return;
  }
  $('run').disabled = true;
  $('save').disabled = true;
  try {
    const start = Math.max(0, +$('start').value || 0);
    const len = Math.min(30, Math.max(0.5, +$('len').value || 8));
    const end = Math.min(video.duration, start + len);
    if (end - start < 0.5) throw new Error('That range is shorter than half a second.');

    tracked = await track(
      video,
      { start, end },
      (done, total, label) => {
        setProgress(done, total);
        say(label);
      },
      drawSkeleton
    );
    rebuild();
    preview.resetView();
    setProgress(1, 1);
    say(
      `Done: ${last.emote.frames.length} frames at ${FPS} fps` +
        (tracked.missed
          ? `, ${tracked.missed} frame${tracked.missed === 1 ? '' : 's'} blended where the body was lost`
          : '') +
        '. Tweak the controls to refine, then download.'
    );
  } catch (err) {
    console.error(err);
    setProgress(0, 1);
    say(err?.message || 'Tracking failed. Check your connection, reload and try again.');
    $('meta').textContent = '';
  } finally {
    $('run').disabled = false;
  }
});

$('save').addEventListener('click', () => {
  if (!last) return;
  const blob = new Blob([serialize(last.emote)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename(last.emote);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
});

// These only change how the tracked data is interpreted, so they rebuild at once.
for (const id of ['name', 'sm', 'mirror', 'loop', 'depth']) {
  $(id).addEventListener('change', rebuild);
}

// These change which frames are tracked, so they need a fresh run.
for (const id of ['start', 'len']) {
  $(id).addEventListener('change', () => {
    if (tracked) say('Range changed — press “Track motion” to re-track.');
  });
}
