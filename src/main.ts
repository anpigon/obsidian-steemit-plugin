import { FrontMatterCache, MarkdownView, Notice, Plugin, TFile } from 'obsidian';

import {
  Account,
  accountNames,
  lacksAccounts,
  listedAccounts,
  withAccounts,
} from './helpers/accounts';
import { Backup } from './helpers/backup';
import { checkListed, ImageUrls, uploadImages } from './helpers/image-upload';
import { createNote, noteContent, noteName } from './helpers/import-post';
import { bodyWithImages } from './helpers/images';
import { describeCheck, KeyStore } from './helpers/key-store';
import { accountOf, noteAccount } from './helpers/note-account';
import { Publisher } from './helpers/publisher';
import { FIRST, takePost } from './helpers/render-post';
import { postRecord, recordUrl, SteemitClient, SteemitContent } from './helpers/steemit-client';
import {
  applyPostFrontMatter,
  parseSteemitUrl,
  postUrl,
  saveUrl,
  steemitPostUrl,
} from './helpers/utils';
import { DEFAULT_SETTINGS, SteemitSettingTab } from './settings';
import { SteemitPluginSettings, SteemitPost, SteemitPostOptions } from './types';
import { BackupModal } from './ui/backup_modal';
import { ImportModal } from './ui/import_modal';
import { Connection, SubmitConfirmModal } from './ui/submit_confirm_modal';

/** Local storage: the accounts of this vault, in case an older version saves data.json without them. */
const KNOWN_ACCOUNTS = 'steemit-accounts';

type Settings = SteemitPluginSettings & { accounts: Account[] };

export default class SteemitPlugin extends Plugin {
  settings?: SteemitPluginSettings;
  private checkingKey = false;
  private readonly publishing = new Set<TFile>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly backup = new Backup();
  /** Changes that are already in memory but not yet in data.json. */
  private readonly unsaved = new Set<Partial<SteemitPluginSettings>>();

  readonly imageUrls = new ImageUrls({
    load: id => this.app.loadLocalStorage(id) as unknown,
    save: (id, value) => this.app.saveLocalStorage(id, value),
  });

  readonly keys = new KeyStore({
    settings: () => this.settings ?? DEFAULT_SETTINGS,
    update: (change, needsFile) => this.updateSettings(change, needsFile),
    secrets: {
      getSecret: id => this.app.secretStorage.getSecret(id),
      setSecret: (id, secret) => this.app.secretStorage.setSecret(id, secret),
    },
    local: {
      load: id => this.app.loadLocalStorage(id) as unknown,
      save: (id, value) => this.app.saveLocalStorage(id, value),
    },
    startedAt: performance.timeOrigin,
    lookupAccount: username => this.lookupAccount(username),
    // Stays until clicked: these ask the user to act.
    notify: message => new Notice(message, 0),
  });

  async onload() {
    await this.loadSettings();
    this.registerMarkdownPostProcessor(takePost, FIRST);

    this.addCommand({
      id: 'publish',
      name: 'Publish current note',
      checkCallback: checking => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || !view.file) {
          return false;
        }
        if (!checking) {
          void this.publishSteemit(view.file);
        }
        return true;
      },
    });

    this.addCommand({
      id: 'import-from-url',
      name: 'Import from URL',
      checkCallback: checking => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || !view.file) {
          return false;
        }
        if (!checking) {
          void this.scrapSteemit(view, view.file);
        }
        return true;
      },
    });

    this.addCommand({
      id: 'import-new-note',
      name: 'Import post into a new note',
      callback: () => new ImportModal(this.app, (...args) => this.importIntoNewNote(...args)).open(),
    });

    this.addCommand({
      id: 'back-up-posts',
      name: 'Back up all posts of an account',
      callback: () => {
        const modal = new BackupModal(this.app, this.backup, this.settings);
        this.register(() => modal.close());
        modal.open();
      },
    });

    this.addCommand({
      id: 'open-published-post',
      name: 'Open published post',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        const url = file && this.getPublishedUrl(file);
        if (!url) {
          return false;
        }
        if (!checking) {
          window.open(url, '_blank');
        }
        return true;
      },
    });

    // This adds a settings tab so the user can configure various aspects of the plugin
    this.addSettingTab(new SteemitSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => void this.syncKey());
  }

  onunload() {
    this.backup.unload();
  }

  /** data.json was changed by another device or program. */
  async onExternalSettingsChange() {
    await this.loadSettings();
    await this.syncKey();
  }

  lookupAccount(username: string) {
    return new SteemitClient().getAccount(username);
  }

  private async syncKey() {
    try {
      const stored = await this.loadStored();
      if (stored && lacksAccounts(stored, this.knownAccounts())) {
        await this.updateSettings(() => ({}));
      }
      await this.keys.sync();
    } catch (error) {
      console.warn('Steemit: could not check the stored key.', error);
    }
  }

  /** What data.json holds, or null when there is no such file. */
  private async loadStored(): Promise<SteemitPluginSettings | null> {
    const stored = (await this.loadData()) as Partial<SteemitPluginSettings> | null;
    return stored && { ...DEFAULT_SETTINGS, ...stored };
  }

  private knownAccounts() {
    const known = this.app.loadLocalStorage(KNOWN_ACCOUNTS) as Account[] | null | undefined;
    return Array.isArray(known) ? known : [];
  }

  /** One at a time, so that no read or write of data.json can undo another. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** Puts what data.json holds in memory, but keeps what the user has changed since then. */
  private useSettings(settings: Settings) {
    this.settings = Object.assign({ ...settings }, ...this.unsaved) as Settings;
  }

  loadSettings() {
    return this.enqueue(() => this.readSettings());
  }

  private async readSettings() {
    const file = await this.loadStored();
    // The file can be missing for a moment, for example while a sync tool replaces it.
    if (!file && this.settings) return;
    const stored = file ?? DEFAULT_SETTINGS;
    const known = this.knownAccounts();
    this.useSettings(withAccounts(stored, known));
    // Without a username that only an older version has written: it saves every letter typed.
    this.app.saveLocalStorage(KNOWN_ACCOUNTS, listedAccounts(stored, known));
    this.keys.carryOver();
    this.keys.updateOldMarker();
  }

  /**
   * Changes only what `change` returns for the data.json of this moment, because another device may
   * have written it. Without a file it starts from the settings in memory, or does nothing when
   * `needsFile` is set.
   */
  updateSettings(
    change: (current: Settings) => Partial<SteemitPluginSettings> | null,
    needsFile = false,
  ) {
    return this.enqueue(async () => {
      const stored = await this.loadStored();
      if (!stored && needsFile) return false;
      const current = withAccounts(
        stored ?? this.settings ?? DEFAULT_SETTINGS,
        this.knownAccounts(),
      );
      const patch = change(current);
      if (!patch) return false;
      const next = { ...current, ...patch };
      await this.saveData(next);
      this.app.saveLocalStorage(KNOWN_ACCOUNTS, next.accounts);
      this.unsaved.delete(patch);
      this.useSettings(next);
      this.keys.updateOldMarker();
      return true;
    });
  }

  async saveSettings(patch: Partial<SteemitPluginSettings>) {
    this.unsaved.add(patch);
    try {
      await this.updateSettings(() => patch);
    } finally {
      this.unsaved.delete(patch);
    }
  }

  async changeAccounts(change: (current: Settings) => Partial<SteemitPluginSettings>) {
    await this.updateSettings(change);
  }

  private getPublishedUrl(file: TFile) {
    const frontMatter = new Publisher(this).getFrontMatter(file);
    const permlink = frontMatter?.permlink as string | number | null | undefined;
    return (
      steemitPostUrl(frontMatter?.url) ??
      postUrl(accountOf(frontMatter, this.settings), permlink?.toString() ?? '')
    );
  }

  async scrapSteemit(view: MarkdownView, file: TFile) {
    try {
      const frontmatter = new Publisher(this).getFrontMatter(file);
      const url = frontmatter?.url as string | undefined;
      if (!url) {
        throw new Error('Front Matter not found. expect a url.');
      }

      const target = parseSteemitUrl(url);
      if (!target) {
        throw new Error('Could not read the author and permlink from the url.');
      }

      const isEditing = () => view.file === file && view.getMode() === 'source';
      const original = isEditing() ? view.editor.getValue() : await this.app.vault.read(file);
      const assertUnchanged = (current: string) => {
        if (current !== original) {
          throw new Error('The note was changed during the import. Please try again.');
        }
      };

      const res = await new SteemitClient().getPost(target.author, target.permlink);
      // The API answers with empty fields, not an error, when there is no such post.
      if (!res?.author || !res.permlink) {
        throw new Error('Post not found. The note was not changed.');
      }
      const content = noteContent(res, frontmatter, this.settings);

      if (isEditing()) {
        assertUnchanged(view.editor.getValue());
        view.editor.setValue(content);
      } else {
        await this.app.vault.process(file, current => {
          assertUnchanged(current);
          return content;
        });
      }
    } catch (ex) {
      console.warn(ex);
      new Notice(String(ex));
    }
  }

  async importIntoNewNote(post: SteemitContent, isClosed = () => false) {
    const url = postUrl(post.author, post.permlink);
    const content = noteContent(post, url ? { url } : {}, this.settings);
    const source = this.app.workspace.getActiveFile()?.path ?? '';
    const folder = this.app.fileManager.getNewFileParent(source);
    const name = noteName(post.title, post.permlink);
    const file = await createNote(this.app, folder, name, content, isClosed);
    if (!file || isClosed()) return;
    try {
      // Reuses the current tab like a click on a file, but not a pinned one.
      await this.app.workspace.getLeaf(false).openFile(file);
    } catch (error) {
      console.warn(error);
      new Notice(`The note "${file.path}" was created, but could not be opened.`);
    }
  }

  /** Finds and checks the key of an account, and returns what is needed to publish from it. */
  async connect(username: string): Promise<Connection> {
    const key = await this.keys.findKey(username);
    const result = await this.keys.checkKey(username, key, true);
    if (!key || (result !== 'posting' && result !== 'offline')) {
      return { message: describeCheck(result, username), client: null, isCurrent: () => false };
    }
    const isCurrent = () =>
      accountNames(this.settings).includes(username) && this.keys.getKey(username) === key;
    const client = new SteemitClient(username, key, undefined, () => {
      if (!isCurrent()) {
        throw new Error(
          `The post was not sent, because "${username}" or its key was changed in the settings.`,
        );
      }
    });
    const message =
      result === 'offline' ? `${describeCheck(result, username)} You can still publish.` : '';
    return { message, client, isCurrent };
  }

  /** For the only account: tells the user why it cannot publish, instead of opening the window. */
  private async connectOnly(username: string): Promise<Connection | null> {
    if (this.checkingKey) {
      new Notice('Steemit: still checking your key. The publish window opens after that.');
      return null;
    }
    this.checkingKey = true;
    try {
      const { message, ...connection } = await this.connect(username);
      if (message) new Notice(`Steemit: ${message}`, 10000);
      return connection.client && { ...connection, message: '' };
    } finally {
      this.checkingKey = false;
    }
  }

  private isPublishing(file: TFile) {
    if (!this.publishing.has(file)) return false;
    new Notice('This note is still being published. Try again when that is done.');
    return true;
  }

  async publishSteemit(file: TFile) {
    if (this.isPublishing(file)) return;
    try {
      const publisher = new Publisher(this);
      const account = () => accountOf(publisher.getFrontMatter(file), this.settings);

      const start = account();
      const names = accountNames(this.settings);
      let first: Connection | undefined;
      // Otherwise the window tells what is wrong, because another account can be chosen there.
      if (!start || !names.some(name => name !== start)) {
        const only = await this.connectOnly(names.length ? start : '');
        if (!only) return;
        first = only;
      }

      const post = await publisher.generate(file);
      if (!post.body.trim()) {
        throw new Error('Content is empty.');
      }

      if (account() !== start || (first && !first.isCurrent())) {
        throw new Error('The account settings changed. Run the command again.');
      }

      const readNote = () => {
        const frontMatter = publisher.getFrontMatter(file);
        return {
          record: frontMatter?.['steemit-record'] as unknown,
          noteAccount: noteAccount(frontMatter, this.settings),
        };
      };
      const note = readNote();
      const opened = JSON.stringify(note);
      new SubmitConfirmModal(this, post, {
        account: start,
        ...note,
        isNoteCurrent: () => JSON.stringify(readNote()) === opened,
        first,
        connect: username => this.connect(username),
        onSubmit: (client, post, postOptions, existing) => {
          void this.publishAndUpdate(client, post, postOptions, file, existing);
        },
        warnings: publisher.warnings,
        hints: publisher.hints,
        images: publisher.images,
        readNote: () => this.readNote(file),
        path: file.path,
      }).open();
    } catch (e) {
      new Notice(String(e));
    }
  }

  async publishAndUpdate(
    client: SteemitClient,
    post: SteemitPost,
    postOptions: SteemitPostOptions,
    file: TFile,
    existing?: SteemitContent,
  ) {
    // Checked again, because a window that was opened earlier can still be submitted.
    if (this.isPublishing(file)) return;
    this.publishing.add(file);
    try {
      await this.sendAndSave(client, post, postOptions, file, existing);
    } finally {
      this.publishing.delete(file);
    }
  }

  /** The text of a note as the user sees it, which can be newer than the file. */
  private async readNote(file: TFile) {
    const view = this.app.workspace
      .getLeavesOfType('markdown')
      .map(leaf => leaf.view)
      .find(view => view instanceof MarkdownView && view.file === file) as MarkdownView | undefined;
    const text = view ? view.getViewData() : await this.app.vault.read(file);
    return text.replace(/\r\n/g, '\n');
  }

  /** Uploads the images and returns the text of the post with their addresses. */
  private async uploadImages(
    client: SteemitClient,
    { parts, listed, isCurrent }: NonNullable<SteemitPostOptions['images']>,
  ) {
    let progress: Notice | undefined;
    const showProgress = (path: string, number: number, total: number) => {
      progress ??= new Notice('', 0);
      progress.setMessage(`Uploading image ${number} of ${total}: ${path}`);
    };
    try {
      await uploadImages(listed, client, this.app.vault, this.imageUrls, showProgress);
    } finally {
      progress?.hide();
    }
    // The uploads can take minutes, in which the post can be edited or the note can be synced.
    if (!(await isCurrent())) {
      throw new Error(
        'The post on Steemit or the note changed during the upload, or could not be checked again. Run the command again.',
      );
    }
    await checkListed(listed, this.app.vault);
    return bodyWithImages(parts);
  }

  private async sendAndSave(
    client: SteemitClient,
    post: SteemitPost,
    postOptions: SteemitPostOptions,
    file: TFile,
    existing?: SteemitContent,
  ) {
    const url = postUrl(client.username, post.permlink);
    const { images } = postOptions;
    /** Tells which images stay public although there is no post. */
    const publicImages = () => {
      const paths = images?.listed.filter(image => image.url).map(({ path }) => `"${path}"`);
      return paths?.length ? ` These images are already public: ${paths.join(', ')}.` : '';
    };
    if (images) {
      try {
        post = { ...post, body: await this.uploadImages(client, images) };
      } catch (err) {
        console.warn(err);
        const reason = err instanceof Error ? err.message : String(err);
        // Stays until clicked, because it tells what is public now.
        new Notice(`The post was not published. ${reason}${publicImages()}`, 0);
        return;
      }
    }

    try {
      await client.publishPost(post, postOptions, existing);
      const message = createFragment(el => {
        el.appendText(`Post ${existing ? 'updated' : 'published'} successfully! `);
        if (url) el.createEl('a', { text: 'Open post', href: url, attr: { target: '_blank' } });
      });
      new Notice(message, 10 * 1000);
    } catch (err) {
      console.warn(err);
      new Notice(String(err) + publicImages(), publicImages() ? 0 : undefined);
      return;
    }

    try {
      const record = postRecord(client.createCommentOperation(post, existing));
      const savedUrl = await this.updateFileContent(post, file, record, url);
      const savedPost = steemitPostUrl(savedUrl);
      if (savedPost && savedPost !== url) {
        new Notice(`The note's url property was kept. It points to another post: ${savedPost}`);
      }
    } catch (err) {
      console.warn(err);
      const message = createFragment(el => {
        el.appendText(
          `The post was published as "${client.username}", but the note's properties could not be updated, so the note may still name another account. Check it before you publish the note again. `,
        );
        if (url) el.createEl('a', { text: 'Open post', href: url, attr: { target: '_blank' } });
      });
      // Stays until clicked, because the user has to correct the note.
      new Notice(message, 0);
    }
  }

  async updateFileContent(post: SteemitPost, file: TFile, record: string, url: string | null) {
    let savedUrl: unknown;
    await this.app.fileManager.processFrontMatter(file, (frontMatter: FrontMatterCache) => {
      applyPostFrontMatter(frontMatter, post);
      const previousUrl = recordUrl(frontMatter['steemit-record']);
      frontMatter['steemit-record'] = record;
      if (url) savedUrl = saveUrl(frontMatter, url, previousUrl);
    });
    return savedUrl;
  }
}
