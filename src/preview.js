// 3D preview of an emote, drawn with plain canvas 2D (no WebGL, no deps).
//
// Uses the bone lengths and body widths measured from the clip, so the figure has
// the same proportions as the person in the video instead of a fixed stick rig.

import { AXES, BONES } from './rig.js';

const SIZE = 600;

// Fallbacks for emote files without measured proportions.
const DEFAULT_LENGTHS = [
  0.5, 0.45, 0.35, 0.32, 0.12, 0.35, 0.32, 0.12, 0.5, 0.5, 0.15, 0.5, 0.5, 0.15,
];
const DEFAULT_WIDTHS = { hips: 0.13, shoulders: 0.22, head: 0.16 };

export function createPreview(canvas) {
  const g = canvas.getContext('2d');
  let yaw = 0.5;
  let pitch = 0.12;
  let lastX = 0;
  let lastY = 0;
  let emote = null;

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
    const s = SIZE * 0.32 * (1 / (1 - z * 0.35));
    return [SIZE / 2 + x * s, SIZE * 0.8 - y * s];
  }

  const depthOf = (p) => {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const z0 = p[0] * sy + p[2] * cy;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    return p[1] * sp + z0 * cp;
  };

  function draw(now) {
    requestAnimationFrame(draw);
    g.clearRect(0, 0, SIZE, SIZE);
    drawFloor();
    if (!emote) return;

    const frame = emote.frames[Math.floor(now / 1000 * emote.fps) % emote.frames.length];
    if (!frame) return;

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

    const chain = (p, ids) =>
      ids.reduce(
        (c, id, k) => [...c, add(c[c.length - 1], v(id), L[id])],
        [p]
      );

    const paths = [
      [hip, chest],
      [shL, shR],
      [hipL, hipR],
      chain(shL, [2, 3, 4]),
      chain(shR, [5, 6, 7]),
      chain(hipL, [8, 9, 10]),
      chain(hipR, [11, 12, 13]),
    ]
      .map((pts) => ({ pts, d: pts.reduce((a, p) => a + depthOf(p), 0) / pts.length }))
      .sort((a, b) => a.d - b.d);

    // Shadow under the hips.
    const [shx, shy] = project([hip[0], 0, hip[2]]);
    g.fillStyle = 'rgba(0,0,0,.22)';
    g.beginPath();
    g.ellipse(shx, shy, 54, 14, 0, 0, Math.PI * 2);
    g.fill();

    g.lineCap = g.lineJoin = 'round';
    for (const { pts } of paths) {
      for (const [width, color] of [
        [26, '#000'],
        [20, '#a9adb0'],
      ]) {
        g.lineWidth = width;
        g.strokeStyle = color;
        g.beginPath();
        pts.forEach((p, i) => {
          const [x, y] = project(p);
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        });
        g.stroke();
      }
    }

    // Head, sized from the ear-to-ear distance in the clip.
    const head = add(headBase, v(1), W.head * 0.6);
    const [hx, hy] = project(head);
    const r = Math.max(8, W.head * 0.7 * SIZE * 0.32);
    g.fillStyle = '#a9adb0';
    g.strokeStyle = '#000';
    g.lineWidth = 3;
    g.beginPath();
    g.ellipse(hx, hy, r * 0.72, r, 0, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }

  function drawFloor() {
    g.strokeStyle = 'rgba(244,244,244,.35)';
    g.lineWidth = 1;
    for (let i = -3; i <= 3; i++) {
      const a = project([i * 0.5, 0, -1.2]);
      const b = project([i * 0.5, 0, 1.2]);
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.stroke();
      const c = project([-1.2, 0, i * 0.5]);
      const d = project([1.2, 0, i * 0.5]);
      g.beginPath();
      g.moveTo(c[0], c[1]);
      g.lineTo(d[0], d[1]);
      g.stroke();
    }
  }

  requestAnimationFrame(draw);

  return {
    set(emote_) {
      emote = emote_;
    },
    resetView() {
      yaw = 0.5;
      pitch = 0.12;
    },
  };
}
