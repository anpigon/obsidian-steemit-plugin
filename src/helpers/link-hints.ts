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
  /** The whole text, what `maskCode` gives for it, and where the brackets start. */
  text: string;
  mask: string;
  index: number;
  /** What is before the pipe. */
  target: string;
  /** The same without the heading. */
  name: string;
  file: TFile | null | undefined;
  /** Whether it became a link to a post. */
  published: boolean;
}

/** An HTML comment is not shown, so nothing is lost in it. */
function isInHtmlComment(text: string, mask: string, index: number) {
  // Not the ones that code only shows.
  const visible = text
    .slice(0, index)
    .replace(/<!--|-->/g, (mark, at: number) => (mask[at] === CODE ? '' : mark));
  return visible.lastIndexOf('<!--') > visible.lastIndexOf('-->');
}

export function addLinkHint(hints: LinkHints, link: ConvertedLink) {
  const { text, mask, index, file, published } = link;
  if (isInHtmlComment(text, mask, index)) return;
  // An odd number of backslashes before `!` escapes it.
  const embed = /(?<!\\)(?:\\\\)*!$/.test(text.slice(0, index));
  // In a table the pipe is written as `\|`.
  const written = link.target.replace(/\\+$/, '').trim();
  const name = link.name.replace(/\\+$/, '').trim();
  const extension = file ? file.extension.toLowerCase() : extensionOf(name);
  // The images are listed in the window already.
  if (isImage(extension) && (file || embed)) return;

  const add = (names: string[], added: string) => {
    if (added && !names.includes(added)) names.push(added);
  };
  const shown = !name
    ? written
    : (file?.path ?? name).replace(extension === 'md' ? /\.md$/i : '', '');
  if (file && extension !== 'md') add(hints.files, shown);
  else if (embed) add(hints.embeds, file ? shown : `${shown} (not found)`);
  else if (published) return;
  else if (!name) add(hints.headings, shown);
  else add(file ? hints.notPublished : hints.notFound, shown);
}
