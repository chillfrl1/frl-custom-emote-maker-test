// 3D preview of an emote, drawn with plain canvas 2D (no WebGL, no deps).

import { AXES, BONES } from './rig.js';

const SIZE = 600;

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
    const f = 1 / (1 + z * 0.35);
    const s = SIZE * 0.32 * f;
    return [SIZE / 2 - x * s, SIZE * 0.8 - y * s];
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

    const f = emote.frames[Math.floor(now / 1000 * emote.fps) % emote.frames.length];
    if (!f) return;
    const v = (i) => f.slice(3 + 3 * i, 6 + 3 * i);
    const axis = (i) => v(BONES.length + i);

    const hip = [f[0], f[1], f[2]];
    const top = add(hip, v(0), 0.65);
    const sL = add(top, axis(1), -0.22);
    const sR = add(top, axis(1), 0.22);
    const hL = add(hip, axis(0), -0.13);
    const hR = add(hip, axis(0), 0.13);
    const arm = [0.35, 0.32, 0.12];
    const leg = [0.5, 0.5, 0.15];

    const chain = (p, ids, lengths) =>
      ids.reduce((c, id, k) => [...c, add(c[c.length - 1], v(id), lengths[k])], [p]);

    const paths = [
      [hip, top],
      [sL, sR],
      [hL, hR],
      chain(sL, [2, 3, 4], arm),
      chain(sR, [5, 6, 7], arm),
      chain(hL, [8, 9, 10], leg),
      chain(hR, [11, 12, 13], leg),
    ]
      .map((pts) => ({ pts, d: pts.reduce((a, p) => a + depthOf(p), 0) / pts.length }))
      .sort((a, b) => a.d - b.d);

    // Shadow on the floor, under the hips.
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

    const [hx, hy] = project(add(top, v(1), 0.3));
    g.fillStyle = '#a9adb0';
    g.strokeStyle = '#000';
    g.lineWidth = 3;
    g.beginPath();
    g.roundRect(hx - 30, hy - 34, 60, 68, 24);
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
