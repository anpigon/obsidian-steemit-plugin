import type { ImageType } from './clean-image';
import { CODE, maskCode } from './comments';

/** An image of the vault that a note shows, as it was when the publish window opened. */
export interface ListedImage {
  path: string;
  type: ImageType;
  /** SHA-256 of what is uploaded, in hex. It is a copy without metadata. */
  hash: string;
  /** Address of this content, once it has been uploaded. */
  url?: string;
}

export interface SkippedImage {
  path: string;
  reason: string;
}

/** The text of a post, cut at the images that can be uploaded. */
export type BodyPart = string | { alt: string; image: ListedImage };

export interface PostImages {
  parts: BodyPart[];
  /** Each path once, in the order of the note. */
  listed: ListedImage[];
  skipped: SkippedImage[];
}

export interface ImageEmbed {
  start: number;
  end: number;
  /** What the note says, without a heading or size. */
  path: string;
  alt: string;
}

/** Whether a file is meant to be an image. What it really is, is read from its content. */
export const isImage = (extension: string) =>
  /^(?:png|jpe?g|gif|webp|svg|bmp|avif|apng|tiff?|heic|heif|ico|jfif)$/.test(extension);

export const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? '';

const WIKI = String.raw`!\[\[(?<target>[^\n[\]|]+)(?:\|(?<label>[^\n]*?))?\]\]`;
const ALT = String.raw`(?<alt>(?:[^\n[\]]|\[[^\n[\]]*\])*)`;
const DESTINATION = String.raw`(?<destination><[^<>\n]*>|(?:[^\s()<]|\([^\s()]*\))+)`;
const TITLE = String.raw`(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?`;
const EMBED = String.raw`${WIKI}|!\[${ALT}\]\([ \t]*${DESTINATION}${TITLE}[ \t]*\)`;

/** Without a size, such as `300` or `300x200`, which Obsidian reads from the end of the alt text. */
const withoutSize = (alt: string) => alt.replace(/(?:^|\\*\|)\s*\d+(?:x\d+)?\s*$/, '').trim();

function decodePath(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * Finds the embeds in a text without comments. They can be of any file, and code has none. `mask`
 * is what `maskCode` gives for the text.
 */
export function findEmbeds(text: string, mask = maskCode(text)): ImageEmbed[] {
  const embeds: ImageEmbed[] = [];
  for (const match of mask.matchAll(new RegExp(EMBED, 'g'))) {
    const start = match.index;
    const end = start + match[0].length;
    const { target, alt, destination } = match.groups as Record<string, string | undefined>;
    if ((target === undefined ? destination : match[0])?.includes(CODE)) continue;

    // The mask has the same length as the text.
    if (target !== undefined) {
      const [path, ...label] = text.slice(start + 3, end - 2).split('|');
      embeds.push({
        start,
        end,
        // In a table the pipe is written as `\|`, and Dataview can escape it once more.
        path: path.replace(/\\+$/, '').split('#')[0].trim(),
        // This was plain text, but becomes markdown.
        alt: withoutSize(label.join('|')).replace(/\\(?!\|)|[[\]]/g, '\\$&'),
      });
    } else if (alt !== undefined && destination) {
      const altEnd = start + 2 + alt.length;
      const from = match[0].indexOf(destination, alt.length + 4) + start;
      const written = text.slice(from, from + destination.length).replace(/^<|>$/g, '');
      if (/^(?:https?:|data:|\/\/)/i.test(written)) continue;
      const path = written.split('#')[0].replace(/\\([!-/:-@[-`{-~])/g, '$1');
      embeds.push({
        start,
        end,
        path: decodePath(path),
        alt: withoutSize(text.slice(start + 2, altEnd)),
      });
    }
  }
  return embeds;
}

/**
 * Whether an alt text only names the file, which is not made public. Dataview writes such a label
 * for a link that has none: `photo.png`, or `photo.png > part` for `photo.png#part`.
 */
export function namesFile(alt: string, path: string) {
  const plain = (text: string) => text.normalize('NFC').toLowerCase();
  const label = plain(alt.replace(/\\([!-/:-@[-`{-~])/g, '$1')).trim();
  const name = plain(path.slice(path.lastIndexOf('/') + 1));
  return (
    [plain(path), name, name.replace(/\.[^.]+$/, '')].includes(label) ||
    label.startsWith(`${name} > `)
  );
}

/** The text of the post with the addresses of the images, as far as they are known. */
export const bodyWithImages = (parts: BodyPart[], unknown = (_image: ListedImage) => '') =>
  parts
    .map(part =>
      typeof part === 'string' ? part : `![${part.alt}](${part.image.url ?? unknown(part.image)})`,
    )
    .join('');
