// The three scenes. The page is complete without this file: it only adds motion and the demo.
const still = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = v => Math.min(1, Math.max(0, v));
const span = (p, from, to) => clamp((p - from) / (to - from));

/* Scene A: the note breaks into light and gathers as a post. Drawn from progress 0..1. */
function hero(flow) {
  const canvas = flow.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const replay = document.querySelector('[data-replay]');
  const gate = flow.querySelector('.gate svg');
  let particles = [];
  let elapsed = 0;
  let last = 0;
  let frame = 0;
  let visible = true;
  const length = 4800;

  // A small seeded generator keeps every run, and every screenshot, the same.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  function build() {
    const box = flow.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = box.width * ratio;
    canvas.height = box.height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const rects = selector =>
      [...flow.querySelectorAll(selector)].flatMap(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return [...range.getClientRects()].map(r => ({ x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height }));
      });
    const from = rects('.note .ink');
    const to = rects('.post .ink');
    const g = gate.getBoundingClientRect();
    const mid = { x: g.left - box.left + g.width / 2, y: g.top - box.top + g.height / 2 };
    const count = box.width < 600 ? 220 : 620;
    const point = list => {
      const r = list[Math.floor(random() * list.length)];
      return { x: r.x + random() * r.w, y: r.y + r.h * (0.2 + random() * 0.6) };
    };
    seed = 7;
    particles = from.length && to.length
      ? Array.from({ length: count }, () => {
          const a = point(from);
          return { a, b: point(to), m: { x: mid.x + (random() - 0.5) * 24, y: mid.y + (random() - 0.5) * 70 },
            delay: clamp((a.x / box.width) * 0.3 + random() * 0.08), size: 0.8 + random() * 1.8 };
        })
      : [];
  }

  function draw(p) {
    // The note fades while its words travel, then comes back: it stays in the vault as it was.
    const away = span(p, 0.22, 0.46) * (1 - span(p, 0.86, 1));
    flow.style.setProperty('--leave', String(1 - away * 0.82));
    flow.style.setProperty('--dim', String(1 - away * 0.6));
    flow.style.setProperty('--arrive', String(span(p, 0.68, 0.94)));
    flow.style.setProperty('--glow', String(span(p, 0.38, 0.52) * (1 - span(p, 0.68, 0.85))));
    const styles = getComputedStyle(document.documentElement);
    const colours = [styles.getPropertyValue('--lamp'), styles.getPropertyValue('--signal')];
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (p >= 1) return;
    particles.forEach((d, i) => {
      const t = span(p, 0.22 + d.delay * 0.7, 0.62 + d.delay);
      const alpha = Math.min(span(p, 0.2 + d.delay * 0.7, 0.28 + d.delay * 0.7), 1 - span(p, 0.86, 1));
      if (alpha <= 0) return;
      const e = t * t * (3 - 2 * t);
      // A quadratic curve whose control point makes it pass through the gate.
      const c = { x: 2 * d.m.x - (d.a.x + d.b.x) / 2, y: 2 * d.m.y - (d.a.y + d.b.y) / 2 };
      const q = 1 - e;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = colours[i % 2];
      ctx.beginPath();
      ctx.arc(q * q * d.a.x + 2 * q * e * c.x + e * e * d.b.x, q * q * d.a.y + 2 * q * e * c.y + e * e * d.b.y, d.size, 0, 7);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  function tick(now) {
    elapsed += last ? Math.min(now - last, 60) : 0;
    last = now;
    draw(clamp(elapsed / length));
    frame = elapsed < length && visible && !document.hidden ? requestAnimationFrame(tick) : 0;
  }
  function run() {
    cancelAnimationFrame(frame);
    last = 0;
    frame = requestAnimationFrame(tick);
  }
  function restart() {
    elapsed = 0;
    flow.classList.add('playing');
    build();
    draw(0);
    run();
  }
  function stop() {
    cancelAnimationFrame(frame);
    elapsed = length;
    flow.classList.remove('playing');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  const resume = () => { if (flow.classList.contains('playing') && elapsed < length && visible && !document.hidden) run(); };
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; resume(); }).observe(flow);
  document.addEventListener('visibilitychange', resume);
  let width = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth;
    // The particle paths belong to the old layout: start over if still running, otherwise rest.
    if (flow.classList.contains('playing') && elapsed < length) restart();
    else stop();
  });
  still.addEventListener('change', () => { if (still.matches) stop(); });
  replay.addEventListener('click', restart);
  if (!still.matches) document.fonts.ready.then(restart);

  // For screenshots: draw one moment and stay there.
  window.heroSeek = p => { cancelAnimationFrame(frame); elapsed = length; flow.classList.add('playing'); build(); draw(p); };
}

/* Scene B: publish demo. Nothing is sent and nothing is stored. */
function demo(root) {
  const steps = [...root.querySelectorAll('[data-step]')];
  const rail = [...root.querySelectorAll('.rail li')];
  const status = root.querySelector('[role=status]');
  const error = root.querySelector('.demo-error');
  const field = name => root.querySelector(`[name=${name}]`);
  const initial = Object.fromEntries(['title', 'tags', 'permlink', 'reward', 'community'].map(n => [n, field(n).value]));

  function show(index, focus = true) {
    steps.forEach((step, i) => (step.hidden = i !== index));
    rail.forEach((item, i) => (i === index ? item.setAttribute('aria-current', 'step') : item.removeAttribute('aria-current')));
    root.querySelectorAll('[data-title]').forEach(el => (el.textContent = field('title').value));
    root.querySelectorAll('[data-tags]').forEach(el => (el.textContent = field('tags').value));
    root.querySelectorAll('[data-permlink]').forEach(el => (el.textContent = field('permlink').value));
    // A post to your own blog has no category, so the plugin writes none into the note.
    root.querySelector('[data-category]').hidden = field('community').selectedIndex === 0;
    status.textContent = rail[index].dataset.say;
    error.textContent = '';
    if (focus) steps[index].querySelector('.btn-primary').focus({ preventScroll: true });
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-go]');
    if (!button) return;
    const next = Number(button.dataset.go);
    // The real window asks for these three before it publishes.
    if (next === 2) {
      const missing = ['permlink', 'title', 'tags'].filter(n => !field(n).value.trim());
      if (missing.length) {
        error.textContent = `${error.dataset.text} ${missing.join(', ')}`;
        field(missing[0]).focus();
        return;
      }
    }
    if (next === 0) Object.entries(initial).forEach(([n, v]) => (field(n).value = v));
    show(next);
  });
  root.querySelector('form').addEventListener('submit', event => event.preventDefault());
  show(0, false);
}

/* Scene C: comments leave the note as the page scrolls. */
function cut(section) {
  const track = section.querySelector('.cut-track');
  const before = section.querySelector('.cut-before');
  const tag = section.querySelector('.cut-tag');
  const content = section.querySelector('.cut-pin > .wrap');
  let width = innerWidth;
  let queued = false;

  function draw(p) {
    before.style.setProperty('--slide', String(span(p, 0.25, 0.45)));
    before.style.setProperty('--fold', String(span(p, 0.55, 0.78)));
    before.style.setProperty('--done', String(span(p, 0.8, 0.95)));
    before.classList.toggle('done', p >= 0.8);
    tag.textContent = tag.dataset[p < 0.25 ? 'found' : p < 0.8 ? 'cut' : 'done'];
  }
  function update() {
    queued = false;
    if (!section.classList.contains('scrolly')) return;
    const box = track.getBoundingClientRect();
    draw(clamp(-box.top / Math.max(1, box.height - innerHeight)));
  }
  // Pin the scene only where all of it fits on the screen. Otherwise show both notes in full.
  function mode() {
    section.classList.toggle('scrolly', !still.matches);
    if (!still.matches) {
      draw(0);
      if (content.offsetHeight + 32 > innerHeight) section.classList.remove('scrolly');
    }
    update();
  }
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
  // Phones change the height while scrolling, as the address bar moves: only a new width counts.
  addEventListener('resize', () => {
    if (innerWidth === width) return update();
    width = innerWidth;
    mode();
  });
  still.addEventListener('change', mode);
  mode();
  document.fonts.ready.then(mode);
}

const flow = document.querySelector('[data-flow]');
if (flow) hero(flow);
const demoRoot = document.querySelector('[data-demo]');
if (demoRoot) demo(demoRoot);
const cutSection = document.querySelector('[data-cut]');
if (cutSection) cut(cutSection);
