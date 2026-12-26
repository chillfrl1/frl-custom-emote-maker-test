import { buildEmote, filename, serialize, validate } from './emote.js';
import { readEmoteFile } from './import.js';
import { assessEmoteSafety, assessTrackedSafety } from './safety.js';
import { createPreview } from './preview.js';
import { AXES, BONES, FPS, pt } from './rig.js';
import { track } from './track.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
let tracked = null;
let last = null;
let videoUrl = null;
let trackingController = null;
let tracking = false;
let liveSafetyBlocked = false;

function updatePreviewControls({ frame, total, playing }) {
  const fps = last?.emote?.fps || FPS;
  const safe = !last?.safety?.blocked;
  $('play').disabled = !total || !safe;
  $('play').textContent = playing ? 'Pause' : 'Play';
  $('scrub').disabled = !total;
  if (total && document.activeElement !== $('scrub')) {
    $('scrub').value = String(total <= 1 ? 0 : Math.round((frame / (total - 1)) * 1000));
  }
  $('time').textContent = total
    ? `${(frame / fps).toFixed(2)} / ${(total / fps).toFixed(2)} s`
    : '0.00 / 0.00 s';
}

const preview = createPreview($('view'), { onTick: updatePreviewControls });

const say = (msg) => { $('status').textContent = msg; };

const options = () => ({
  smoothing: +$('sm').value,
  loop: $('loop').checked,
  depth: $('depth').checked,
  mirror: $('mirror').checked,
});

function setProgress(done, total) {
  $('bar').hidden = done >= total;
  $('bar').firstElementChild.style.width = `${Math.round((done / Math.max(1, total)) * 100)}%`;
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

function showSafety(result) {
  const safety = $('safety');
  safety.className = result.status || 'safe';
  if (result.blocked) {
    safety.textContent = result.reasons[0] || 'Possible graphic posture detected; export and playback are blocked.';
  } else if (result.review) {
    safety.textContent = result.reasons[0] || 'Pose needs review.';
  } else if (result.twerkLike) {
    safety.textContent = 'Safety check: twerk-like hip motion is allowed while the pose stays upright.';
  } else {
    safety.textContent = 'Graphic-pose protection is on. Twerk and ordinary dance motion are allowed.';
  }
}

function refreshSafety() {
  if (!last) return null;
  const result = last.source === 'imported'
    ? assessEmoteSafety(last.emote)
    : assessTrackedSafety(tracked);
  last.safety = result;
  showSafety(result);
  const warnings = validate(last.emote, last.stats);
  $('meta').textContent = [...warnings, ...result.reasons].join(' ');
  $('save').disabled = result.blocked;
  $('play').disabled = result.blocked || !last.emote.frames.length;
  if (result.blocked) preview.setPlaying(false);
  return result;
}

// Rebuild the emote from tracked data. Cheap, so every control can use it.
function rebuild() {
  if (!tracked || last?.source === 'imported') return;
  const wasPlaying = preview.getState().playing;
  const { emote, stats } = buildEmote(tracked, video, options());
  emote.name = ($('name').value || 'MY EMOTE').toUpperCase().slice(0, 14);
  last = { emote, stats, source: 'tracked' };
  preview.set(emote);
  preview.setLoop($('loop').checked);
  const safety = refreshSafety();
  if (!safety.blocked && wasPlaying) preview.setPlaying(true);
}

function resetForNewVideo() {
  tracked = null;
  last = null;
  preview.set(null);
  $('run').disabled = true;
  $('save').disabled = true;
  $('play').disabled = true;
  $('scrub').disabled = true;
  $('meta').textContent = '';
  showSafety({ status: 'safe', blocked: false, review: false, twerkLike: false, reasons: [] });
}

function handleVideoFile(file) {
  if (!file) return;
  if (tracking) {
    say('Cancel tracking before choosing another file.');
    return;
  }
  const looksVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
  if (!looksVideo) {
    say('Choose a video file (MP4, WebM, MOV, or M4V).');
    return;
  }
  if (file.size > 500 * 1024 * 1024) {
    say('That video is larger than 500 MB. Choose a shorter or compressed clip.');
    return;
  }
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = URL.createObjectURL(file);
  resetForNewVideo();
  video.hidden = false;
  overlay.hidden = false;
  $('fileInfo').textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB · processed locally`;
  video.onloadedmetadata = () => {
    $('run').disabled = false;
    video.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
    $('len').max = Math.min(30, video.duration).toFixed(1);
    $('start').max = Math.max(0, video.duration - 0.5).toFixed(1);
    if (+$('len').value > video.duration) $('len').value = Math.max(0.5, Math.min(8, video.duration)).toFixed(1);
    say(
      `Loaded ${file.name} — ${video.videoWidth}×${video.videoHeight}, ${video.duration.toFixed(1)}s. ` +
        'Pick the part you want, then track it.'
    );
    $('meta').textContent = '';
  };
  video.onerror = () => say('This video can’t be read here. Save it as an MP4 (H.264) and try again.');
  video.src = videoUrl;
  video.load();
  say(`Selected ${file.name}. Waiting for the video metadata…`);
}

$('file').addEventListener('change', (e) => handleVideoFile(e.target.files[0]));
const drop = $('drop');
for (const type of ['dragenter', 'dragover']) {
  drop.addEventListener(type, (e) => {
    e.preventDefault();
    drop.classList.add('drag');
  });
}
drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('drag');
  handleVideoFile(e.dataTransfer.files[0]);
});

$('run').addEventListener('click', async () => {
  if (!video.duration || !Number.isFinite(video.duration) || tracking) {
    say('The video is not ready yet — pick it again.');
    return;
  }
  tracking = true;
  liveSafetyBlocked = false;
  const controller = new AbortController();
  trackingController = controller;
  const safetyImages = [];
  const safetyWorlds = [];
  $('run').disabled = true;
  $('cancel').hidden = false;
  $('file').disabled = true;
  $('import').disabled = true;
  $('save').disabled = true;
  try {
    const start = Math.max(0, +$('start').value || 0);
    const len = Math.min(30, Math.max(0.5, +$('len').value || 8));
    const end = Math.min(video.duration, start + len);
    if (end - start < 0.5) throw new Error('That range is shorter than half a second.');

    tracked = await track(
      video,
      { start, end, signal: controller.signal },
      (done, total, label) => {
        setProgress(done, total);
        say(label);
      },
      (image, world) => {
        drawSkeleton(image);
        if (!image || !world) return;
        safetyImages.push(image);
        safetyWorlds.push(world);
        if (safetyImages.length > 45) {
          safetyImages.shift();
          safetyWorlds.shift();
        }
        if (safetyImages.length >= 15 && safetyImages.length % 15 === 0) {
          const result = assessTrackedSafety({ image: safetyImages, world: safetyWorlds });
          showSafety(result);
          if (result.blocked) {
            liveSafetyBlocked = true;
            controller.abort();
            throw new Error(result.reasons[0]);
          }
        }
      }
    );
    rebuild();
    preview.resetView();
    setProgress(1, 1);
    const safety = last?.safety;
    if (safety?.blocked) {
      say('Tracking finished, but a possible graphic posture was detected. Choose another range; download and playback are blocked.');
    } else {
      say(
        `Done: ${last.emote.frames.length} frames at ${FPS} fps` +
          (tracked.missed
            ? `, ${tracked.missed} frame${tracked.missed === 1 ? '' : 's'} blended where the body was lost`
            : '') +
          '. Use Play/Pause or the slider to inspect the Stig preview.'
      );
    }
  } catch (err) {
    console.error(err);
    setProgress(0, 1);
    if (liveSafetyBlocked || /graphic posture/i.test(err?.message || '')) {
      say('Possible graphic posture detected. Choose a non-graphic clip or range; export and playback are blocked.');
      if (last) refreshSafety();
    } else if (err?.name === 'AbortError') {
      say('Tracking cancelled.');
    } else {
      say(err?.message || 'Tracking failed. Check your connection, reload and try again.');
      $('meta').textContent = '';
    }
  } finally {
    tracking = false;
    trackingController = null;
    $('cancel').hidden = true;
    $('file').disabled = false;
    $('import').disabled = false;
    $('run').disabled = !video.duration;
  }
});

$('cancel').addEventListener('click', () => {
  trackingController?.abort();
  say('Cancelling tracking…');
});

$('import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const emote = await readEmoteFile(file);
    const stats = { visibility: emote.frames.map(() => 1), imported: true };
    const safety = assessEmoteSafety(emote);
    if (safety.blocked) {
      last = null;
      tracked = null;
      preview.set(null);
      $('save').disabled = true;
      $('play').disabled = true;
      showSafety(safety);
      $('meta').textContent = safety.reasons.join(' ');
      say('Import blocked: possible graphic posture. Choose a non-graphic emote.');
      return;
    }
    tracked = null;
    last = { emote, stats, source: 'imported', safety };
    video.hidden = true;
    overlay.hidden = true;
    $('name').value = emote.name;
    $('loop').checked = emote.loop;
    preview.set(emote);
    preview.setLoop(emote.loop);
    preview.setMode($('previewMode').value);
    preview.resetView();
    refreshSafety();
    preview.setPlaying(true);
    say(`Imported ${emote.name} (${emote.frames.length} frames). Press Play or scrub to inspect it.`);
  } catch (err) {
    say(err?.message || 'Could not import that emote.');
  } finally {
    e.target.value = '';
  }
});

$('play').addEventListener('click', () => {
  if (!last || last.safety?.blocked) return;
  preview.setPlaying(!preview.getState().playing);
});
$('previewMode').addEventListener('change', () => preview.setMode($('previewMode').value));
$('previewSpeed').addEventListener('change', () => preview.setSpeed($('previewSpeed').value));
$('scrub').addEventListener('input', () => {
  if (!last?.emote?.frames?.length || last.safety?.blocked) return;
  preview.setPlaying(false);
  const total = last.emote.frames.length;
  preview.seek((+ $('scrub').value / 1000) * Math.max(0, total - 1));
});

$('save').addEventListener('click', () => {
  if (!last || last.safety?.blocked) return;
  const blob = new Blob([serialize(last.emote)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename(last.emote);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
});

// These only change how tracked data is interpreted, so they rebuild at once.
for (const id of ['sm', 'mirror', 'depth']) {
  $(id).addEventListener('change', rebuild);
}
$('loop').addEventListener('change', () => {
  if (last?.source === 'imported') {
    last.emote.loop = $('loop').checked;
    preview.setLoop(last.emote.loop);
    return;
  }
  rebuild();
});
$('name').addEventListener('input', () => {
  if (!last) return;
  last.emote.name = ($('name').value || 'MY EMOTE').toUpperCase().slice(0, 14);
});

// These change which frames are tracked, so they need a fresh run.
for (const id of ['start', 'len']) {
  $(id).addEventListener('change', () => {
    if (tracked) say('Range changed — press “Track motion” to re-track.');
  });
}

window.addEventListener('beforeunload', () => {
  if (videoUrl) URL.revokeObjectURL(videoUrl);
});
