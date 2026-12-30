import type { TFile } from 'obsidian';
import { CODE } from './comments';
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

/** Whether a position is in an HTML comment, which is not shown, so nothing is lost in it. */
function findHtmlComments(text: string, mask: string) {
  /** Where code was left out, in the positions of the text. */
  const cuts: { at: number; total: number }[] = [];
  let total = 0;
  // Not the ones that code only shows.
  const visible = text.replace(/<!--|-->/g, (mark, at: number) => {
    if (mask[at] !== CODE) return mark;
    total += mark.length;
    cuts.push({ at, total });
    return '';
  });
  const positionsOf = (mark: string) => {
    const found: number[] = [];
    for (let at = visible.indexOf(mark); at >= 0; at = visible.indexOf(mark, at + 1)) {
      found.push(at);
    }
    return found;
  };
  const opens = positionsOf('<!--');
  const closes = positionsOf('-->');
  /** How many of the sorted items pass, which are all before the others. */
  const count = <T>(items: T[], passes: (item: T) => boolean) => {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (passes(items[middle])) low = middle + 1;
      else high = middle;
    }
    return low;
  };

  return (index: number) => {
    const end = index - (cuts[count(cuts, cut => cut.at < index) - 1]?.total ?? 0);
    /** The last mark that is whole before `end`. */
    const last = (found: number[], length: number) =>
      found[count(found, at => at + length <= end) - 1] ?? -1;
    return last(opens, 4) > last(closes, 3);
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
