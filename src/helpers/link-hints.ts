import type { TFile } from 'obsidian';
import { CODE, ESCAPED } from './comments';
import { extensionOf, isImage } from './images';

/** What a post loses of the `[[...]]` of its note, by name. It only informs the user. */
export interface LinkHints {
  notPublished: string[];
  notFound: string[];
  headings: string[];
  embeds: string[];
  files: string[];
}

export const noLinkHints = (): LinkHints => ({
  notPublished: [],
  notFound: [],
  headings: [],
  embeds: [],
  files: [],
});

/** One `[[...]]` of the post, as it is being converted. */
export interface ConvertedLink {
  /** Where the brackets start. */
  index: number;
  /** What is before the pipe. */
  target: string;
  /** The same without the heading. */
  name: string;
  file: TFile | null | undefined;
  /** Whether it became a link to a post. */
  published: boolean;
}

/**
 * Whether a position is in an HTML comment, which is not shown, so nothing is lost in it. The
 * positions that are asked about have to rise.
 */
function findHtmlComments(text: string, mask: string) {
  /** Where the text of each comment starts, and where the comment ends. */
  const comments: { start: number; end: number }[] = [];
  let open = text.indexOf('<!--');
  while (open >= 0) {
    // One that is escaped, or an example in code, opens nothing.
    if (mask[open] === CODE || mask[open] === ESCAPED) {
      open = text.indexOf('<!--', open + 1);
      continue;
    }
    // What is in a comment is not markdown, so the next mark closes it, whatever the mask says.
    const close = text.indexOf('-->', open + 2);
    const end = close < 0 ? Infinity : close + 3;
    comments.push({ start: open + 4, end });
    open = close < 0 ? -1 : text.indexOf('<!--', end);
  }

  let next = 0;
  return (index: number) => {
    while (next < comments.length && comments[next].end <= index) next++;
    return next < comments.length && comments[next].start <= index;
  };
}

/** An odd number of backslashes before `!` escapes it. */
function isEmbed(text: string, index: number) {
  if (text[index - 1] !== '!') return false;
  let start = index - 1;
  while (text[start - 1] === '\\') start--;
  return (index - 1 - start) % 2 === 0;
}

/** Adds the hints of the links of one text. `mask` is what `maskCode` gives for it. */
export function linkHinter(hints: LinkHints, text: string, mask: string) {
  const isInHtmlComment = findHtmlComments(text, mask);
  const seen = new Set<string>();
  const add = (group: keyof LinkHints, name: string) => {
    if (!name || seen.has(`${group}/${name}`)) return;
    seen.add(`${group}/${name}`);
    hints[group].push(name);
  };

  return ({ index, target, file, published, ...link }: ConvertedLink) => {
    if (isInHtmlComment(index)) return;
    const embed = isEmbed(text, index);
    // In a table the pipe is written as `\|`.
    const written = target.replace(/\\+$/, '').trim();
    const name = link.name.replace(/\\+$/, '').trim();
    const extension = file ? file.extension.toLowerCase() : extensionOf(name);
    // Embedded images are listed in the window already.
    if (embed && isImage(extension)) return;

    const shown = !name
      ? written
      : (file?.path ?? name).replace(extension === 'md' ? /\.md$/i : '', '');
    if (file && extension !== 'md') add('files', shown);
    else if (embed) add('embeds', file ? shown : `${shown} (not found)`);
    else if (published) return;
    else if (!name) add('headings', shown);
    else add(file ? 'notPublished' : 'notFound', shown);
  };
}
