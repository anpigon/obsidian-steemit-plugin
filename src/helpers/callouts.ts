// Writes callouts and ==highlights== as markdown that Steemit shows. It follows what Obsidian
// shows as one of them, and leaves the text as it is where that is in doubt.

import { CODE, ESCAPED, maskCode } from './comments';

/** Text from `start` to `end` that is replaced by `insert`. */
interface Edit {
  start: number;
  end: number;
  insert: string;
}

interface Line {
  start: number;
  /** Without the line end. */
  text: string;
  eol: string;
  /** How many quote marks are before the content. */
  depth: number;
  /** Where the content starts, after quote marks, list markers and indent. */
  content: number;
  /** A list marker comes before the last quote mark, so that the inner quotes are new. */
  newItem: boolean;
  /** The content follows a list marker. */
  listed: boolean;
  /** Indented too far to be a quote. */
  indented: boolean;
}

const BULLET = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]{1,4}(?=[^ \t])|[ \t]*$)/;
const TASK = /^\[.\][ \t]+/;
const HEADING = /^#{1,6}(?:[ \t]|$)/;
const RULE = /^(?:([-*_])(?:[ \t]*\1){2,}|=+|-+)[ \t]*$/;
const FENCE = /^(?:`{3}|~{3})/;
const CALLOUT = /^\[!([^[\]|]*)(?:\|[^\]]*)?\][+-]?(?=[ \t]|$)/;
const DELIMITER_ROW = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
// Lines that start HTML which goes on to a blank line, or to its end.
const HTML_BLOCK =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[\s/>]|$)/i;
const LONE_TAG = /^<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>[ \t]*$/i;
const RAW_HTML = /^<(script|pre|style|textarea)(?=[\s>]|$)/i;
// Indented as far as code, after the quote marks.
const DEEP = /^(?: {0,3}>[ ]?)*(?: {4}| {0,3}\t)/;
const VOID_TAGS = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;

function parseLines(text: string) {
  const lines: Line[] = [];
  /** The columns of the text of the open list items. */
  let columns: number[] = [];
  let start = 0;
  for (const raw of text.split(/(?<=\n)/)) {
    const line = /\r?\n$/.exec(raw)?.[0] ?? '';
    const body = raw.slice(0, raw.length - line.length);
    let position = 0;
    let depth = 0;
    let newItem = false;
    let marker = false;
    let listed = false;
    let indented = false;
    for (;;) {
      const space = /^[ \t]*/.exec(body.slice(position))?.[0] ?? '';
      const rest = body.slice(position + space.length);
      let width = 0;
      for (const char of space) width += char === '\t' ? 4 - (width % 4) : 1;
      if (rest.startsWith('>')) {
        const allowed = depth || listed ? 3 : (columns.at(-1) ?? 0) + 3;
        if (width > allowed) {
          indented = true;
          break;
        }
        depth++;
        newItem ||= marker;
        listed = false;
        position += space.length + 1;
        if (body[position] === ' ') position++;
        continue;
      }
      const item = BULLET.exec(rest);
      if (item && !RULE.test(rest)) {
        if (!depth) {
          columns = columns.filter(column => column <= width);
          columns.push(width + item[0].length);
        }
        marker = true;
        listed = true;
        position += space.length + item[0].length;
        position += TASK.exec(body.slice(position))?.[0].length ?? 0;
        continue;
      }
      // Text that is not indented ends the lists, after a blank line at the latest.
      if (!depth && !marker && rest && !width) columns = [];
      // One space after a quote mark is a part of the mark. More of them belong to the content.
      if (!depth || listed) position += space.length;
      break;
    }
    lines.push({
      start,
      text: body,
      eol: line,
      depth,
      content: position,
      newItem,
      listed,
      indented,
    });
    start += raw.length;
  }
  return lines;
}

const contentOf = (line: Line) => line.text.slice(line.content);

/** Whether a line with fewer quote marks ends the quote instead of going on with its text. */
function endsQuote(line: Line) {
  const rest = contentOf(line);
  const first = /^(?:[-*+]|1[.)])(?:[ \t]|$)/;
  return (
    HEADING.test(rest) ||
    (RULE.test(rest) && !rest.startsWith('=')) ||
    FENCE.test(rest) ||
    (line.listed && first.test(line.text.slice(line.text.search(/[^ \t>]/))))
  );
}

/** The lines of `$$` formulas and of HTML, where markdown is not read. */
function findRawLines(lines: Line[], mask: string) {
  const raw = new Set<number>();
  /** What ends the open block. An empty string stands for a blank line. */
  let until: string | RegExp | undefined;
  /** The quote depth of the line that opened the block. */
  let openedIn = 0;
  /** The deepest quote since the last empty line. */
  let quoted = 0;
  for (const [index, line] of lines.entries()) {
    const rest = contentOf(line);
    quoted = line.text.trim() ? Math.max(quoted, line.depth) : 0;
    // Obsidian can end a quote with a deeply indented line, and show it as code.
    if (line.depth < quoted && DEEP.test(line.text)) raw.add(index);
    if (until !== undefined) {
      if (until === '') {
        // An empty list item or quote of another depth does not end it.
        if (rest.trim() || line.listed || line.depth !== openedIn) raw.add(index);
        else until = undefined;
      } else {
        raw.add(index);
        if (typeof until === 'string' ? rest.includes(until) : until.test(rest)) until = undefined;
      }
      continue;
    }
    // Obsidian takes lines without the marks or the indent into a fence of a quote or a list.
    const fence = FENCE.exec(rest.trimStart())?.[0];
    if (fence && (line.depth || line.listed || /^[ \t]/.test(line.text))) {
      for (let next = index + 1; next < lines.length && lines[next].text.trim(); next++) {
        raw.add(next);
        if (contentOf(lines[next]).trimStart().startsWith(fence)) break;
      }
      continue;
    }
    if (mask[line.start + line.content] === CODE) continue;
    if (rest.startsWith('$$')) {
      raw.add(index);
      if (!rest.slice(2).includes('$$')) until = '$$';
    } else if (rest.startsWith('<!--')) {
      raw.add(index);
      if (!rest.includes('-->')) until = '-->';
    } else if (RAW_HTML.test(rest)) {
      raw.add(index);
      const end = new RegExp(`</${RAW_HTML.exec(rest)?.[1]}>`, 'i');
      if (!end.test(rest)) until = end;
    } else if (
      HTML_BLOCK.test(rest) ||
      (LONE_TAG.test(rest) && (line.listed || !lines[index - 1]?.text.slice(line.content).trim()))
    ) {
      raw.add(index);
      until = '';
      openedIn = line.depth;
    }
  }
  return raw;
}

interface Callout {
  /** The index of the title line. */
  index: number;
  /** Where `[!type]` starts in the line. */
  bracket: number;
  /** Where the title starts in the line. */
  title: number;
  type: string;
}

function findCallouts(lines: Line[], mask: string, raw: Set<number>) {
  const callouts: Callout[] = [];
  /** How many quotes are open. */
  let open = 0;
  for (const [index, line] of lines.entries()) {
    const rest = contentOf(line);
    if (!rest.trim()) {
      open = line.depth;
      continue;
    }
    if (line.depth < open && !line.newItem) {
      if (endsQuote(line)) open = line.depth;
      continue;
    }
    const isNew = line.newItem || line.depth > open;
    open = line.depth;
    if (!isNew || raw.has(index) || line.indented || line.listed) continue;
    const match = CALLOUT.exec(rest);
    if (!match || !line.text.slice(0, line.content).trimEnd().endsWith('>')) continue;
    // More than the one space of the quote mark before the bracket makes it text.
    if (!/>[ ]?$/.test(line.text.slice(0, line.content))) continue;
    const bracket = line.content;
    if (mask[line.start + bracket] === CODE || mask[line.start + bracket] === ESCAPED) continue;
    const type = match[1].trim();
    if (!type) continue;
    const title = bracket + match[0].length;
    const end = line.start + line.text.length;
    // A code span or a comment that goes on in the next line would be cut in two.
    if (line.eol && mask[end - 1] === CODE && mask[end + line.eol.length] === CODE) continue;
    const written = line.text.slice(title);
    if (written.includes('<!--') && !written.includes('-->')) continue;
    callouts.push({ index, bracket, title, type });
    // The title is a block of its own, so that an indented line after it is code in Obsidian.
    for (let next = index + 1; next < lines.length && DEEP.test(lines[next].text); next++) {
      raw.add(next);
    }
  }
  return callouts;
}

/** The title that Obsidian gives a callout without one. */
function typeName(type: string) {
  const name = type.toLowerCase().replace(/[ \t]+/g, '-');
  return (name.charAt(0).toUpperCase() + name.slice(1))
    .replace(/-/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;');
}

function calloutEdits(lines: Line[], callout: Callout): Edit[] {
  const { index, bracket, title, type } = callout;
  const line = lines[index];
  const written = line.text.slice(title);
  const edits: Edit[] = [];
  if (written.trim()) {
    const start = line.start + title + written.length - written.trimStart().length;
    const end = line.start + title + written.trimEnd().length;
    const backslashes = /\\*$/.exec(written.trimEnd())?.[0].length ?? 0;
    edits.push({ start: line.start + bracket, end: start, insert: '<b>' });
    // A backslash at the end would escape the closing tag.
    edits.push({
      start: end,
      end: line.start + line.text.length,
      insert: `${backslashes % 2 ? '\\' : ''}</b>`,
    });
  } else {
    edits.push({
      start: line.start + bracket,
      end: line.start + line.text.length,
      insert: `<b>${typeName(type)}</b>`,
    });
  }

  const next = lines[index + 1];
  if (!next || !contentOf(next).trim()) return edits;
  const inside = next.depth >= line.depth && !next.newItem;
  const lazy = !inside && !next.newItem && !endsQuote(next);
  // A deeply indented line outside the quote is code, which gets no marks.
  if (!inside && (!lazy || DEEP.test(next.text))) return edits;

  // The same quote marks, with spaces in place of list markers.
  const prefix = line.text
    .slice(0, bracket)
    .replace(/(?:[-*+]|\d+[.)])(?=[ \t])/g, marker => ' '.repeat(marker.length))
    .replace(/\[.\]/g, '');
  const after = line.start + line.text.length + line.eol.length;
  edits.push({ start: after, end: after, insert: `${prefix.trimEnd()}${line.eol}` });
  if (lazy) edits.push({ start: after, end: after + next.content, insert: prefix });
  return edits;
}

/** Ranges of lines, or of table cells, that a highlight cannot reach out of. */
function findSegments(
  text: string,
  mask: string,
  lines: Line[],
  raw: Set<number>,
  titles: Map<number, number>,
) {
  const segments: [number, number][] = [];
  let open: [number, number] | undefined;
  let depth = 0;
  let table = false;
  const close = () => {
    if (open) segments.push(open);
    open = undefined;
  };
  const labels = /^\[\^?[^\]]+\]:/;

  for (const [index, line] of lines.entries()) {
    const rest = contentOf(line);
    const end = line.start + line.text.length;
    const title = titles.get(index);
    const blank = !rest.trim();
    if (blank || raw.has(index) || (FENCE.test(rest) && mask[line.start + line.content] === CODE)) {
      close();
      table = false;
      depth = line.depth;
      continue;
    }
    const quoted = line.depth > depth || line.newItem;
    if (quoted || endsQuote(line)) table = false;
    depth = line.depth < depth && !endsQuote(line) ? depth : line.depth;

    // Also a title that `findCallouts` is not sure of ends with its line.
    if (title !== undefined || (line.depth && CALLOUT.test(rest))) {
      close();
      const start = line.start + (title ?? line.content);
      // Obsidian reads no markdown in a title that starts like a block of HTML.
      const written = text.slice(start, end).trimStart();
      if (!written.startsWith('<!--') && !HTML_BLOCK.test(written)) segments.push([start, end]);
      continue;
    }
    const next = lines[index + 1];
    if (!table && rest.includes('|') && next && contentOf(next).includes('|')) {
      table = DELIMITER_ROW.test(contentOf(next));
    }
    if (table) {
      close();
      let start = line.start + line.content;
      for (let at = start; at <= end; at++) {
        if (at < end && !(mask[at] === '|' && mask[at - 1] !== '\\')) continue;
        segments.push([start, at]);
        start = at + 1;
      }
      continue;
    }
    // Without a paragraph above it, a line of "=" is text.
    const rule = RULE.test(rest) && (!rest.startsWith('=') || (!!open && !quoted));
    if (rule || (labels.test(rest) && !rest.startsWith('[^'))) {
      close();
      continue;
    }
    const startsBlock = line.listed || quoted || HEADING.test(rest) || labels.test(rest);
    if (startsBlock) close();
    open = open ? [open[0], end] : [line.start + line.content, end];
    if (HEADING.test(rest)) close();
  }
  close();
  return segments;
}

const HIDDEN = 1;
const CLOSES_ONLY = 2;

/** Marks what a highlight cannot start or end in, and returns it with a copy of the text. */
function hideTargets(text: string, mask: string, lines: Line[]) {
  const view = text.split('');
  const hidden = new Uint8Array(text.length);
  const hide = (start: number, end: number) => hidden.fill(HIDDEN, start, end);
  for (let i = 0; i < mask.length; i++)
    if (mask[i] === CODE || mask[i] === ESCAPED) hidden[i] = HIDDEN;
  // Quote marks and list markers are no text. A highlight sees space there.
  for (const line of lines) {
    for (let i = line.start; i < line.start + line.content; i++) view[i] = ' ';
  }

  const seen = view
    .map((char, i) => (mask[i] === CODE || mask[i] === ESCAPED ? ' ' : char))
    .join('');
  const hideAll = (pattern: RegExp) => {
    for (const match of seen.matchAll(pattern)) hide(match.index, match.index + match[0].length);
  };
  hideAll(/<!--[\s\S]*?-->/g);
  hideAll(
    /<\/?[a-z][a-z0-9-]*(?:\s+[^\s"'=<>`/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/gi,
  );
  hideAll(/<[a-z][a-z0-9+.-]+:[^<>\s]*>/gi);
  // Wikilinks and embeds, with their labels.
  hideAll(/!?\[\[[^\]\n]*\]\]/g);
  // Images, and the destinations of links.
  hideAll(/!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g);
  hideAll(/\]\((?:<[^<>\n]*>|(?:[^()\n]|\([^()\n]*\))*)\)/g);
  hideAll(/\[\^[^\]\n]*\]|\^\[/g);
  // Labels of references, which have to stay the same as in their definitions.
  const labels = new Set(
    Array.from(seen.matchAll(/^[ >]*\[([^\]\n]+)\]:/gm), match => match[1].toLowerCase()),
  );
  if (labels.size) {
    for (const match of seen.matchAll(/\[([^[\]]+)\](?:\[([^[\]]*)\])?/g)) {
      if (labels.has((match[2] || match[1]).toLowerCase())) {
        hide(match.index, match.index + match[0].length);
      }
    }
  }
  // Formulas. A `$` before a space or after one does not open or close one.
  hideAll(/\$\$[\s\S]*?\$\$/g);
  hideAll(/\$(?![\s$])(?:[^$\n]*?[^\s$\\])\$(?!\d)/g);
  // An address can end in "==", which then closes a highlight that was opened before it.
  for (const match of view
    .join('')
    .matchAll(/(?:(?:https?|ftp|obsidian):\/\/|\bwww\.)[^\s<>]*/gi)) {
    const end = match.index + match[0].length;
    const mark = /==[.,;:!?)\]]*$/.exec(match[0]);
    hide(match.index, mark ? match.index + mark.index : end);
    if (mark) {
      for (let at = match.index + mark.index; at < end; at++) hidden[at] ||= CLOSES_ONLY;
    }
  }
  return { view: view.join(''), hidden };
}

/** Runs of `*`, of `_` outside words, and `~~`. */
const EMPHASIS = [/\*+/g, /(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, /~~/g];
const countOf = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/** Whether the text between the marks of a highlight can be put between tags. */
function canBeBold(inner: string, marks: number[]) {
  let brackets = 0;
  for (const char of inner) {
    if (char === '[') brackets++;
    else if (char === ']' && --brackets < 0) return false;
  }
  if (brackets) return false;

  const tags: string[] = [];
  for (const [, slash, name, self] of inner.matchAll(/<(\/?)([a-z][a-z0-9-]*)[^<>]*?(\/?)>/gi)) {
    if (self || VOID_TAGS.test(name)) continue;
    if (!slash) tags.push(name.toLowerCase());
    else if (tags.pop() !== name.toLowerCase()) return false;
  }
  if (tags.length) return false;

  // Emphasis that crosses the highlight would cross the tags.
  return EMPHASIS.every((pattern, i) => {
    const count = countOf(inner, pattern);
    // One that is left over can pair with another outside the highlight.
    return count % 2 === 0 || marks[i] <= count;
  });
}

function highlightEdits(view: string, hidden: Uint8Array, [start, end]: [number, number]) {
  const edits: Edit[] = [];
  const text = view.slice(start, end);
  // A paragraph goes on in lines without quote marks, and so does a code span in Obsidian.
  const code = new Uint8Array(text.length);
  for (const match of text.matchAll(/(?<![\\`])(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g)) {
    code.fill(HIDDEN, match.index, match.index + match[0].length);
  }
  const flags = (at: number) =>
    hidden[start + at] | hidden[start + at + 1] | code[at] | code[at + 1];
  // Where a highlight can close: a "==" that no space is before. They are passed over once.
  const closers = Array.from(text.matchAll(/(?<=\S)(?===)/g), match => match.index);
  let next = 0;
  const marks = EMPHASIS.map(pattern => countOf(text, pattern));
  let position = 0;
  while (position < text.length) {
    const open = text.indexOf('==', position);
    if (open < 0) break;
    position = open + 1;
    if (flags(open) || !/^\S/.test(text.slice(open + 2)) || text.startsWith('==', open + 2)) {
      continue;
    }
    while (closers[next] < open + 3) next++;
    if (next === closers.length) continue;
    const close = closers[next];
    position = close + 2;
    // Obsidian then pairs what is left in its own way, so the rest stays as it is.
    if (flags(close) & HIDDEN) break;
    const inner = text.slice(open + 2, close);
    if (!canBeBold(inner, marks)) continue;
    edits.push({ start: start + open, end: start + open + 2, insert: '<b>' });
    edits.push({ start: start + close, end: start + close + 2, insert: '</b>' });
  }
  return edits;
}

/**
 * Callouts as quotes with a bold title, and highlights in bold. `mask` is what `maskCode` gives for
 * the text, and the returned one is changed along with the text. Both count UTF-16 units.
 */
export function convertCalloutsAndHighlights(text: string, mask = maskCode(text)) {
  const lines = parseLines(text);
  const raw = findRawLines(lines, mask);
  const callouts = findCallouts(lines, mask, raw);
  const titles = new Map(callouts.map(callout => [callout.index, callout.title]));
  const { view, hidden } = hideTargets(text, mask, lines);
  const edits = [
    ...callouts.flatMap(callout => calloutEdits(lines, callout)),
    ...findSegments(text, mask, lines, raw, titles).flatMap(segment =>
      highlightEdits(view, hidden, segment),
    ),
  ].sort((a, b) => a.start - b.start || a.end - b.end);

  let result = '';
  let moved = '';
  let position = 0;
  for (const { start, end, insert } of edits) {
    result += text.slice(position, start) + insert;
    moved += mask.slice(position, start) + insert;
    position = end;
  }
  return { text: result + text.slice(position), mask: moved + mask.slice(position) };
}
