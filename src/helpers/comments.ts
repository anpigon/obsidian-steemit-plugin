// Removes Obsidian %% comments while leaving %% inside code untouched.
// https://help.obsidian.md/syntax#Comments
// When in doubt, text is treated as a comment so that private notes are not published.

interface Fence {
  marker: string;
  indent: number;
  quoteDepth: number;
  /** Whether a less indented line ends it as well. */
  contained: boolean;
}

const QUOTE_PREFIX = /^(?: {0,3}>[ \t]?)*/;
const FENCE_OPEN = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^([ \t]*)(`{3,}|~{3,})\s*$/;
const LIST_ITEM = /^[ \t]*(?:(?:[-*+]|\d+[.)])(?:\s|$)|\[\^[^\]]+\]:)/;
const INDENTED = /^(?: {4}| {0,3}\t)/;

function splitQuote(line: string) {
  const prefix = QUOTE_PREFIX.exec(line)?.[0] ?? '';
  return { quoteDepth: prefix.split('>').length - 1, rest: line.slice(prefix.length) };
}

function closesFence(line: string, fence: Fence) {
  const match = FENCE_CLOSE.exec(splitQuote(line).rest);
  return (
    !!match &&
    match[1].length <= fence.indent + 3 &&
    match[2][0] === fence.marker[0] &&
    match[2].length >= fence.marker.length
  );
}

const isLessIndented = (rest: string, { indent }: Fence) =>
  !!rest.trim() && rest.search(/\S/) < indent;

function openFence(
  lines: string[],
  index: number,
  inList: boolean,
  allowUnclosed = false,
): Fence | null {
  const { quoteDepth, rest } = splitQuote(lines[index]);
  const match = FENCE_OPEN.exec(rest.trimEnd());
  if (!match) return null;

  const [, spaces, listMarker = '', marker] = match;
  // Inside a list or an indented block, the fence cannot reach past a less indented line.
  const contained = !!listMarker || spaces.length > 3 || (!!spaces && inList);
  const fence = { marker, quoteDepth, indent: spaces.length + listMarker.length, contained };
  // An unclosed fence runs to the end of the note only when it cannot be anything else.
  if (!listMarker && !spaces) return fence;

  for (const line of lines.slice(index + 1)) {
    const quoted = splitQuote(line);
    if (quoted.quoteDepth < quoteDepth) break;
    if (contained && isLessIndented(quoted.rest, fence)) break;
    if (closesFence(line, fence)) return fence;
  }
  return allowUnclosed ? fence : null;
}

// Returns the position after the closing backticks, or null if the run is not a code span.
function findCodeSpanEnd(line: string, from: number, length: number) {
  for (const run of line.slice(from).matchAll(/`+/g)) {
    if (run[0].length === length) return from + run.index + length;
  }
  return null;
}

// A comment that starts a line can close on a later line. One that starts after other text
// has to close on the same line, or the rest of the note is hidden.
function scanLine(line: string, inComment: boolean) {
  let text = '';
  const hidden: string[] = [];
  let position = 0;
  let hideRest = false;

  while (position < line.length) {
    if (inComment) {
      const end = line.indexOf('%%', position);
      hidden.push(line.slice(position, end < 0 ? undefined : end));
      if (end < 0) break;
      position = end + 2;
      inComment = false;
    } else if (line.startsWith('%%', position)) {
      if (/^[\s>]*$/.test(line.slice(0, position))) {
        position += 2;
        inComment = true;
      } else {
        const end = line.indexOf('%%', position + 2);
        hidden.push(line.slice(position + 2, end < 0 ? undefined : end));
        if (end < 0) {
          hideRest = true;
          break;
        }
        position = end + 2;
      }
    } else if (line[position] === '\\') {
      text += line.slice(position, position + 2);
      position += 2;
    } else if (line[position] === '`') {
      let next = position + 1;
      while (line[next] === '`') next++;
      const end = findCodeSpanEnd(line, next, next - position) ?? next;
      text += line.slice(position, end);
      position = end;
    } else {
      text += line[position];
      position++;
    }
  }

  return { text, hidden, inComment, hideRest };
}

interface TextLine {
  /** Whether something that this line opened, such as a comment, goes on in the next line. */
  open: boolean;
  /** Leaves out all lines after this one. */
  stop?: boolean;
}

/**
 * Goes through the lines of a note and tells code blocks apart from text. A fence that is indented
 * and never closed is text, unless `allowUnclosed` is set.
 */
function walkLines(
  lines: string[],
  onCode: (line: string) => void,
  onText: (line: string, index: number, inList: boolean) => TextLine,
  allowUnclosed = false,
) {
  let open = false;
  let fence: Fence | null = null;
  let inList = false;
  let inIndentedCode = false;
  let afterBlank = true;

  for (const [index, line] of lines.entries()) {
    const blank = !line.trim();
    const startsOpen = open;

    if (fence) {
      const { quoteDepth, rest } = splitQuote(line);
      const ends =
        quoteDepth < fence.quoteDepth || (fence.contained && isLessIndented(rest, fence));
      if (ends) fence = null;
    }

    if (fence) {
      onCode(line);
      if (closesFence(line, fence)) fence = null;
    } else if (!startsOpen && (fence = openFence(lines, index, inList, allowUnclosed))) {
      onCode(line);
      inIndentedCode = false;
      if (LIST_ITEM.test(line)) inList = true;
    } else if (
      !startsOpen &&
      !inList &&
      !blank &&
      INDENTED.test(line) &&
      (afterBlank || inIndentedCode)
    ) {
      onCode(line);
      inIndentedCode = true;
    } else {
      const result = onText(line, index, inList);
      open = result.open;
      if (result.stop) return;

      if (!startsOpen && !blank) {
        inIndentedCode = false;
        if (LIST_ITEM.test(line)) inList = true;
        else if (afterBlank && /^\S/.test(line)) inList = false;
      }
    }

    afterBlank = blank;
  }
}

const splitLines = (content: string) => content.split(/(?<=\n)/);

/** Removes the comments. `hidden` has the text of the comments, split by line. */
export function stripObsidianComments(content: string) {
  const lines = splitLines(content);
  let result = '';
  const hidden: string[] = [];
  let unclosed = false;

  walkLines(
    lines,
    line => (result += line),
    (line, index) => {
      const scanned = scanLine(line, unclosed);
      result += scanned.text;
      hidden.push(...scanned.hidden);
      if (scanned.hideRest) {
        for (const rest of lines.slice(index + 1)) hidden.push(rest);
      }
      unclosed = scanned.inComment || scanned.hideRest;
      return { open: scanned.inComment, stop: scanned.hideRest };
    },
  );

  return { content: result, hidden, unclosed };
}

export const CODE = '\0';
export const ESCAPED = '\x01';

const LIST_PREFIX = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]{1,4}(?=\S)|)/;
const HEADING = /^ {0,3}#{1,6}\s/;

/** Width of text that has only spaces, tabs and a list marker. */
function columns(text: string) {
  let width = 0;
  for (const char of text) width += char === '\t' ? 4 - (width % 4) : 1;
  return width;
}

const indentOf = (text: string) => columns(/^[ \t]*/.exec(text)?.[0] ?? '');

/** The rest of the paragraph from this line on, which is as far as a code span can reach. */
function paragraphFrom(lines: string[], index: number) {
  const { quoteDepth } = splitQuote(lines[index]);
  let end = index + 1;
  while (end < lines.length) {
    const next = splitQuote(lines[end]);
    if (next.quoteDepth !== quoteDepth || !next.rest.trim()) break;
    if (/^\s*\|/.test(next.rest) || LIST_ITEM.test(next.rest) || HEADING.test(next.rest)) break;
    if (openFence(lines, end, false, true)) break;
    end++;
  }
  return lines.slice(index, end).join('');
}

/**
 * The same text, with each character of code replaced by `CODE`, and each escaped character by
 * `ESCAPED`, so that markdown can be looked for in the rest. Positions and lines stay the same.
 * Comments are not treated in a special way: remove them first.
 */
export function maskCode(content: string) {
  const lines = splitLines(content);
  let mask = '';
  /** How many characters of the next line belong to a code span of this one. */
  let spanLeft = 0;
  let listIndent = 0;
  let quoteBefore = 0;
  // Whether indented code can start or go on here.
  let codeCanFollow = true;

  const fill = (text: string, char: string) => text.replace(/[^\r\n]/g, char);

  walkLines(
    lines,
    line => {
      mask += fill(line, CODE);
      if (LIST_ITEM.test(line)) listIndent = columns(LIST_PREFIX.exec(line)?.[0] ?? '');
      codeCanFollow = true;
    },
    (line, index, inList) => {
      let position = Math.min(spanLeft, line.length);
      spanLeft -= position;
      mask += fill(line.slice(0, position), CODE);

      const { quoteDepth, rest } = splitQuote(line);
      if (position === 0 && rest.trim()) {
        const indent = indentOf(rest);
        const afterBreak = codeCanFollow || quoteDepth > quoteBefore;
        // The comments above miss this code on purpose: code is where a comment would be published.
        if (afterBreak && indent >= (inList ? listIndent : 0) + 4) {
          mask += fill(line, CODE);
          codeCanFollow = true;
          return { open: false };
        }
        if (LIST_ITEM.test(rest)) {
          const prefix = LIST_PREFIX.exec(rest)?.[0];
          // A footnote has no marker, and its text is indented by four.
          listIndent = prefix ? columns(prefix) : 4;
        } else if (codeCanFollow) {
          listIndent = Math.min(listIndent, indent);
        }
      }
      codeCanFollow = !rest.trim() || HEADING.test(rest);
      quoteBefore = quoteDepth;

      let paragraph: string | undefined;
      while (position < line.length) {
        const char = line[position];
        let end = position + 1;
        if (char === '\\' && /[^\s|]/.test(line[end] ?? '')) {
          end++;
          mask += fill(line.slice(position, end), ESCAPED);
        } else if (char === '`') {
          while (line[end] === '`') end++;
          paragraph ??= paragraphFrom(lines, index);
          const spanEnd = findCodeSpanEnd(paragraph, end, end - position);
          if (spanEnd !== null) {
            end = Math.min(spanEnd, line.length);
            spanLeft = spanEnd - end;
          }
          mask +=
            spanEnd === null ? line.slice(position, end) : fill(line.slice(position, end), CODE);
        } else {
          mask += char;
        }
        position = end;
      }
      return { open: spanLeft > 0 };
    },
    // In doubt it is code, and the images in it are not uploaded.
    true,
  );

  return mask;
}
