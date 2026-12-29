// Removes Obsidian %% comments while leaving %% inside code untouched.
// https://help.obsidian.md/syntax#Comments
// When in doubt, text is treated as a comment so that private notes are not published.

interface Fence {
  marker: string;
  indent: number;
  quoteDepth: number;
  /** Whether a less indented line ends it as well. */
  contained: boolean;
  /** Set by `scanCode` for a fence that is only a line of indented code. */
  example?: boolean;
  /** Set by `scanCode` for a fence that goes on with a paragraph, which Obsidian does not have. */
  continued?: boolean;
}

const QUOTE_PREFIX = /^(?: {0,3}>[ \t]?)*/;
const FENCE_OPEN = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^([ \t]*)(`{3,}|~{3,})\s*$/;
const LIST_ITEM = /^[ \t]*(?:(?:[-*+]|\d+[.)])(?:\s|$)|\[\^[^\]]+\]:)/;
const INDENTED = /^(?: {4}| {0,3}\t)/;
// Obsidian takes a line indented with one to three spaces and a tab for a paragraph, not for code.
const SPACES_TAB = /^ {1,3}\t/;
// Unlike other paragraphs, a list or a quote that starts there can have a comment on several lines.
const LIST_OR_QUOTE = new RegExp(`${LIST_ITEM.source}|^[ \\t]*>`);

// A quote or a list item does not take in such a line without its marks or indent.
export const ENDS_BLOCK =
  /^(?:[ \t]*(?:[-*+]|1[.)])\s| {0,3}(?:%%|#{1,6}(?:\s|$)|([-*_])(?:[ \t]*\1){2,}\s*$))/;

// A %% at the start of a line or of a list item, which can be a task.
const STARTS_WITH_COMMENT = /^[\s>]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?)?%%/;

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
// has to close on the same line, or the rest of the note is hidden. With `keepUnclosed`, a %% that
// does not close on the same line is text.
function scanLine(line: string, inComment: boolean, keepUnclosed = false) {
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
    } else if (
      line.startsWith('%%', position) &&
      !(keepUnclosed && line.indexOf('%%', position + 2) < 0)
    ) {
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

/** What `walkLines` knows about a line of code. */
interface CodeLine {
  /** The line is code because of its indent. */
  indented?: boolean;
  /** The index of an indented line that is a paragraph in Obsidian. */
  paragraph?: number;
  /** The fence that the line is in. */
  fence?: Fence;
  /** Given for the line that opens the fence: whether it is in a list. */
  inList?: boolean;
}

/**
 * Goes through the lines of a note and tells code blocks apart from text. A fence that is indented
 * and never closed is text, unless `allowUnclosed` is set.
 *
 * Some lines that are taken for code here are a paragraph in Obsidian, which `onCode` is told.
 */
function walkLines(
  lines: string[],
  onCode: (line: string, details: CodeLine) => TextLine | void,
  onText: (line: string, index: number, inList: boolean) => TextLine,
  allowUnclosed = false,
) {
  let open = false;
  let fence: Fence | null = null;
  let inList = false;
  let inIndentedCode = false;
  // Whether the indented code has turned out to be a paragraph.
  let inParagraph = false;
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
      onCode(line, { fence });
      if (closesFence(line, fence)) fence = null;
    } else if (!startsOpen && (fence = openFence(lines, index, inList, allowUnclosed))) {
      onCode(line, { fence, inList });
      inIndentedCode = false;
      if (LIST_ITEM.test(line)) inList = true;
    } else if (
      !startsOpen &&
      !inList &&
      !blank &&
      INDENTED.test(line) &&
      (afterBlank || inIndentedCode)
    ) {
      inParagraph = SPACES_TAB.test(line) || (inParagraph && !afterBlank);
      const result = onCode(line, { indented: true, paragraph: inParagraph ? index : undefined });
      open = result?.open ?? false;
      if (result?.stop) return;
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

/**
 * Removes the comments. `hidden` has the text of the comments, split by line. With `asCode`, a line
 * that only looks like code is left as it is.
 */
export function stripObsidianComments(content: string, asCode = false) {
  const lines = splitLines(content);
  let result = '';
  const hidden: string[] = [];
  let unclosed = false;
  // Where the open comment started. `indent` is what a list asks of its lines. `lazy` is set for an
  // indented line that only goes on with a paragraph, where Obsidian does not start a comment.
  let opener = { depth: 0, indent: 0, lazy: false, ended: false };
  /** The column of the text of the last list item. */
  let listColumn = 0;
  let afterBlank = false;
  // Set where Obsidian can start a new comment with a %% that would close one here. All that follows
  // is left out, which hides too much if that new comment is closed again, or is none.
  let cut: number | undefined;

  const hideAfter = (index: number) => {
    for (const rest of lines.slice(index + 1)) hidden.push(rest);
  };
  const add = (line: string, scanned: ReturnType<typeof scanLine>) => {
    hidden.push(...scanned.hidden);
    // The comments are still listed one by one as well, so that their fields are read.
    if (cut !== undefined) hidden.push(line);
    result += scanned.text;
  };

  walkLines(
    lines,
    (line, { paragraph }) => {
      afterBlank = false;
      if (paragraph === undefined || asCode) {
        if (cut !== undefined) hidden.push(line);
        result += line;
        return;
      }
      const block = LIST_OR_QUOTE.test(line);
      const scanned = scanLine(line, false, !block);
      add(line, scanned);
      // The code after this line is not scanned for the end of a comment, so all of it is hidden.
      unclosed = scanned.inComment || scanned.hideRest;
      if (unclosed) {
        hideAfter(paragraph);
        // The comments in those lines are listed on their own as well, so that their fields are read.
        for (const rest of lines.slice(paragraph + 1)) {
          hidden.push(...scanLine(rest, false, true).hidden);
        }
      }
      return { open: false, stop: unclosed };
    },
    (line, index, inList) => {
      const { quoteDepth, rest } = splitQuote(line);
      const blank = !rest.trim();
      if (unclosed) {
        const indent = indentOf(quoteDepth > opener.depth ? line : rest);
        if (quoteDepth < opener.depth || indent < opener.indent) {
          opener.ended ||= blank ? quoteDepth < opener.depth : afterBlank || ENDS_BLOCK.test(rest);
        }
        const startsNew =
          (opener.ended && line.includes('%%')) ||
          (opener.lazy &&
            // Two on one line are a comment of their own in Obsidian.
            (line.split('%%').length > 2 ||
              (indentOf(rest) < 4 && STARTS_WITH_COMMENT.test(line))));
        if (startsNew) cut ??= result.length;
      } else if (!blank) {
        const item = LIST_PREFIX.exec(rest);
        if (item) listColumn = columns(item[0]);
        else if (afterBlank && /^\S/.test(rest)) listColumn = 0;
      }

      const scanned = scanLine(line, unclosed);
      add(line, scanned);
      if (scanned.inComment && !unclosed) {
        const indent = indentOf(rest);
        const listed = inList || listColumn > 0;
        opener = {
          depth: quoteDepth,
          indent: listed ? Math.min(indent, listColumn || indent) : 0,
          lazy: !listed && indent >= 4,
          ended: false,
        };
      }
      afterBlank = blank;
      if (scanned.hideRest) hideAfter(index);
      unclosed = scanned.inComment || scanned.hideRest;
      return { open: scanned.inComment, stop: scanned.hideRest };
    },
  );

  return {
    content: result.slice(0, cut),
    /** The content if each such %% closed its comment. */
    paired: result,
    hidden,
    unclosed: unclosed || cut !== undefined,
  };
}

export const CODE = '\0';
export const ESCAPED = '\x01';

const LIST_PREFIX = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]{1,4}(?=\S)|)/;
const EMPTY_QUOTE_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+>\s*$/;
const HEADING = /^ {0,3}#{1,6}\s/;
// Unlike `QUOTE_PREFIX`, this leaves a tab after a quote mark, where Obsidian counts it as indent.
const QUOTE_MARKS = /^(?: {0,3}> ?)*/;
// In Obsidian, one to three spaces and a tab do not make indented code, unless a quote mark follows.
const SPACED_TAB = /^ {1,3}\t(?![ \t]*>)/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const HTML = /^ {0,3}<[!/?a-z]/i;
// A quote takes in a numbered item that does not start at 1, even without its mark.
const LATER_NUMBER = /^[ \t]*(?!1[.)])\d+[.)]/;
// Besides a heading, a rule and HTML, a quote cannot take in a definition without its mark.
const DEFINITION = /^ {0,3}\[[^\]]+\]:/;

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
  return scanCode(content).mask;
}

/**
 * The same text, with `CODE` only in the lines of indented code, which can look like anything,
 * such as a fence. Positions stay the same. With `withParagraphs`, also in the indented lines that
 * `maskCode` takes for code although they are a paragraph in Obsidian.
 */
export function maskIndentedCode(content: string, withParagraphs = false) {
  const { indented, paragraphs } = scanCode(content);
  if (!withParagraphs) return indented;
  return Array.from(indented.split(''), (char, i) => (paragraphs[i] === CODE ? CODE : char)).join(
    '',
  );
}

/**
 * Where lines start that can look like the start of a block. In `continuations`, a line is indented
 * too far for one and goes on with a paragraph. In `fenced`, it is inside a fenced block.
 */
export function findLinesWithoutBlock(content: string) {
  const { continuations, fenced } = scanCode(content);
  return { continuations, fenced };
}

function scanCode(content: string) {
  const lines = splitLines(content);
  const hasQuote = lines.some(line => splitQuote(line).quoteDepth);
  let mask = '';
  let indented = '';
  let paragraphs = '';
  const continuations = new Set<number>();
  const fenced = new Set<number>();
  // Such a paragraph is left as code from a quote mark on. Obsidian shows the lines after it as
  // code, and a fence that is matched from the line of the mark can take in the next query.
  let quoted = false;
  /** The fence that the last line of code was in. */
  let lastFence: Fence | undefined;
  /** How many characters of the next line belong to a code span of this one. */
  let spanLeft = 0;
  /** The indent of the text of a list, for each depth of quotes. A list outside a quote has none in it. */
  const listIndents = [0];
  /** The column after the marker of the last list item, for each depth of quotes. */
  const markerEnds = [0];
  /** The depth of the quote that a line without its marks can still belong to. */
  let openQuote = 0;
  // Whether indented code can start or go on here.
  let codeCanFollow = true;
  /** How many quote marks the line before has, if it is blank. */
  let blankDepth = 0;

  const fill = (text: string, char: string) => text.replace(/[^\r\n]/g, char);

  /**
   * Whether a line with text, which no code span has reached, is indented code. It is noted if it
   * is indented as far as code but goes on with a paragraph.
   */
  const startsIndentedCode = (line: string, inList: boolean) => {
    const marks = QUOTE_MARKS.exec(line)?.[0] ?? '';
    const quoteDepth = marks.split('>').length - 1;
    const rest = line.slice(marks.length);
    const indent = indentOf(rest);
    // A line with fewer quote marks goes on with the text of the quote, but indented code ends it.
    const leavesQuote = quoteDepth < openQuote && !rest.trimStart().startsWith('>');
    const afterBreak = codeCanFollow || quoteDepth > openQuote || leavesQuote;
    const listIndent = quoteDepth ? (listIndents[quoteDepth] ?? 0) : inList ? listIndents[0] : 0;
    // A note without quotes is left to the rules above.
    const spacedTab = hasQuote && !listIndent && SPACED_TAB.test(rest);
    // In a quote, a list does not take in a line indented by four after a blank line, if the
    // line is not right of its marker.
    const leftOfList =
      !!quoteDepth && blankDepth <= quoteDepth && indent === 4 && markerEnds[quoteDepth] >= 4;
    // Every line that is added to the mask is added in full, so this is where the line starts.
    if (!afterBreak && indent >= listIndent + 4) continuations.add(mask.length);
    return afterBreak && (indent >= listIndent + 4 || leftOfList) && !spacedTab;
  };

  walkLines(
    lines,
    (line, { indented: isIndented, paragraph, fence, inList = false }) => {
      quoted = paragraph !== undefined && (quoted || /^[ \t]*>/.test(line));
      const isParagraph = paragraph !== undefined && !quoted;
      let isExample = !!isIndented && !isParagraph;
      if (fence && fence !== lastFence) {
        // Also without quotes, Obsidian runs a query after spaces and a tab.
        const rest = line.slice(QUOTE_MARKS.exec(line)?.[0].length);
        const startsCode = startsIndentedCode(line, inList);
        fence.example = !SPACED_TAB.test(rest) && startsCode;
        fence.continued = continuations.has(mask.length);
        isExample = fence.example;
      } else if (fence?.example && line.trim()) {
        // The indented code can end before what looks like its fence does.
        fence.example = indentOf(line.slice(QUOTE_MARKS.exec(line)?.[0].length)) >= 4;
        isExample = fence.example;
      } else if (fence) {
        isExample = !!fence.example;
      }
      if (fence && fence === lastFence && !fence.continued) fenced.add(mask.length);
      lastFence = fence;
      mask += fill(line, CODE);
      indented += isExample ? fill(line, CODE) : line;
      paragraphs += isParagraph ? fill(line, CODE) : line;
      // Indented code that starts like a list item is not one.
      if (!(isIndented && hasQuote) && LIST_ITEM.test(line))
        listIndents[0] = columns(LIST_PREFIX.exec(line)?.[0] ?? '');
      codeCanFollow = true;
      blankDepth = line.trim() ? Infinity : 0;
      const { quoteDepth, rest } = splitQuote(line);
      openQuote = quoteDepth;
      // A fence ends the lists of inner quotes, and a list that it is not indented into.
      if (rest.trim()) {
        listIndents.length = Math.min(listIndents.length, quoteDepth + 1);
        if (quoteDepth && !LIST_ITEM.test(rest)) {
          listIndents[quoteDepth] = Math.min(listIndents[quoteDepth] ?? 0, indentOf(rest));
        }
      }
    },
    (line, index, inList) => {
      let position = Math.min(spanLeft, line.length);
      spanLeft -= position;
      mask += fill(line.slice(0, position), CODE);
      indented += line.slice(0, position);
      paragraphs += line.slice(0, position);

      const marks = QUOTE_MARKS.exec(line)?.[0] ?? '';
      const quoteDepth = marks.split('>').length - 1;
      const rest = line.slice(marks.length);
      if (position === 0 && rest.trim()) {
        const indent = indentOf(rest);
        // The comments above miss this code on purpose: code is where a comment would be published.
        if (startsIndentedCode(line, inList)) {
          indented += fill(line, CODE);
          paragraphs += line.slice(position);
          mask += fill(line, CODE);
          codeCanFollow = true;
          blankDepth = Infinity;
          openQuote = quoteDepth;
          // Code that leaves quotes ends their lists.
          listIndents.length = Math.min(listIndents.length, quoteDepth + 1);
          return { open: false };
        }
        if (blankDepth < Infinity) {
          // A list ends at a line, or at a quote mark, that is indented less than its text.
          const outer = marks.split('>');
          for (let depth = blankDepth; depth < quoteDepth; depth++) {
            const mark = indentOf(outer[depth].slice(depth ? 1 : 0));
            if (mark < (listIndents[depth] ?? 0)) listIndents[depth] = 0;
          }
        }
        // A heading or a rule ends a list unless it is indented into it, even after text.
        const rule = RULE.test(rest);
        const endsList = rule || HEADING.test(rest);
        // In a quote, a rule of spaced characters is not taken for a list item.
        const listItem = !(quoteDepth && rule) && LIST_ITEM.test(rest);
        // A line that ends a quote ends the lists in it too. A footnote goes on with the quote.
        const breaksIn =
          listItem &&
          !rest.trimStart().startsWith('[^') &&
          !(quoteDepth < openQuote && LATER_NUMBER.test(rest));
        if (endsList || HTML.test(rest) || breaksIn) {
          listIndents.length = Math.min(listIndents.length, quoteDepth + 1);
        }
        // A quote takes in a footnote definition without its mark.
        const takenIn = quoteDepth < openQuote && rest.trimStart().startsWith('[^');
        if (listItem) {
          const prefix = LIST_PREFIX.exec(rest)?.[0];
          markerEnds[quoteDepth] = columns(prefix?.trimEnd() ?? '');
          // A footnote has no marker, and its text is indented by four.
          listIndents[takenIn ? openQuote : quoteDepth] = prefix ? columns(prefix) : 4;
        } else if (
          (hasQuote && endsList) ||
          (codeCanFollow && (blankDepth === Infinity || blankDepth <= quoteDepth))
        ) {
          listIndents[quoteDepth] = Math.min(listIndents[quoteDepth] ?? 0, indent);
        }
        if (
          !takenIn &&
          (quoteDepth > openQuote ||
            listItem ||
            endsList ||
            HTML.test(rest) ||
            DEFINITION.test(rest))
        ) {
          openQuote = quoteDepth;
        }
        // A quote that starts in the line of a list marker goes on in the same way.
        if (rest.replace(LIST_PREFIX, '').startsWith('>') && LIST_ITEM.test(rest)) {
          openQuote = quoteDepth + 1;
        }
      } else if (position === 0) {
        // A blank line ends the quotes that it has no mark for, and their lists.
        listIndents.length = Math.min(listIndents.length, quoteDepth + 1);
        openQuote = quoteDepth;
      }
      // An empty quote has no paragraph to go on with, after a list marker too.
      const text = rest.replace(EMPTY_QUOTE_ITEM, '');
      codeCanFollow = !text.trim() || HEADING.test(text);
      blankDepth = rest.trim() ? Infinity : quoteDepth;

      indented += line.slice(position);
      paragraphs += line.slice(position);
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

  return { mask, indented, paragraphs, continuations, fenced };
}
