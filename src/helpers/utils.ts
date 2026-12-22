import type { SteemitPost } from '../types';

export const frontmatterRegex = /^---\n(?:((?!---)(.|\n)*?)\n)?---(\n|$)/;

export function makeDefaultPermlink() {
  return new Date()
    .toISOString()
    .replace(/[^\w]+/g, '')
    .toLowerCase();
}

export function stripFrontmatter(content: string) {
  return content.trimStart().replace(frontmatterRegex, '');
}

export function removeObsidianComments(content: string) {
  return content.replace(/^\n?%%(.+?)%%\n?$/gms, '');
}

export function applyPostFrontMatter(
  frontMatter: Record<string, unknown>,
  post: Pick<SteemitPost, 'category' | 'title' | 'permlink' | 'tags'>,
): Record<string, unknown> {
  const keys = ['category', 'title', 'permlink', 'tags'] as const;
  for (const key of keys) {
    const value = post[key];
    if (value) {
      frontMatter[key] = value;
    } else {
      delete frontMatter[key];
    }
  }
  return frontMatter;
}
