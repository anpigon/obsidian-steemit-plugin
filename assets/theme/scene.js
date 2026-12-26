// The scenes. The page is complete without this file: it only adds motion and the demo.
import { playPause } from '../core/core.js';
import { hero, stream } from './flow.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = v => Math.min(1, Math.max(0, v));

/* Publish demo. Nothing is sent and nothing is stored. */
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
  // The fields are in no form element, so that no analytics script can report form events.
  show(0, false);

  // Step 3: the words go into the ring. Step 4: only what left the ring travels on.
  const sign = root.querySelector('[data-sign]');
  stream(sign, (box, local) => {
    const ring = local(sign.querySelector('.ring'));
    return [...sign.querySelectorAll('.sign-line')].map(line => {
      const a = local(line);
      const start = [a.x + a.w, a.cy];
      return [start, [start[0] + 60, start[1]], [ring.x - 60, ring.cy], [ring.x + 12, ring.cy]];
    });
  });
  const send = root.querySelector('[data-send]');
  stream(send, (box, local) => {
    const [a, b] = [...send.querySelectorAll('.end-box')].map(local);
    const down = b.y > a.y + a.h;
    return [-1, 0, 1].map(k => {
      const start = down ? [a.cx + k * 18, a.y + a.h] : [a.x + a.w, a.cy + k * 12];
      const end = down ? [b.cx + k * 18, b.y] : [b.x, b.cy + k * 12];
      const bend = down ? [k * 34, 0] : [0, k * 46];
      return [start, [start[0] + (end[0] - start[0]) / 3 + bend[0], start[1] + (end[1] - start[1]) / 3 + bend[1]], [start[0] + ((end[0] - start[0]) * 2) / 3 + bend[0], start[1] + ((end[1] - start[1]) * 2) / 3 + bend[1]], end];
    });
  });
}

/* The post is written as the page scrolls. The comments have no line to go to. */
function cut(section) {
  const track = section.querySelector('.cut-track');
  const before = section.querySelector('.cut-before');
  const after = section.querySelector('.cut-after');
  const tag = section.querySelector('.cut-tag');
  const content = section.querySelector('.cut-pin > .wrap');
  const source = [...before.querySelectorAll('.ln')];
  const sent = [...after.querySelectorAll('.ln, .cut-footer')];
  const comments = source.filter(line => line.matches('.gone') || line.querySelector('.gone-part'));
  let width = innerWidth;
  let queued = false;

  function draw(p) {
    const written = clamp((p - 0.08) / 0.77) * sent.length;
    sent.forEach((line, i) => line.classList.toggle('on', i < written));
    // Walk the note in step with the post: a comment lights up when the writing reaches it.
    const reached = clamp((p - 0.08) / 0.77) * source.length;
    source.forEach((line, i) => line.classList.toggle('read', i < reached));
    comments.forEach(line => line.classList.toggle('held', source.indexOf(line) < reached));
    section.classList.toggle('done', p >= 0.86);
    tag.textContent = tag.dataset[p < 0.08 ? 'found' : p < 0.86 ? 'cut' : 'done'];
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

/* The key stays in the box. Only signed words cross its edge. */
function keyFigure(figure) {
  stream(figure, (box, local) => {
    const ring = local(figure.querySelector('.ring'));
    const server = local(figure.querySelector('.kf-server'));
    const down = server.y > ring.y + ring.h;
    return [-1, 0, 1].map(k => {
      const start = down ? [ring.cx + k * 12, ring.y + ring.h] : [ring.x + ring.w, ring.cy + k * 10];
      const end = down ? [server.cx + k * 12, server.y] : [server.x, server.cy + k * 10];
      const mid = down ? [start[0] + k * 26, (start[1] + end[1]) / 2] : [(start[0] + end[0]) / 2, start[1] + k * 40];
      return [start, mid, mid, end];
    });
  });
}

/* The light of the first screen comes back and gathers at the install button. */
function finale(section) {
  stream(section, (box, local) => {
    const button = local(section.querySelector('.btn-primary'));
    const end = [button.cx, button.cy];
    return [0.08, 0.34, 0.66, 0.92].flatMap(f => [
      [[-20, box.height * f], [box.width * 0.22, box.height * f], [button.x - 180, button.cy], end],
      [[box.width + 20, box.height * (1 - f)], [box.width * 0.78, box.height * (1 - f)], [button.x + button.w + 180, button.cy], end],
    ]);
  });
}

const stage = document.querySelector('[data-stage]');
if (stage) {
  const run = hero(stage);
  playPause(stage.querySelector('[data-stage-toggle]'), paused => run.pause(paused));
}
const demoRoot = document.querySelector('[data-demo]');
if (demoRoot) demo(demoRoot);
const cutSection = document.querySelector('[data-cut]');
if (cutSection) cut(cutSection);
const figure = document.querySelector('[data-keyfig]');
if (figure) keyFigure(figure);
const end = document.querySelector('[data-finale]');
if (end) finale(end);

// The small scenes move only while they are on screen.
const seen = new IntersectionObserver(entries => entries.forEach(e => e.target.classList.toggle('live', e.isIntersecting && !document.hidden)));
const tiles = [...document.querySelectorAll('.tile')];
tiles.forEach(tile => seen.observe(tile));
document.addEventListener('visibilitychange', () => {
  tiles.forEach(tile => {
    seen.unobserve(tile);
    if (document.hidden) tile.classList.remove('live');
    else seen.observe(tile);
  });
});
