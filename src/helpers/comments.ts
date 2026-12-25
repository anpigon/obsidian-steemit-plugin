// Removes Obsidian %% comments while leaving %% inside code untouched.
// https://help.obsidian.md/syntax#Comments
// When in doubt, text is treated as a comment so that private notes are not published.

interface Fence {
  marker: string;
  indent: number;
  quoteDepth: number;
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

function openFence(lines: string[], index: number, inList: boolean): Fence | null {
  const { quoteDepth, rest } = splitQuote(lines[index]);
  const match = FENCE_OPEN.exec(rest.trimEnd());
  if (!match) return null;

  const [, spaces, listMarker = '', marker] = match;
  const fence = { marker, quoteDepth, indent: spaces.length + listMarker.length };
  // An unclosed fence runs to the end of the note only when it cannot be anything else.
  if (!listMarker && !spaces) return fence;

  // Inside a list or an indented block, the fence cannot reach past a less indented line.
  const contained = !!listMarker || spaces.length > 3 || (!!spaces && inList);
  for (const line of lines.slice(index + 1)) {
    const quoted = splitQuote(line);
    if (quoted.quoteDepth < quoteDepth) break;
    if (contained && quoted.rest.trim() && quoted.rest.search(/\S/) < fence.indent) break;
    if (closesFence(line, fence)) return fence;
  }
  return null;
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

/** Removes the comments. `hidden` has the text of the comments, split by line. */
export function stripObsidianComments(content: string) {
  const lines = content.split(/(?<=\n)/);
  let result = '';
  const hidden: string[] = [];
  let inComment = false;
  let fence: Fence | null = null;
  let inList = false;
  let inIndentedCode = false;
  let afterBlank = true;

  let hideRest = false;

  for (const [index, line] of lines.entries()) {
    const blank = !line.trim();
    const startsInComment = inComment;

    if (fence && splitQuote(line).quoteDepth < fence.quoteDepth) fence = null;

    if (fence) {
      result += line;
      if (closesFence(line, fence)) fence = null;
    } else if (!startsInComment && (fence = openFence(lines, index, inList))) {
      result += line;
      inIndentedCode = false;
      if (LIST_ITEM.test(line)) inList = true;
    } else if (
      !startsInComment &&
      !inList &&
      !blank &&
      INDENTED.test(line) &&
      (afterBlank || inIndentedCode)
    ) {
      result += line;
      inIndentedCode = true;
    } else {
      const scanned = scanLine(line, inComment);
      result += scanned.text;
      hidden.push(...scanned.hidden);
      inComment = scanned.inComment;
      hideRest = scanned.hideRest;
      if (hideRest) {
        for (const rest of lines.slice(index + 1)) hidden.push(rest);
        break;
      }

      if (!startsInComment && !blank) {
        inIndentedCode = false;
        if (LIST_ITEM.test(line)) inList = true;
        else if (afterBlank && /^\S/.test(line)) inList = false;
      }
    }

    afterBlank = blank;
  }

  return { content: result, hidden, unclosed: inComment || hideRest };
}
