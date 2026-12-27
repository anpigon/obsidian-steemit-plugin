// The scenes. The page is complete without this file: it only adds motion and the demo.
import { playPause } from '../core/core.js';
import { hero, stream } from './flow.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = v => Math.min(1, Math.max(0, v));

/* Sharing rewards, with the rules and messages of the plugin. A weight of 10000 is 100%. */
const AUTHOR = 'your-name';
const MAX_BENEFICIARIES = 8;
const FULL_WEIGHT = 10000;
const SPLIT_NOTE = 'of the author rewards (curators are paid first).';

const isValidName = name => name.length <= 16 && name.split('.').every(part => /^[a-z][a-z0-9-]+[a-z0-9]$/.test(part));

// Read from the text, so that no floating point number is involved: `12.5` is 1250.
function parsePercentage(text) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const weight = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return weight >= 1 && weight <= FULL_WEIGHT ? weight : null;
}

function formatPercent(weight) {
  const rest = weight % 100;
  const decimals = rest ? `.${String(rest).padStart(2, '0').replace(/0$/, '')}` : '';
  return `${(weight - rest) / 100}${decimals}%`;
}

/* Returns the beneficiaries, or what is wrong and in which field of which row. */
function readRows(rows) {
  const beneficiaries = [];
  let total = 0;
  for (const [index, row] of rows.entries()) {
    const fail = (text, key = 'account') => ({ error: `Beneficiary ${index + 1}: ${text}`, index, key });
    const account = row.account.trim().replace(/^@/, '').trim();
    if (!account) return fail('enter an account name.');
    if (!isValidName(account)) return fail(`"${account}" is not an account name.`);
    if (account === AUTHOR) return fail(`"${account}" is the author, who gets the rest anyway.`);
    if (beneficiaries.some(other => other.account === account)) return fail(`"${account}" is listed twice.`);
    const weight = parsePercentage(row.percent);
    if (weight === null) return fail('enter a percentage from 0.01 to 100, with at most two decimals, such as 12.5.', 'percent');
    total += weight;
    beneficiaries.push({ account, weight });
  }
  if (total > FULL_WEIGHT) {
    return { error: `The percentages add up to ${formatPercent(total)}, which is more than 100%.`, index: 0, key: 'percent' };
  }
  return { beneficiaries: beneficiaries.sort((a, b) => (a.account < b.account ? -1 : 1)) };
}

function describeSplit(beneficiaries) {
  const rest = beneficiaries.reduce((left, { weight }) => left - weight, FULL_WEIGHT);
  return [{ account: AUTHOR, weight: rest }, ...beneficiaries]
    .map(({ account, weight }) => `@${account} ${formatPercent(weight)}`)
    .join(' · ');
}

// Text only: what was typed never becomes markup.
function make(tag, text, attributes = {}) {
  const el = document.createElement(tag);
  el.textContent = text;
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

/* Publish demo. Nothing is sent and nothing is stored. */
function demo(root) {
  const steps = [...root.querySelectorAll('[data-step]')];
  const rail = [...root.querySelectorAll('.rail li')];
  const status = root.querySelector('[role=status]');
  const error = root.querySelector('.demo-error');
  const field = name => root.querySelector(`[name=${name}]`);
  const initial = Object.fromEntries(['title', 'tags', 'permlink', 'reward', 'community'].map(n => [n, field(n).value]));
  const part = name => root.querySelector(`[data-${name}]`);
  const dialog = field('title').closest('.dialog');
  const preview = part('preview');
  const rowsEl = part('rows');
  const add = part('add');
  const split = part('split');
  const open = part('open-preview');
  const views = [...preview.querySelectorAll('[data-view]')];

  const rowEls = () => [...rowsEl.children];
  const input = (row, key) => row.querySelector(`[data-key=${key}]`);
  const rows = () => rowEls().map(row => ({ account: input(row, 'account').value, percent: input(row, 'percent').value }));
  const declines = () => field('reward').value === 'Decline payout';

  /* How the author rewards are shared. Empty without beneficiaries: then there is nothing to say. */
  function splitTexts() {
    if (!rowsEl.children.length) return [];
    if (declines()) return ['A post that declines its payout cannot have beneficiaries. Remove them.'];
    const read = readRows(rows());
    if (read.error) return [read.error];
    return [`Rewards split: ${describeSplit(read.beneficiaries)} ${SPLIT_NOTE}`, 'This cannot be changed after publishing.'];
  }
  function showSplit() {
    const texts = splitTexts();
    split.classList.toggle('wrong', texts.length === 1);
    // Not written again when nothing changed, or a screen reader would read it again.
    if (split.textContent !== texts.join('')) split.replaceChildren(...texts.map(text => make('p', text)));
  }
  function labelRows() {
    rowEls().forEach((row, i) => {
      const label = `Beneficiary ${i + 1}`;
      row.firstChild.textContent = label;
      input(row, 'account').setAttribute('aria-label', `${label} account`);
      input(row, 'percent').setAttribute('aria-label', `${label} percentage`);
      row.querySelector('button').setAttribute('aria-label', `Remove ${label.toLowerCase()}`);
    });
    add.disabled = rowsEl.children.length >= MAX_BENEFICIARIES;
    part('aside').hidden = !rowsEl.children.length;
    showSplit();
  }
  add.addEventListener('click', () => {
    if (rowsEl.children.length >= MAX_BENEFICIARIES) return;
    const row = make('div', '', { class: 'bene-row' });
    const text = (key, placeholder, mode) =>
      make('input', '', { 'data-key': key, placeholder, inputmode: mode, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const remove = make('button', 'Remove', { type: 'button', class: 'btn btn-quiet' });
    remove.addEventListener('click', () => {
      const i = rowEls().indexOf(row);
      row.remove();
      labelRows();
      const next = rowsEl.children[i] ?? rowsEl.children[i - 1];
      (next ? input(next, 'account') : add).focus();
    });
    row.append(make('span', ''), text('account', 'Account', 'text'), text('percent', 'Percent', 'decimal'), remove);
    rowsEl.append(row);
    labelRows();
    input(row, 'account').focus();
  });
  dialog.addEventListener('input', () => {
    error.textContent = '';
    showSplit();
  });
  field('reward').addEventListener('change', showSplit);

  function showView(name) {
    const rendered = name === 'rendered';
    part('source').hidden = rendered;
    part('rendered').hidden = !rendered;
    views.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === name)));
    part('note').textContent = rendered
      ? 'Rendered by Obsidian. Steemit can show the post differently. Code is not run, and embeds are shown as text.'
      : 'This is exactly the text that is sent.';
  }
  function openPreview() {
    // The same split into tags, and the same main tag, as the plugin sends.
    const tags = field('tags').value.split(/[\s,]+/).filter(Boolean);
    const community = field('community');
    const facts = [
      ['Title', field('title').value],
      ['Tags', tags.join(', ')],
      ['Posted to', community.selectedIndex ? `${community.value} (hive-000000)` : `My blog (${tags[0] || 'steemit'})`],
    ].map(([name, text]) => {
      const p = make('p', '');
      p.append(make('strong', `${name}: `), text || 'None');
      return p;
    });
    part('facts').replaceChildren(...facts, ...splitTexts().map(text => make('p', text)));
    showView('source');
    part('source').scrollTop = part('rendered').scrollTop = 0;
    dialog.hidden = true;
    preview.hidden = false;
    views[0].focus({ preventScroll: true });
    preview.scrollIntoView({ block: 'nearest' });
  }
  function closePreview() {
    preview.hidden = true;
    dialog.hidden = false;
    open.focus();
  }
  open.addEventListener('click', openPreview);
  part('close').addEventListener('click', closePreview);
  views.forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || preview.hidden || preview.closest('[data-step]').hidden) return;
    event.preventDefault();
    closePreview();
  });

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
      if (rowsEl.children.length) {
        if (declines()) {
          error.textContent = 'Nothing was sent, because a post that declines its payout cannot have beneficiaries. Remove them or choose other rewards.';
          field('reward').focus();
          return;
        }
        const read = readRows(rows());
        if (read.error) {
          error.textContent = `Nothing was sent. ${read.error}`;
          input(rowsEl.children[read.index], read.key).focus();
          return;
        }
      }
    }
    if (next === 0) {
      Object.entries(initial).forEach(([n, v]) => (field(n).value = v));
      rowsEl.replaceChildren();
      labelRows();
      preview.hidden = true;
      dialog.hidden = false;
    }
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
