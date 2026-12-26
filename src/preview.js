// Animated canvas preview of an emote, drawn with plain canvas 2D (no WebGL).
// The default view is a clothed, helmeted Stig-style character; skeleton mode
// remains available for checking the underlying tracking.

import { AXES, BONES } from './rig.js';

const SIZE = 600;
const DEFAULT_LENGTHS = [
  0.5, 0.45, 0.35, 0.32, 0.12, 0.35, 0.32, 0.12, 0.5, 0.5, 0.15, 0.5, 0.5, 0.15,
];
const DEFAULT_WIDTHS = { hips: 0.13, shoulders: 0.22, head: 0.16 };

export function createPreview(canvas, { onTick = () => {} } = {}) {
  const g = canvas.getContext('2d');
  let yaw = 0.5;
  let pitch = 0.12;
  let lastX = 0;
  let lastY = 0;
  let emote = null;
  let playing = true;
  let loop = true;
  let speed = 1;
  let playhead = 0;
  let lastTime = null;
  let lastTick = 0;
  let mode = 'stig';

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  canvas.addEventListener('pointerdown', (e) => {
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!e.buttons) return;
    yaw += (e.clientX - lastX) * 0.012;
    pitch = clamp(pitch + (e.clientY - lastY) * 0.008, -0.6, 0.9);
    lastX = e.clientX;
    lastY = e.clientY;
  });

  const add = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];

  function project(p) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const x = p[0] * cy - p[2] * sy;
    const z0 = p[0] * sy + p[2] * cy;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const y = p[1] * cp - z0 * sp;
    const z = p[1] * sp + z0 * cp;
    const s = SIZE * 0.32 / Math.max(0.25, 1 - z * 0.35);
    return [SIZE / 2 + x * s, SIZE * 0.8 - y * s];
  }

  const depthOf = (p) => {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const z0 = p[0] * sy + p[2] * cy;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    return p[1] * sp + z0 * cp;
  };

  function strokePath(points, color, width, outline = true) {
    if (points.length < 2) return;
    const draw = (stroke, lineWidth) => {
      g.lineWidth = lineWidth;
      g.strokeStyle = stroke;
      g.beginPath();
      points.forEach((p, i) => {
        const [x, y] = project(p);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
      g.stroke();
    };
    if (outline) draw('#080a0d', width + 7);
    draw(color, width);
  }

  function dot(p, radius, color, outline = true) {
    const [x, y] = project(p);
    g.beginPath();
    g.arc(x, y, radius, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    if (outline) {
      g.lineWidth = 3;
      g.strokeStyle = '#080a0d';
      g.stroke();
    }
  }

  function drawFloor() {
    g.strokeStyle = 'rgba(244,244,244,.28)';
    g.lineWidth = 1;
    for (let i = -3; i <= 3; i++) {
      const a = project([i * 0.5, 0, -1.2]);
      const b = project([i * 0.5, 0, 1.2]);
      g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
      const c = project([-1.2, 0, i * 0.5]);
      const d = project([1.2, 0, i * 0.5]);
      g.beginPath(); g.moveTo(...c); g.lineTo(...d); g.stroke();
    }
  }

  function drawCharacter(frame) {
    const L = emote.boneLengths?.length === BONES.length ? emote.boneLengths : DEFAULT_LENGTHS;
    const W = { ...DEFAULT_WIDTHS, ...(emote.widths || {}) };
    const v = (i) => frame.slice(3 + 3 * i, 6 + 3 * i);
    const axis = (i) => v(BONES.length + i);
    const hip = [frame[0], frame[1], frame[2]];
    const chest = add(hip, v(0), L[0]);
    const headBase = add(chest, v(1), L[1]);
    const shL = add(chest, axis(1), -W.shoulders);
    const shR = add(chest, axis(1), W.shoulders);
    const hipL = add(hip, axis(0), -W.hips);
    const hipR = add(hip, axis(0), W.hips);
    const chain = (p, ids) => ids.reduce(
      (c, id) => [...c, add(c[c.length - 1], v(id), L[id])],
      [p]
    );
    const paths = [
      { pts: [hip, chest], kind: 'torso' },
      { pts: [shL, shR], kind: 'belt' },
      { pts: [hipL, hipR], kind: 'belt' },
      { pts: chain(shL, [2, 3, 4]), kind: 'limb' },
      { pts: chain(shR, [5, 6, 7]), kind: 'limb' },
      { pts: chain(hipL, [8, 9, 10]), kind: 'limb' },
      { pts: chain(hipR, [11, 12, 13]), kind: 'limb' },
    ].map((path) => ({
      ...path,
      d: path.pts.reduce((sum, p) => sum + depthOf(p), 0) / path.pts.length,
    })).sort((a, b) => a.d - b.d);

    const [shx, shy] = project([hip[0], 0, hip[2]]);
    g.fillStyle = 'rgba(0,0,0,.24)';
    g.beginPath();
    g.ellipse(shx, shy, 54, 14, 0, 0, Math.PI * 2);
    g.fill();

    g.lineCap = g.lineJoin = 'round';
    for (const { pts, kind } of paths) {
      if (mode === 'skeleton') {
        strokePath(pts, '#a9adb0', kind === 'torso' ? 15 : 10);
      } else if (kind === 'torso') {
        strokePath(pts, '#c94738', 25);
      } else if (kind === 'belt') {
        strokePath(pts, '#252c35', 15);
      } else {
        strokePath(pts, '#343d48', 18);
        // A small bright stripe makes the character readable at small sizes.
        strokePath(pts, '#70c5d4', 4, false);
      }
    }

    if (mode === 'stig') {
      // Gloves, boots, and a fully covered helmet/visor give the preview a
      // character silhouette without using an external game asset.
      for (const { pts } of paths.filter((path) => path.kind === 'limb')) {
        dot(pts[pts.length - 1], 7, '#70c5d4');
      }
      const head = add(headBase, v(1), W.head * 0.6);
      const [hx, hy] = project(head);
      const r = Math.max(12, W.head * 0.7 * SIZE * 0.32);
      g.save();
      g.translate(hx, hy);
      g.rotate(yaw * 0.12);
      g.fillStyle = '#d9e0e5';
      g.strokeStyle = '#080a0d';
      g.lineWidth = 4;
      g.beginPath(); g.ellipse(0, 0, r * 0.78, r, 0, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#11171e';
      g.beginPath(); g.ellipse(r * 0.22, -r * 0.05, r * 0.48, r * 0.62, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#70c5d4';
      g.lineWidth = 3;
      g.beginPath(); g.arc(0, 0, r * 0.82, -1.1, 1.1); g.stroke();
      g.restore();
    } else {
      const head = add(headBase, v(1), W.head * 0.6);
      const [hx, hy] = project(head);
      const r = Math.max(8, W.head * 0.7 * SIZE * 0.32);
      g.fillStyle = '#a9adb0';
      g.strokeStyle = '#000';
      g.lineWidth = 3;
      g.beginPath(); g.ellipse(hx, hy, r * 0.72, r, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    }
  }

  function draw(now) {
    requestAnimationFrame(draw);
    const dt = lastTime === null ? 0 : Math.min(100, now - lastTime);
    lastTime = now;
    const count = emote?.frames?.length || 0;
    if (emote && playing && count) {
      playhead += (dt / 1000) * emote.fps * speed;
      if (playhead >= count) {
        if (loop) playhead %= count;
        else { playhead = count - 1; playing = false; }
      }
    }
    g.clearRect(0, 0, SIZE, SIZE);
    drawFloor();
    if (emote && count) {
      const index = clamp(Math.floor(playhead), 0, count - 1);
      drawCharacter(emote.frames[index]);
    }
    if (now - lastTick > 80) {
      lastTick = now;
      onTick({ frame: count ? clamp(Math.floor(playhead), 0, count - 1) : 0, total: count, playing });
    }
  }

  requestAnimationFrame(draw);

  return {
    set(emote_) {
      const wasEmpty = !emote;
      emote = emote_;
      playhead = 0;
      lastTime = null;
      if (emote) {
        loop = emote.loop !== false;
        if (wasEmpty) playing = true;
      } else {
        playing = false;
      }
    },
    setPlaying(value) {
      if (!emote?.frames?.length) return;
      if (value && playhead >= emote.frames.length - 1 && !loop) playhead = 0;
      playing = Boolean(value);
      lastTime = null;
    },
    setLoop(value) { loop = Boolean(value); },
    setSpeed(value) { speed = clamp(Number(value) || 1, 0.25, 2); },
    setMode(value) { mode = value === 'skeleton' ? 'skeleton' : 'stig'; },
    seek(frame) {
      if (!emote?.frames?.length) return;
      playhead = clamp(Number(frame) || 0, 0, emote.frames.length - 1);
      lastTime = null;
    },
    getState() {
      return { frame: Math.floor(playhead), total: emote?.frames?.length || 0, playing, mode };
    },
    resetView() { yaw = 0.5; pitch = 0.12; },
  };
}
