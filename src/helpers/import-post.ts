import { App, normalizePath, stringifyYaml, TFile, TFolder } from 'obsidian';

import { AccountSettings, accountNames } from './accounts';
import { parseMetadata, postRecord, SteemitContent } from './steemit-client';

/** Leaves room for a number and ".md" within the 255 bytes that file systems allow. */
const MAX_NAME_BYTES = 200;

/**
 * The content of a note that is a copy of the post, with the given properties kept. Strangers write
 * the post, so every value goes through `stringifyYaml`.
 */
export function noteContent(
  post: SteemitContent,
  properties: Record<string, unknown> | undefined,
  settings: AccountSettings | undefined,
) {
  const { tags } = parseMetadata(post.json_metadata);
  const result: Record<string, unknown> = {
    ...properties,
    category: post.category,
    title: post.title,
    permlink: post.permlink,
    tags: Array.isArray(tags)
      ? tags.filter(tag => typeof tag === 'string' || typeof tag === 'number')
      : typeof tags === 'string' || typeof tags === 'number'
        ? tags
        : undefined,
  };
  // The note is now a copy of this post, so an older record would name the wrong post or account.
  if (accountNames(settings).includes(post.author)) {
    result['steemit-record'] = postRecord(post);
  } else {
    delete result['steemit-record'];
  }
  return `---\n${stringifyYaml(result)}---\n${post.body}`;
}

/** Cuts a name to the limit, and leaves no dot or space at its end. */
function cutName(name: string) {
  let short = '';
  let bytes = 0;
  // By grapheme, so that no character or emoji is cut apart.
  for (const { segment } of new Intl.Segmenter().segment(name)) {
    bytes += new TextEncoder().encode(segment).length;
    if (bytes > MAX_NAME_BYTES) break;
    short += segment;
  }

  return short.replace(/[. ]+$/, '');
}

/** Removes what file names and links do not allow on some system. */
function cleanName(text: string) {
  const name = text
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}\p{Cs}]/gu, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^[. ]+/, '');

  // Windows reserves these, also with an extension. The cut can be what makes the name one of them.
  const allowed = cutName(name).replace(
    /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])(?= *(\.|$))/i,
    '$1_',
  );
  return cutName(allowed);
}

export function noteName(title: string, permlink: string) {
  return cleanName(title) || cleanName(permlink) || 'Untitled';
}

/**
 * Creates a note in the folder without replacing any file, adding a number to the name if needed.
 * Makes no further attempt once `isClosed` says so, and then returns null.
 */
export async function createNote(
  app: App,
  folder: TFolder,
  name: string,
  content: string,
  isClosed = () => false,
): Promise<TFile | null> {
  // Some file systems take names as the same when only case or Unicode form differ.
  const key = (fileName: string) => fileName.normalize('NFC').toUpperCase().toLowerCase();

  for (let number = 0; number < 1000; number++) {
    if (isClosed()) return null;
    const fileName = `${number ? `${name} ${number}` : name}.md`;
    if (folder.children.some(child => key(child.name) === key(fileName))) continue;
    const path = normalizePath(`${folder.path}/${fileName}`);
    try {
      return await app.vault.create(path, content);
    } catch (error) {
      // The file can appear after the check, for example by sync.
      if (!(await app.vault.adapter.exists(path))) throw error;
    }
  }
  throw new Error(`There are too many notes named "${name}".`);
}
