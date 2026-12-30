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
  /** Set for a list item that starts with indented code: how far its further lines are indented. */
  codeIndent?: number;
  /** Starts a block of `$$`. */
  math?: boolean;
}

// Up to four spaces or one tab follow a list marker or a task box. More of them make code.
const BULLET = /^(?:[-*+]|\d{1,9}[.)])(?:(?: {1,4}|\t)(?=[^ \t])|[ \t]*$)/;
const CODE_ITEM = /^(?:[-*+]|\d{1,9}[.)])[ \t]+(?=[^ \t])/;
const TASK = /^\[.\](?: {1,4}|\t)(?=[^ \t])/;
const CODE_TASK = /^\[.\][ \t]+(?=[^ \t])/;
const QUOTE_MARK = /^[ \t]*>[ ]?/;
// What HTML that ends a quote starts with, besides the names in `HTML_BLOCK`.
const HTML_START = /^<(?:!--|\?|![a-z]|(?:script|pre|style|textarea)(?=[\s>]|$))/i;
const HEADING = /^#{1,6}(?:[ \t]|$)/;
const RULE = /^(?:([-*_])(?:[ \t]*\1){2,}|=+|-+)[ \t]*$/;
const FENCE = /^(?:`{3}|~{3})/;
// Ends a list even without an empty line before it.
const BLOCK_START = /^(?:#{1,6}(?:[ \t]|$)|`{3}|~{3}|>|(?:[-*_])(?:[ \t]*[-*_]){2,}[ \t]*$)/;
const FENCE_OPEN = /^(?:`{3,}(?=[^`]*$)|~{3,})/;
const CALLOUT = /^\[!([^[\]|]*)(?:\|[^\]]*)?\][+-]?(?=[ \t]|$)/;
const DELIMITER_ROW = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/;
// Lines that start HTML which goes on to a blank line, or to its end.
const HTML_BLOCK =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[\s/>]|$)/i;
const LONE_TAG = /^<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>[ \t]*$/i;
const SWALLOWS = /<(?:!--|(?:script|style|textarea|title|iframe|noframes|noscript|xmp|noembed)\b)/i;
const RAW_HTML = /^<(script|pre|style|textarea)(?=[\s>]|$)/i;
// Indented as far as code, after the quote marks.
// Written so that a space after a quote mark can be read in one way only.
const DEEP = /^(?: {0,3}>(?: (?= {3}>))?)*(?: ?(?: {4}| {0,3}\t))/;

/**
 * Whether a line after a title is indented as far as code. Where the callout is in a list, that
 * counts from the text of the list item.
 */
function isDeep(next: Line, title: Line) {
  if (!DEEP.test(next.text)) return false;
  return !title.newItem || widthOf(next.text) >= title.text.indexOf('>') + 4;
}
const VOID_TAGS = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;

function parseLines(text: string) {
  const lines: Line[] = [];
  /** The columns of the text of the open list items, for each depth of quotes. */
  const listColumns = new Map<number, number[]>();
  /** How far the text of the last item is indented, where a further line of it is indented less. */
  const lowered = new Map<number, number>();
  let start = 0;
  let blank = true;
  for (const raw of text.split(/(?<=\n)/)) {
    const line = /\r?\n$/.exec(raw)?.[0] ?? '';
    const body = raw.slice(0, raw.length - line.length);
    let position = 0;
    let depth = 0;
    let newItem = false;
    let marker = false;
    let listed = false;
    let indented = false;
    let codeIndent: number | undefined;
    let columns = listColumns.get(0) ?? [];
    // A rule is of one mark and space only. It is looked for where nothing else follows, and not
    // again after each list marker.
    let ruleFrom = body.length;
    const mark = body.trimEnd().at(-1) ?? '';
    if ('-*_='.includes(mark)) {
      while (ruleFrom && [mark, ' ', '\t'].includes(body[ruleFrom - 1])) ruleFrom--;
    }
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
        columns = listColumns.get(depth) ?? [];
        newItem ||= marker;
        listed = false;
        position += space.length + 1;
        if (body[position] === ' ') position++;
        continue;
      }
      const rule = position + space.length >= ruleFrom && RULE.test(rest);
      const item = rule ? null : BULLET.exec(rest);
      const code = item || rule ? null : CODE_ITEM.exec(rest);
      if (item ?? code) {
        const length = item
          ? item[0].length
          : (/^(?:[-*+]|\d+[.)])/.exec(rest)?.[0].length ?? 0) + 1;
        // A number other than 1 does not start a list in a paragraph.
        if (blank || columns.length || !/^(?!1[.)])\d/.test(rest)) {
          columns = [...columns.filter(column => column <= width), width + length];
          listColumns.set(depth, columns);
          lowered.delete(depth);
        }
        marker = true;
        listed = true;
        position += space.length + length;
        const task = TASK.exec(body.slice(position));
        if (code || (!task && CODE_TASK.test(body.slice(position)))) {
          // Obsidian counts at least four for a numbered item.
          codeIndent = width + (/^\d/.test(rest) ? Math.max(length, 4) : length) + 4;
          break;
        }
        position += task?.[0].length ?? 0;
        continue;
      }
      // The further paragraphs of a footnote are indented like those of a list item.
      if (!marker && !width && /^\[\^[^\]]+\]:/.test(rest)) listColumns.set(depth, (columns = [4]));
      else if (!marker && rest && !width && (blank || BLOCK_START.test(rest))) {
        listColumns.set(depth, []);
      }
      if (!marker && rest && width) {
        const column = columns.filter(value => value <= width).at(-1);
        // After an empty line, this is code four to the right of the list item that it is in. Four
        // spaces are code as well where they are too few to stay in the list.
        const outside = columns.length ? width === 4 : width >= 4;
        const counted = Math.min(column ?? 0, lowered.get(depth) ?? Infinity);
        if (blank && (column === undefined ? outside : width >= counted + 4)) codeIndent = width;
        // A paragraph after an empty line ends the items whose text it does not reach.
        if (blank)
          listColumns.set(
            depth,
            columns.filter(value => value <= width),
          );
        // Obsidian counts from a further line of an item that is indented less than its text.
        if (!blank && width > 0 && width < (columns.at(-1) ?? 0)) {
          lowered.set(depth, Math.min(width, lowered.get(depth) ?? width));
        }
      }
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
      codeIndent,
    });
    start += raw.length;
    blank = !body.slice(position).trim();
  }
  // A `$$` that is not closed in its line starts a block, unless it is the last line of its quote.
  /** The index of the next line with text after each line. */
  const following: number[] = [];
  for (let index = lines.length - 1, next = lines.length; index >= 0; index--) {
    following[index] = next;
    if (lines[index].text.trim()) next = index;
  }
  // Whether a list item is before the line with no empty line in between.
  let inList = false;
  for (const [index, line] of lines.entries()) {
    const rest = contentOf(line).trim();
    inList = !!rest && (inList || line.listed || line.newItem);
    if (!rest.startsWith('$$') || rest.slice(2).includes('$$')) continue;
    const next = lines[index + 1];
    let goesOn = next ? next.depth >= line.depth : !!line.eol && !line.depth;
    if (inList) {
      // At the end of a list the line is text. The list goes on with a line of the same item, or
      // after empty lines with a further item or with indented text.
      const later = lines[following[index]];
      const item = !!later && (later.listed || later.newItem);
      goesOn = !!later && (later === next ? !item : item || /^[ \t]/.test(later.text));
    }
    line.math = rest === '$$' || goesOn;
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
    HTML_START.test(rest) ||
    HTML_BLOCK.test(rest) ||
    !!line.math ||
    (line.listed && first.test(line.text.slice(line.text.search(/[^ \t>]/))))
  );
}

interface Fence {
  marker: string;
  /** How many quote marks the line that opens it has. */
  depth: number;
  /** How far its content is indented after them. */
  indent: number;
  /** The next line with text after the empty lines that are being passed. */
  next?: number;
}

/** A line without up to `depth` quote marks, and how many of them it has. */
function unquote(text: string, depth: number) {
  let count = 0;
  for (; count < depth && QUOTE_MARK.test(text); count++) text = text.replace(QUOTE_MARK, '');
  return { text, count };
}

const widthOf = (text: string) => {
  let width = 0;
  for (const char of /^[ \t]*/.exec(text)?.[0] ?? '') width += char === '\t' ? 4 - (width % 4) : 1;
  return width;
};

/** Whether the line is code of the fence, and whether the fence goes on after it. */
function inFence(lines: Line[], index: number, fence: Fence) {
  const { marker, depth, indent } = fence;
  const line = lines[index];
  const { text, count } = unquote(line.text, depth);
  if (!text.trim()) {
    if (count < depth) return { code: false, open: false };
    if (!indent) return { code: true, open: true };
    // A list ends where the text after empty lines is not indented into it.
    let next = Math.max(fence.next ?? 0, index + 1);
    while (next < lines.length && !unquote(lines[next].text, depth).text.trim()) next++;
    fence.next = next;
    const goesOn = next < lines.length && widthOf(unquote(lines[next].text, depth).text) >= indent;
    return { code: goesOn, open: goesOn };
  }
  // Obsidian takes lines without the marks or the indent into the code, unless they start a block.
  if (count < depth || widthOf(text) < indent) {
    // What follows further quote marks starts no block here.
    // In a list, the next item ends it, whatever its number.
    const nextItem = !!indent && (line.listed || line.newItem) && widthOf(text) < indent;
    const ends = nextItem || (line.depth <= depth && endsQuote(line));
    return { code: !ends, open: !ends };
  }
  const closing = text.trim();
  const closes =
    widthOf(text) <= indent + 3 &&
    closing.startsWith(marker) &&
    closing === marker[0].repeat(closing.length);
  return { code: true, open: !closes };
}

/**
 * The lines of code blocks, `$$` formulas and HTML, where markdown is not read. `code` has those
 * of a fence after the line that opens it.
 */
function findRawLines(lines: Line[], mask: string) {
  const raw = new Set<number>();
  const code = new Set<number>();
  let fence: Fence | undefined;
  /** What ends the open block. An empty string stands for a blank line. */
  let until: string | RegExp | undefined;
  /** The quote depth of the line that opened the block. */
  let openedIn = 0;
  /** The open block has HTML that takes all that follows, also after its quote. */
  let swallows = false;
  /** The first line of the deepest quote since the last empty line. */
  let quote: Line | undefined;
  /** For each depth of quotes, where indented code was last read to, and with what indent. */
  const indentedCode = new Map<number, { end: number; indent: number }>();
  for (const [index, line] of lines.entries()) {
    const rest = contentOf(line);
    if (!line.text.trim()) quote = undefined;
    else if (line.depth > (quote?.depth ?? 0)) quote = line;
    // Obsidian can end a quote with a deeply indented line, and show it as code.
    if (quote && line.depth < quote.depth && isDeep(line, quote)) raw.add(index);
    if (fence) {
      const state = inFence(lines, index, fence);
      if (!state.open) fence = undefined;
      if (state.code) {
        raw.add(index);
        code.add(index);
        continue;
      }
    }
    // An empty line with fewer quote marks ends a quote, and in most cases the block in it.
    if (line.depth < openedIn && !rest.trim() && !swallows) until = undefined;
    if (until !== undefined) {
      swallows ||= SWALLOWS.test(rest);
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
    if (line.codeIndent !== undefined) {
      raw.add(index);
      let next = index + 1;
      const last = indentedCode.get(line.depth);
      if (last && index < last.end) {
        // With at least the same indent, this code ends where that one does, or before.
        if (line.codeIndent >= last.indent) continue;
        next = last.end;
      }
      for (; next < lines.length; next++) {
        const { text } = unquote(lines[next].text, line.depth);
        if (text.trim() && widthOf(text) < line.codeIndent) break;
        raw.add(next);
      }
      indentedCode.set(line.depth, { end: next, indent: line.codeIndent });
      continue;
    }
    // HTML can start after up to three spaces.
    const html = widthOf(rest) < 4 ? rest.trimStart() : rest;
    const marker = FENCE_OPEN.exec(rest.trimStart())?.[0];
    if (marker) {
      let column = 0;
      for (let i = 0; i < line.depth; i++) column = line.text.indexOf('>', column) + 1;
      if (line.depth && line.text[column] === ' ') column++;
      const before = line.text.slice(column, line.text.length - rest.trimStart().length);
      fence = { marker, depth: line.depth, indent: widthOf(before.replace(/[^ \t]/g, ' ')) };
      raw.add(index);
      continue;
    }
    if (mask[line.start + line.content] === CODE) continue;
    // A line that only starts with `$$` is text, and a formula within it is found later.
    openedIn = line.depth;
    swallows = SWALLOWS.test(rest);
    if (line.math || (rest.startsWith('$$') && rest.trimEnd().slice(2).endsWith('$$'))) {
      raw.add(index);
      if (line.math) until = '$$';
    } else if (html.startsWith('<!--')) {
      raw.add(index);
      if (!html.includes('-->')) until = '-->';
    } else if (RAW_HTML.test(html)) {
      raw.add(index);
      const end = new RegExp(`</${RAW_HTML.exec(html)?.[1]}>`, 'i');
      if (!end.test(html)) until = end;
    } else if (
      HTML_BLOCK.test(html) ||
      (LONE_TAG.test(html) && (line.listed || !lines[index - 1]?.text.slice(line.content).trim()))
    ) {
      raw.add(index);
      until = '';
    }
  }
  return { raw, code };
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

function findCallouts(lines: Line[], mask: string, raw: Set<number>, code: Set<number>) {
  const callouts: Callout[] = [];
  /** How many quotes are open. */
  let open = 0;
  for (const [index, line] of lines.entries()) {
    const rest = contentOf(line);
    // Quote marks in code open no quote.
    if (code.has(index)) continue;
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
    for (let next = index + 1; next < lines.length && isDeep(lines[next], line); next++) {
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
    let backslashes = 0;
    while (written.trimEnd().at(-1 - backslashes) === '\\') backslashes++;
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
  // A list marker ends the list that the callout is in, and the callout with it.
  const lazy = !inside && !next.newItem && !(line.newItem && next.listed) && !endsQuote(next);
  const after = line.start + line.text.length + line.eol.length;
  // Steemit would take a formula block into the quote, but Obsidian shows it after the quote.
  if (!inside && next.math) edits.push({ start: after, end: after, insert: line.eol });
  // A deeply indented line outside the quote is code, which gets no marks.
  if (!inside && (!lazy || isDeep(next, line))) return edits;

  // The same quote marks, with spaces in place of list markers.
  const prefix = line.text
    .slice(0, bracket)
    .replace(/(?:[-*+]|\d+[.)])(?=[ \t])/g, marker => ' '.repeat(marker.length))
    .replace(/\[.\]/g, '');
  edits.push({ start: after, end: after, insert: `${prefix.trimEnd()}${line.eol}` });
  if (!lazy) return edits;

  // Puts the marks before a line, in place of those that it has.
  const quote = (row: Line) => {
    const marks = /^(?:[ \t]*>[ ]?)*[ \t]*/.exec(row.text)?.[0].length ?? 0;
    edits.push({ start: row.start, end: row.start + marks, insert: prefix });
  };
  quote(next);
  // The rows of a table and further numbered items go on in the quote one by one.
  const numbered = /^[ \t>]*\d+[.)][ \t]/;
  const delimiter = lines[index + 2] && contentOf(lines[index + 2]);
  const table = contentOf(next).includes('|') && !!delimiter && DELIMITER_ROW.test(delimiter);
  // Not a slice, which would copy all the lines that follow for each callout.
  for (let at = index + 2; at < lines.length; at++) {
    const row = lines[at];
    if (!contentOf(row).trim() || row.depth >= line.depth || endsQuote(row)) break;
    if (!table && !(numbered.test(next.text) && numbered.test(row.text))) break;
    quote(row);
  }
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

// What can be between `(` and `)` of a link that goes over lines: an address and a title, with
// one line end before, between and after them.
const LINK_OVER_LINES =
  /^[ \t]*(?:\r?\n[ \t]*)?(?:(?:<[^<>\n]*>|[^\s<]\S*)(?:(?:[ \t]+|[ \t]*\r?\n[ \t]*)(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*(?:\r?\n[ \t]*)?)?$/;

/**
 * The `)` of each `(` that has one. Those in a title or in `<>` do not count. Only a link goes on
 * after a line end, and not after one in `breaks`, where a new block starts.
 */
function matchParentheses(text: string, breaks: Set<number>) {
  const closing = new Map<number, number>();
  const open: number[] = [];
  let lineEnd = -1;
  let lastLineEnd = -1;
  const isLink = (from: number | undefined) => from !== undefined && text[from - 1] === ']';
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === ')') {
      const from = open.pop();
      // What a link holds over lines is looked at once: it is the only `(` that was kept.
      if (from === undefined) continue;
      if (from > lastLineEnd || LINK_OVER_LINES.test(text.slice(from + 1, at))) {
        closing.set(from, at);
      }
    } else if (char === '\n') {
      lastLineEnd = at;
      const from = open.at(-1);
      const goesOn =
        from !== undefined &&
        isLink(from) &&
        !breaks.has(at) &&
        LINK_OVER_LINES.test(text.slice(from + 1, at + 1));
      open.length = 0;
      if (goesOn) open.push(from);
    } else {
      if (open.length && /\s/.test(text[at - 1]) && `"'(`.includes(char)) {
        // A title. In one line its `(` and `)` are matched like any others.
        if (lineEnd < at) lineEnd = (text.indexOf('\n', at) + 1 || text.length + 1) - 1;
        const end = text.indexOf(char === '(' ? ')' : char, at + 1);
        if (end >= 0 && end < lineEnd && char !== '(') {
          at = end;
          continue;
        }
        // A title of a link can go over lines.
        if (end > lineEnd && isLink(open.at(-1))) {
          let next = lineEnd;
          while (next >= 0 && next < end && !breaks.has(next)) next = text.indexOf('\n', next + 1);
          if (next < 0 || next >= end) {
            lastLineEnd = text.lastIndexOf('\n', end);
            at = end;
            continue;
          }
        }
      } else if (char === '<' && text[at - 1] === '(' && open.length) {
        const end = text.indexOf('>', at + 1);
        if (lineEnd < at) lineEnd = (text.indexOf('\n', at) + 1 || text.length + 1) - 1;
        if (end >= 0 && end < lineEnd) {
          at = end;
          continue;
        }
      }
      if (char === '(') open.push(at);
    }
  }
  return closing;
}

/** The line ends that a link cannot go over. */
function findBreaks(lines: Line[]) {
  const breaks = new Set<number>();
  /** How many quotes are open. A line with fewer marks can go on with the text of them. */
  let open = 0;
  for (const line of lines) {
    const blank = !contentOf(line).trim();
    const starts = blank || line.depth > open || line.listed || line.newItem || endsQuote(line);
    open = starts ? line.depth : open;
    if (starts && line.start) breaks.add(line.start - 1);
  }
  return breaks;
}

/**
 * Hides wikilinks and embeds with their labels, images, and the destinations of links. It goes
 * through the text once, so that many marks that are never closed take no longer.
 */
function hideLinks(text: string, breaks: Set<number>, hide: (start: number, end: number) => void) {
  const closing = matchParentheses(text, breaks);
  let wikilink: number | undefined;
  let image: number | undefined;
  for (const match of text.matchAll(/!?\[\[|!\[|\]|\n/g)) {
    const [token] = match;
    const at = match.index;
    if (token === '\n') {
      wikilink = image = undefined;
    } else if (token === ']') {
      if (wikilink !== undefined && text[at + 1] === ']') hide(wikilink, at + 2);
      const end = text[at + 1] === '(' ? closing.get(at + 1) : undefined;
      if (end !== undefined) hide(image ?? at, end + 1);
      wikilink = image = undefined;
    } else {
      if (token.endsWith('[[')) wikilink ??= at;
      if (token.startsWith('!')) image ??= at;
    }
  }
}

const DEFINITION =
  /^[ >]*\[(?!\^)[^\]\n]+\]:[ \t]*(?:\r?\n[ >]*)?(?:<[^<>\n]*>|\S+)(?:(?:[ \t]+|[ \t]*\r?\n[ >]*)(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*\r?$/gm;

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
  for (let from = seen.indexOf('<!--'); from >= 0;) {
    const to = seen.indexOf('-->', from + 4);
    if (to < 0) break;
    hide(from, to + 3);
    from = seen.indexOf('<!--', to + 3);
  }
  hideAll(
    /<\/?[a-z][a-z0-9-]*(?:\s+[^\s"'=<>`/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/gi,
  );
  hideAll(/<[a-z][a-z0-9+.-]+:[^<>\s]*>/gi);
  hideLinks(seen, findBreaks(lines), hide);
  // The address of a reference, and its title, can be on the lines after the label.
  for (const match of seen.matchAll(DEFINITION)) {
    if (!/\n[ >]*\r?\n/.test(match[0])) hide(match.index, match.index + match[0].length);
  }
  // A label that is not closed is matched as well, so that no later `[^` looks for its end again.
  for (const match of seen.matchAll(/\[\^[^\]\n]*\]?/g)) {
    if (match[0].endsWith(']')) hide(match.index, match.index + match[0].length);
  }
  hideAll(/\^\[/g);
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
  for (const [, slash, name, self] of inner.matchAll(
    /<(\/?)([a-z][a-z0-9-]*)(?![a-z0-9-])[^<>]*?(\/?)>/gi,
  )) {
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

/**
 * The code spans of a text, from the mark that opens each to the end of the one that closes it.
 * A span can open with a part of a run of backticks, and closes with a whole run of that length.
 */
function findCodeSpans(text: string) {
  const runs = Array.from(text.matchAll(/`+/g), match => ({
    start: match.index,
    length: match[0].length,
  }));
  /** The runs of each length, and how many of them are passed. */
  const lengths = new Map<number, { indexes: number[]; passed: number }>();
  for (const [index, { length }] of runs.entries()) {
    const same = lengths.get(length) ?? { indexes: [], passed: 0 };
    same.indexes.push(index);
    lengths.set(length, same);
  }
  const spans: [number, number][] = [];
  for (let index = 0; index < runs.length; index++) {
    const { start, length } = runs[index];
    // A backslash takes the first backtick.
    for (let size = text[start - 1] === '\\' ? length - 1 : length; size > 0; size--) {
      const same = lengths.get(size);
      if (!same) continue;
      while (same.indexes[same.passed] <= index) same.passed++;
      if (same.passed === same.indexes.length) continue;
      index = same.indexes[same.passed];
      spans.push([start + length - size, runs[index].start + size]);
      break;
    }
  }
  return spans;
}

function highlightEdits(view: string, hidden: Uint8Array, [start, end]: [number, number]) {
  const edits: Edit[] = [];
  const text = view.slice(start, end);
  // A paragraph goes on in lines without quote marks, and so does a code span in Obsidian.
  const code = new Uint8Array(text.length);
  // Obsidian also opens one with a part of a run of backticks that has no partner as a whole.
  for (const [from, to] of findCodeSpans(text)) code.fill(HIDDEN, from, to);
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
  const { raw, code } = findRawLines(lines, mask);
  const callouts = findCallouts(lines, mask, raw, code);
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
