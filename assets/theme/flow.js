// The light of this site: letters of a note come apart, pass the signing ring and gather as a post.
// Every frame is a pure function of time, so a still frame and a running one are drawn the same way.
const still = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = t => t * t * (3 - 2 * t);
const PALE = '#cfe0ff';
const SIGNAL = '#56c8ff';
const WARM = '#ff9d4f';

// A small seeded generator keeps every run, and every screenshot, the same.
function seeded(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

function sprite(colour) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, colour + 'aa');
  g.addColorStop(0.35, colour + '33');
  g.addColorStop(1, colour + '00');
  x.fillStyle = g;
  x.fillRect(0, 0, 32, 32);
  return c;
}

/** Sizes a canvas to its element. Returns the context and the size in CSS pixels. */
function fit(canvas, maxRatio) {
  const box = canvas.getBoundingClientRect();
  const ratio = Math.min(devicePixelRatio || 1, maxRatio);
  canvas.width = Math.round(box.width * ratio);
  canvas.height = Math.round(box.height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineCap = 'round';
  return { ctx, box, w: box.width, h: box.height };
}

/** Calls frame(seconds) only while the element is on screen, the tab is shown and nobody paused it. */
function loop(element, frame) {
  let id = 0;
  let last = 0;
  let time = 0;
  let visible = false;
  let paused = false;
  const tick = now => {
    time += last ? Math.min(now - last, 50) / 1000 : 0;
    last = now;
    frame(time);
    id = requestAnimationFrame(tick);
  };
  const sync = () => {
    const run = visible && !paused && !document.hidden && !still.matches;
    element.classList.toggle('live', run);
    if (run && !id) {
      last = 0;
      id = requestAnimationFrame(tick);
    } else if (!run && id) {
      cancelAnimationFrame(id);
      id = 0;
    }
  };
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(element);
  document.addEventListener('visibilitychange', sync);
  still.addEventListener('change', sync);
  return {
    pause(value) {
      paused = value;
      sync();
    },
    seek(t) {
      paused = true;
      sync();
      time = t;
      frame(t);
    },
    reset() {
      time = 0;
    },
  };
}

/* ───────── the first screen ───────── */

const CYCLE = 11.5;
const START = 1.3; // the first letters leave
const LOOSEN = 0.7; // a letter turns into light and trembles before it goes
const SWEEP = 1.9; // time the wave needs to cross a line
const TRAVEL = 2.1; // flight of one particle
const SETTLE = 0.9; // particles hold the shape of the letters before the text takes over

export function hero(stage) {
  const canvas = stage.querySelector('canvas');
  const ring = stage.querySelector('.ring');
  const noteLines = [...stage.querySelectorAll('.note .ink')];
  const postLines = [...stage.querySelectorAll('.post .ink')];
  const memo = stage.querySelector('.memo');
  const chips = stage.querySelector('.post .tags');
  const sprites = [sprite(PALE), sprite(SIGNAL), sprite(WARM)];
  let view = null;
  let parts = [];
  let note = null;
  let gate = null;
  let vertical = false;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, force: 0, on: false };

  /** Draws the words of an element off screen and returns the points that are inside a letter. */
  function glyphs(element, origin, step) {
    const range = document.createRange();
    range.selectNodeContents(element);
    const rect = range.getBoundingClientRect();
    const style = getComputedStyle(element);
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.ceil(rect.width));
    off.height = Math.max(1, Math.ceil(rect.height));
    const x = off.getContext('2d', { willReadFrequently: true });
    x.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    if (style.letterSpacing !== 'normal') x.letterSpacing = style.letterSpacing;
    x.textBaseline = 'middle';
    x.fillText(element.textContent, 0, off.height / 2);
    const data = x.getImageData(0, 0, off.width, off.height).data;
    const points = [];
    for (let j = 0; j < off.height; j += step)
      for (let i = 0; i < off.width; i += step)
        if (data[(j * off.width + i) * 4 + 3] > 110)
          points.push({ x: rect.left - origin.left + i, y: rect.top - origin.top + j, f: i / off.width });
    return points;
  }

  function build() {
    view = fit(canvas, 1.5);
    const origin = view.box;
    const random = seeded(11);
    vertical = matchMedia('(max-width: 860px)').matches;
    const count = vertical ? 1100 : view.w < 1100 ? 2000 : 3000;
    const g = ring.getBoundingClientRect();
    gate = { x: g.left - origin.left + g.width / 2, y: g.top - origin.top + g.height / 2, r: g.width / 2 };

    // Leaders leave from the far end of a line and land at the start of a line of the post.
    const gather = (lines, key) =>
      lines.filter(el => el.offsetParent).flatMap((el, line) => glyphs(el, origin, 2).map(p => ({ ...p, line, k: key(p.f) * SWEEP + line * 0.16 })));
    const from = gather(noteLines, f => 1 - f);
    const to = gather(postLines, f => f);
    from.sort((a, b) => a.k - b.k);
    to.sort((a, b) => a.k - b.k);
    const n = Math.min(count, from.length, to.length);
    parts = Array.from({ length: n }, (_, i) => {
      const a = from[Math.floor(((i + random() * 0.9) / n) * from.length)];
      const b = to[Math.floor(((i + random() * 0.9) / n) * to.length)];
      const roll = random();
      const z = roll < 0.28 ? 0 : roll < 0.93 ? 1 : 2;
      return {
        a, b, z,
        leave: START + a.k + random() * 0.12,
        arrive: START + b.k + TRAVEL + random() * 0.12,
        gx: (random() - 0.5) * gate.r * 0.8,
        gy: (random() - 0.5) * gate.r * 0.8,
        wave: random() * 6.283,
        amp: (z === 0 ? 46 : z === 1 ? 22 : 62) * (0.4 + random()),
      };
    });
    const m = memo.getBoundingClientRect();
    const look = getComputedStyle(memo);
    note = { x: m.left - origin.left + m.width / 2, y: m.top - origin.top + m.height / 2, w: m.width, h: m.height, font: `700 ${look.fontSize} ${look.fontFamily}` };
  }

  // Where one particle is at time t: note → ring → post, on two curves that join smoothly.
  const out = [0, 0, 0];
  function place(d, t) {
    const span = d.arrive - d.leave;
    const u = clamp((t - d.leave) / span);
    if (u === 0) {
      // Still a letter: it trembles more and more before it lets go.
      const k = clamp((t - d.leave + LOOSEN) / LOOSEN);
      out[0] = d.a.x + Math.sin(d.wave * 9 + t * 13) * k * k * 3.2;
      out[1] = d.a.y + Math.cos(d.wave * 7 + t * 11) * k * k * 3.2;
      out[2] = 0;
      return out;
    }
    const e = u * u * (3 - 2 * u);
    const first = e < 0.5;
    const s = first ? e * 2 : (e - 0.5) * 2;
    const q = 1 - s;
    const mx = gate.x + d.gx;
    const my = gate.y + d.gy;
    const p0 = first ? d.a : { x: mx, y: my };
    const p3 = first ? { x: mx, y: my } : d.b;
    const lean = vertical ? [0, (p3.y - p0.y) * 0.5] : [(p3.x - p0.x) * 0.5, 0];
    const c1x = p0.x + lean[0];
    const c1y = p0.y + lean[1];
    const c2x = p3.x - lean[0];
    const c2y = p3.y - lean[1];
    let x = q * q * q * p0.x + 3 * q * q * s * c1x + 3 * q * s * s * c2x + s * s * s * p3.x;
    let y = q * q * q * p0.y + 3 * q * q * s * c1y + 3 * q * s * s * c2y + s * s * s * p3.y;
    // Loose and restless before the ring, one orderly stream after it.
    const loose = Math.sin(3.14159 * s) * (first ? d.amp : d.amp * 0.22);
    const w = d.wave + (first ? s * 7 + t * 1.7 : s * 3);
    x += Math.sin(w) * loose * (vertical ? 1 : 0.35);
    y += Math.cos(w * 1.3) * loose * (vertical ? 0.35 : 1);
    if (pointer.force > 0.01) {
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const near = 1 - Math.sqrt(dx * dx + dy * dy) / 170;
      if (near > 0) {
        const push = near * near * pointer.force * Math.sin(3.14159 * u) * 1.1;
        x += dx * push;
        y += dy * push;
      }
    }
    out[0] = x;
    out[1] = y;
    out[2] = e;
    return out;
  }

  const WIDTH = [1.4, 2.3, 4.4];
  const DIM = [0.45, 0.95, 0.75];

  function dust(t, ctx) {
    // Faint motes keep moving through the ring, also while the post is at rest.
    const n = vertical ? 40 : 90;
    ctx.fillStyle = SIGNAL;
    for (let i = 0; i < n; i++) {
      const u = (i * 0.618 + t * (0.035 + (i % 7) * 0.006)) % 1;
      const wide = Math.sin(3.14159 * u);
      const off = Math.sin(i * 12.9) * (1 - wide * 0.82) * (vertical ? view.w * 0.45 : view.h * 0.42) + Math.sin(t + i) * 6;
      const x = vertical ? gate.x + off : u * view.w;
      const y = vertical ? u * view.h : gate.y + off;
      ctx.globalAlpha = 0.18 + 0.4 * wide;
      ctx.fillRect(x, y, 1.6, 1.6);
    }
  }

  function draw(t, frozen = false) {
    const { ctx } = view;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, view.w, view.h);
    ctx.globalCompositeOperation = 'lighter';
    pointer.force += ((pointer.on ? 1 : 0) - pointer.force) * 0.08;
    pointer.x += (pointer.tx - pointer.x) * 0.16;
    pointer.y += (pointer.ty - pointer.y) * 0.16;

    // The words themselves are real text. It is wiped where letters have left and shown where they landed.
    const back = frozen ? 0 : clamp((t - 6.5) / 1.1);
    const over = frozen ? 0 : clamp((t - 10.4) / 1);
    noteLines.forEach((el, line) => {
      const gone = frozen ? 0 : back > 0 ? 0 : clamp((t - START + LOOSEN - line * 0.16) / SWEEP);
      el.style.clipPath = gone ? `inset(-20% ${gone * 100}% -20% -2%)` : 'none';
      el.style.opacity = back > 0 ? String(back) : '1';
    });
    postLines.forEach((el, line) => {
      const shown = frozen ? 1 : clamp((t - START - TRAVEL - SETTLE - line * 0.16) / SWEEP);
      el.style.clipPath = shown < 1 ? `inset(-20% ${(1 - shown) * 102}% -20% -2%)` : 'none';
      el.style.opacity = String(1 - over);
    });

    // The tags of the post show up with its title, not before.
    chips.style.opacity = String(frozen ? 1 : clamp((t - START - TRAVEL - SETTLE - 0.6) / 0.6) * (1 - over));

    dust(t, ctx);

    // One path for each look keeps thousands of particles cheap.
    const paths = new Map();
    const glow = [];
    let crossing = 0;
    // Once the post stands, a thin stream keeps running from the note to it.
    const calm = frozen ? 0 : clamp((t - 6.6) / 1.2) * (1 - over);
    for (let i = 0; i < parts.length; i++) {
      const d = parts[i];
      let now = t;
      let fade = 1;
      if (frozen) {
        if (d.a.f < 0.56) continue;
        now = d.leave + (d.arrive - d.leave) * (0.24 + ((i * 0.618) % 1) * 0.62);
      } else {
        if (now < d.leave - LOOSEN) continue;
        fade = 1 - clamp((now - d.arrive - SETTLE) / 0.45);
        if (fade <= 0) {
          if (!calm || i % 5) continue;
          const u = (i * 0.618 + t * 0.14) % 1;
          if (u < 0.26 || u > 0.74) continue;
          now = d.leave + (d.arrive - d.leave) * u;
          fade = calm * 0.9;
        }
      }
      const [x0, y0] = place(d, now - (d.z === 2 ? 0.035 : 0.022));
      const [x, y, e] = place(d, now);
      const colour = e < 0.5 ? 0 : 1;
      const landed = e > 0.995;
      const z = landed || e === 0 ? 1 : d.z;
      if (Math.abs(e - 0.5) < 0.06) crossing++;
      const level = fade > 0.66 ? 2 : fade > 0.33 ? 1 : 0;
      const key = colour * 9 + z * 3 + level;
      let path = paths.get(key);
      if (!path) paths.set(key, (path = new Path2D()));
      path.moveTo(x0, y0);
      path.lineTo(x + 0.1, y);
      if (!landed && (i % 13 === 0 || (d.z === 2 && e > 0.05))) glow.push(x, y, colour, d.z === 2 ? 30 : 16);
    }
    for (const [key, path] of paths) {
      const colour = Math.floor(key / 9);
      const z = Math.floor(key / 3) % 3;
      ctx.strokeStyle = colour ? SIGNAL : PALE;
      ctx.lineWidth = WIDTH[z];
      ctx.globalAlpha = DIM[z] * [0.25, 0.55, 1][key % 3];
      ctx.stroke(path);
    }

    ctx.globalAlpha = 0.75;
    for (let i = 0; i < glow.length; i += 4) {
      const size = glow[i + 3];
      ctx.drawImage(sprites[glow[i + 2]], glow[i] - size / 2, glow[i + 1] - size / 2, size, size);
    }
    comment(frozen ? 2.95 : t, ctx);
    stage.style.setProperty('--glow', String(frozen ? 0.8 : clamp(crossing / (parts.length * 0.06 || 1))));
  }

  // The comment line lifts off like the others, hits the ring and drops.
  function comment(t, ctx) {
    const age = t - START - 0.25;
    if (age <= 0 || age > 3.6 || !note) return;
    const HIT = 1.3;
    // The wall is the near side of the ring.
    const hx = vertical ? gate.x : gate.x - gate.r - note.w / 2 - 6;
    const hy = vertical ? gate.y - gate.r - note.h / 2 - 2 : gate.y + gate.r * 0.85;
    let x;
    let y;
    let tilt = 0;
    let fade = 1;
    if (age < HIT) {
      const k = ease(age / HIT);
      x = note.x + (hx - note.x) * k;
      y = note.y + (hy - note.y) * k - Math.sin(3.14159 * k) * (vertical ? 0 : 46);
    } else {
      const fall = age - HIT;
      x = hx - (vertical ? 46 : 70) * fall;
      y = hy - (vertical ? 30 : 90) * fall + 90 * fall * fall;
      tilt = -0.32 * fall;
      fade = 1 - clamp((fall - 1.1) / 1.1);
      if (fall < 0.6) {
        const sparks = new Path2D();
        const sx = vertical ? gate.x : gate.x - gate.r;
        const sy = vertical ? gate.y - gate.r : hy;
        for (let i = 0; i < 18; i++) {
          const angle = (vertical ? -1.57 : 3.14) + (i / 17 - 0.5) * 2.6;
          const near = 8 + fall * (60 + (i % 5) * 34);
          sparks.moveTo(sx + Math.cos(angle) * near, sy + Math.sin(angle) * near);
          sparks.lineTo(sx + Math.cos(angle) * (near + 9), sy + Math.sin(angle) * (near + 9));
        }
        ctx.strokeStyle = WARM;
        ctx.lineWidth = 2;
        ctx.globalAlpha = 1 - fall / 0.6;
        ctx.stroke(sparks);
        ctx.drawImage(sprites[2], sx - 34, sy - 34, 68, 68);
      }
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.globalAlpha = fade * clamp(age / 0.2);
    ctx.globalCompositeOperation = 'source-over';
    ctx.font = note.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#3b2413';
    ctx.fillRect(-note.w / 2, -note.h / 2, note.w, note.h);
    ctx.strokeStyle = WARM;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-note.w / 2, -note.h / 2, note.w, note.h);
    ctx.fillStyle = WARM;
    ctx.fillText(memo.textContent, 0, 1);
    ctx.restore();
  }

  const run = loop(stage, t => {
    if (!view) return;
    const start = performance.now();
    draw(t % CYCLE);
    window.heroStats?.push(performance.now() - start);
  });

  function prepare() {
    stage.classList.add('playing');
    build();
    if (still.matches) draw(3.4, true);
    else draw(0);
  }

  stage.addEventListener('pointermove', event => {
    pointer.tx = event.clientX - view.box.left;
    pointer.ty = event.clientY - stage.getBoundingClientRect().top;
    if (!pointer.on) {
      pointer.x = pointer.tx;
      pointer.y = pointer.ty;
    }
    pointer.on = true;
  });
  for (const type of ['pointerleave', 'pointercancel', 'pointerup']) stage.addEventListener(type, () => (pointer.on = false));

  let width = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth;
    prepare();
  });
  still.addEventListener('change', () => {
    run.reset();
    prepare();
  });

  // The letters can only be measured once the display font is there.
  Promise.all(postLines.concat(noteLines).map(el => document.fonts.load(`${getComputedStyle(el).fontWeight} 20px "Steemit Display"`, el.textContent)))
    .catch(() => {})
    .then(() => document.fonts.ready)
    .then(prepare);

  // For screenshots: draw one moment and stay there.
  window.heroSeek = t => {
    build();
    run.seek(t);
  };
  return run;
}

/* ───────── the same light elsewhere: a stream along curves ───────── */

/**
 * Particles travel along the curves returned by paths(box). A curve is a list of points relative to
 * the canvas: [start, control, control, end].
 */
export function stream(element, paths) {
  const canvas = element.querySelector('canvas');
  if (!canvas) return;
  const head = sprite(SIGNAL);
  let view = null;
  let curves = [];
  const at = (c, s, axis) => {
    const q = 1 - s;
    return q * q * q * c[0][axis] + 3 * q * q * s * c[1][axis] + 3 * q * s * s * c[2][axis] + s * s * s * c[3][axis];
  };
  function build() {
    view = fit(canvas, 1.5);
    const box = view.box;
    const local = node => {
      const r = node.getBoundingClientRect();
      return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height, cx: r.left - box.left + r.width / 2, cy: r.top - box.top + r.height / 2 };
    };
    curves = paths(box, local);
  }
  function draw(t) {
    if (!view) return;
    const { ctx } = view;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, view.w, view.h);
    ctx.globalCompositeOperation = 'lighter';
    const random = seeded(23);
    const trail = new Path2D();
    const thin = new Path2D();
    const heads = [];
    const n = view.w < 500 ? 26 : 46;
    for (let k = 0; k < curves.length; k++) {
      const c = curves[k];
      for (let i = 0; i < n; i++) {
        const u = (random() + t * (0.17 + random() * 0.12)) % 1;
        const spread = (random() - 0.5) * 22 * Math.sin(3.14159 * u);
        const from = Math.max(0, u - 0.05);
        const path = i % 3 ? thin : trail;
        path.moveTo(at(c, from, 0), at(c, from, 1) + spread);
        const x = at(c, u, 0);
        const y = at(c, u, 1) + spread;
        path.lineTo(x + 0.1, y);
        if (i % 9 === 0) heads.push(x, y);
      }
    }
    ctx.strokeStyle = SIGNAL;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1.2;
    ctx.stroke(thin);
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 2.4;
    ctx.stroke(trail);
    for (let i = 0; i < heads.length; i += 2) ctx.drawImage(head, heads[i] - 12, heads[i + 1] - 12, 24, 24);
  }
  const run = loop(element, draw);
  // A step of the demo is hidden until it is chosen, so measure whenever the size changes.
  new ResizeObserver(() => {
    if (!canvas.offsetWidth) return;
    build();
    draw(2.4);
  }).observe(canvas);
  return run;
}
