import type { SteemitPost } from '../types';
import { stripObsidianComments } from './comments';

export { stripObsidianComments };

export const frontmatterRegex = /^---\r?\n(?:(?!---)[\s\S]*?\r?\n)?---(\r?\n|$)/;

export function makeDefaultPermlink() {
  return new Date()
    .toISOString()
    .replace(/[^\w]+/g, '')
    .toLowerCase();
}

/** Removes the properties and the blank space at the start, but not the indent of the first line. */
export function stripFrontmatter(content: string) {
  const text = content.trimStart();
  const properties = frontmatterRegex.exec(text);
  if (properties) return text.slice(properties[0].length);

  // The indent can make the line code, which must not be read as text.
  const lead = content.slice(0, content.length - text.length);
  const indent = /(?:^|[\r\n\uFEFF])([ \t]+)$/.exec(lead)?.[1];
  if (!indent) return text;
  const visible = removeObsidianComments(text);
  // A note with nothing to publish has to stay empty.
  if (!visible.trim()) return text;
  // Code keeps its %% comments. Where that would publish one, the indent is removed as before.
  const isSame = removeObsidianComments(indent + text) === indent + visible;
  return isSame ? indent + text : text;
}

export function removeObsidianComments(content: string) {
  return stripObsidianComments(content).content;
}

export function splitTags(tags: string) {
  return tags.split(/[\s,]+/).filter(Boolean);
}

// Reads /@author/permlink and /category/@author/permlink.
export function parseSteemitUrl(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  const at = segments.findIndex(segment => segment.startsWith('@'));
  if (at < 0 || at > 1 || segments.length !== at + 2 || segments[at].length < 2) return null;

  return { author: segments[at].slice(1), permlink: segments[at + 1] };
}

/** Address of a post, or null when the names are not ones the chain accepts. */
export function postUrl(author: string, permlink: string) {
  if (!/^[a-z][a-z0-9.-]+$/.test(author) || !/^[a-z0-9-]+$/.test(permlink)) return null;
  return `https://steemit.com/@${author}/${permlink}`;
}

/** Address of the Steemit post that a `url` property points to, or null for anything else. */
export function steemitPostUrl(url: unknown) {
  if (typeof url !== 'string' || !/^https?:\/\/(www\.)?steemit\.com\//i.test(url.trim()))
    return null;
  const target = parseSteemitUrl(url);
  return target && postUrl(target.author, target.permlink);
}

/**
 * Saves the address when the note has no `url`, or one that points to the post it was published as
 * before. Returns the `url` of the note.
 */
export function saveUrl(
  frontMatter: Record<string, unknown>,
  url: string,
  previousUrl: string | null,
) {
  const current = frontMatter.url as string | string[] | null | undefined;
  const isPrevious = previousUrl !== null && steemitPostUrl(current) === previousUrl;
  if (!current?.toString().trim() || (isPrevious && previousUrl !== url)) frontMatter.url = url;
  return frontMatter.url;
}

export function applyPostFrontMatter(
  frontMatter: Record<string, unknown>,
  post: Pick<SteemitPost, 'category' | 'title' | 'permlink' | 'tags'>,
): Record<string, unknown> {
  const keys = ['category', 'title', 'permlink', 'tags'] as const;
  for (const key of keys) {
    const value = post[key];
    if (value) {
      // 목록형 속성(tags 등)은 목록 형태를 유지한다.
      frontMatter[key] = Array.isArray(frontMatter[key]) ? splitTags(value) : value;
    } else {
      delete frontMatter[key];
    }
  }
  return frontMatter;
}
