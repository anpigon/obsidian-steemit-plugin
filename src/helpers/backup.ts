import { App, getFrontMatterInfo, normalizePath, parseYaml, TFile, TFolder } from 'obsidian';

import { AccountSettings } from './accounts';
import { createNote, noteContent, noteName } from './import-post';
import { SteemitClient, SteemitContent } from './steemit-client';
import { parseSteemitUrl, postUrl } from './utils';

/**
 * Between two list requests. api.steemit.com is shared by everyone and a backup is not urgent. With
 * 100 posts in each request, this adds only some ten seconds for 1,000 posts.
 */
export const REQUEST_PAUSE_MS = 1000;
/** Waits before a failed list request is tried again. */
export const RETRY_PAUSES_MS = [2000, 4000, 8000];
/** So many posts that cannot be saved one after the other mean that the next ones cannot either. */
export const MAX_FAILURES_IN_A_ROW = 5;

/** Names a post that cannot have a `url`, so that it is not saved again. */
const PROPERTY_WITHOUT_URL = 'steemit-backup';

export interface BackupCounts {
  saved: number;
  skipped: number;
  failures: { post: string; reason: string }[];
}

export interface BackupResult extends BackupCounts {
  /** Only "complete" means that the end of the list was reached. */
  status: 'complete' | 'stopped' | 'list-failed' | 'too-many-failures';
  /** Why the list could not be read. */
  error?: string;
}

export interface BackupOptions {
  app: App;
  /** A valid account name. */
  account: string;
  folderPath: string;
  settings: AccountSettings | undefined;
  onProgress?: (counts: BackupCounts) => void;
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Some file systems take names as the same when only case or Unicode form differ. */
const nameKey = (name: string) => name.normalize('NFC').toUpperCase().toLowerCase();

/**
 * The folder that the user typed, as a path of the vault. Throws when it cannot hold notes. "/" is
 * the whole vault.
 */
export function folderPathOf(input: string) {
  if (!input.trim()) throw new Error('Enter a folder.');
  const path = normalizePath(input.trim());
  if (path === '/') return path;
  // Obsidian does not show what starts with a dot, so the notes could not be found again.
  if (path.split('/').some(part => /^\.|[. ]$|[\\:*?"<>|#^[\]\p{Cc}]/u.test(part))) {
    throw new Error(`"${path}" is not a valid folder.`);
  }
  return path;
}

/** The folder at the path as far as it exists, and the names that are missing. */
export function findFolder(app: App, path: string) {
  let folder = app.vault.getRoot();
  const names = path === '/' ? [] : path.split('/');
  while (names.length) {
    const child =
      folder.children.find(({ name }) => name === names[0]) ??
      folder.children.find(({ name }) => nameKey(name) === nameKey(names[0]));
    if (!child) break;
    if (!(child instanceof TFolder)) throw new Error(`"${child.path}" is a file, not a folder.`);
    folder = child;
    names.shift();
  }
  return { folder, missing: names };
}

async function createFolder(app: App, path: string) {
  const found = findFolder(app, path);
  let folder = found.folder;
  for (const name of found.missing) {
    folder = await app.vault.createFolder(normalizePath(`${folder.path}/${name}`));
  }
  return folder;
}

const postKey = (author: string, permlink: string) => `${author}/${permlink}`;

async function propertiesOf(app: App, file: TFile) {
  const cache = app.metadataCache.getFileCache(file);
  if (cache) return cache.frontmatter;
  // Obsidian has not read the note yet, for example because it was just created.
  const { exists, frontmatter } = getFrontMatterInfo(await app.vault.cachedRead(file));
  if (!exists) return undefined;
  try {
    return parseYaml(frontmatter) as Record<string, unknown> | null;
  } catch {
    return undefined;
  }
}

/** The posts that the notes in the folder and its subfolders are copies of. */
async function postsIn(app: App, folder: TFolder, signal: AbortSignal) {
  const posts = new Set<string>();
  const folders = [folder];
  for (let next = folders.pop(); next && !signal.aborted; next = folders.pop()) {
    for (const child of next.children) {
      if (child instanceof TFolder) folders.push(child);
      if (!(child instanceof TFile) || child.extension !== 'md') continue;
      const properties = await propertiesOf(app, child);
      const url = properties?.url as unknown;
      const target = typeof url === 'string' ? parseSteemitUrl(url) : null;
      if (target) posts.add(postKey(target.author, target.permlink));
      const other = properties?.[PROPERTY_WITHOUT_URL] as unknown;
      if (typeof other === 'string') posts.add(other);
    }
  }
  return posts;
}

/** Waits, but not longer than until the backup is stopped. */
function pause(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const done = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = window.setTimeout(done, milliseconds);
    signal.addEventListener('abort', done);
  });
}

/** A page of the list, or null when the backup was stopped. */
async function listPage(account: string, start: string, signal: AbortSignal) {
  for (let attempt = 0; !signal.aborted; attempt++) {
    try {
      const page = await new SteemitClient().getPostsByAuthor(account, start);
      if (!Array.isArray(page) || !page.every(post => typeof post?.permlink === 'string')) {
        throw new Error('The reply of the Steem node could not be understood.');
      }
      return signal.aborted ? null : page;
    } catch (error) {
      console.warn(error);
      if (attempt >= RETRY_PAUSES_MS.length) throw error;
      await pause(RETRY_PAUSES_MS[attempt], signal);
    }
  }
  return null;
}

async function savePost(
  app: App,
  folder: TFolder,
  post: SteemitContent,
  settings: AccountSettings | undefined,
) {
  const texts = [post.title, post.body, post.category, post.json_metadata] as unknown[];
  if (!texts.every(text => typeof text === 'string')) {
    throw new Error('The reply of the Steem node could not be understood.');
  }
  const url = postUrl(post.author, post.permlink);
  const properties = url
    ? { url }
    : { [PROPERTY_WITHOUT_URL]: postKey(post.author, post.permlink) };
  const content = noteContent(post, properties, settings);
  await createNote(app, folder, noteName(post.title, post.permlink), content);
}

async function backUp(
  { app, account, folderPath, settings, onProgress }: BackupOptions,
  signal: AbortSignal,
): Promise<BackupResult> {
  const counts: BackupCounts = { saved: 0, skipped: 0, failures: [] };
  const end = (status: BackupResult['status'], error?: string) => ({ ...counts, status, error });
  const path = folderPathOf(folderPath);
  // Fails before any request when the path is a file.
  findFolder(app, path);

  const listed = new Set<string>();
  let present: Set<string> | undefined;
  let folder: TFolder | undefined;
  let failuresInARow = 0;
  let start = '';

  while (!signal.aborted) {
    let page: SteemitContent[] | null;
    try {
      page = await listPage(account, start, signal);
    } catch (error) {
      return end('list-failed', reasonOf(error));
    }
    if (!page) break;

    const next = page.filter(post => !listed.has(post.permlink));
    if (!next.length) {
      // A page starts with the last post of the page before. At the end it has nothing else.
      const isEnd = start ? page.length === 1 && page[0].permlink === start : !page.length;
      return isEnd ? end('complete') : end('list-failed', 'The list did not move forward.');
    }

    for (const post of next) {
      if (signal.aborted) return end('stopped');
      listed.add(post.permlink);
      // Only the account's own posts, whatever the node sends.
      if (post.author !== account || post.parent_author) continue;

      folder ??= await createFolder(app, path);
      present ??= await postsIn(app, folder, signal);
      // The notes may not all have been read.
      if (signal.aborted) return end('stopped');

      const key = postKey(post.author, post.permlink);
      if (present.has(key)) {
        counts.skipped++;
        // On the next run, the posts between two that fail are skipped.
        failuresInARow = 0;
      } else {
        try {
          await savePost(app, folder, post, settings);
          present.add(key);
          counts.saved++;
          failuresInARow = 0;
        } catch (error) {
          console.warn(error);
          counts.failures.push({ post: post.title || post.permlink, reason: reasonOf(error) });
          if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) return end('too-many-failures');
        }
      }
      onProgress?.(counts);
    }

    start = page[page.length - 1].permlink;
    await pause(REQUEST_PAUSE_MS, signal);
  }
  return end('stopped');
}

/** Saves the posts of an account as notes. One backup at a time. */
export class Backup {
  private controller?: AbortController;
  private unloaded = false;

  get isRunning() {
    return !!this.controller;
  }

  async run(options: BackupOptions) {
    if (this.unloaded) throw new Error('The plugin was turned off.');
    if (this.controller) throw new Error('A backup is already running.');
    const controller = (this.controller = new AbortController());
    try {
      return await backUp(options, controller.signal);
    } finally {
      this.controller = undefined;
    }
  }

  /** Ends the run after the post in progress. */
  stop() {
    this.controller?.abort();
  }

  unload() {
    this.unloaded = true;
    this.stop();
  }
}
