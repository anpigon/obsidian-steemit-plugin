import { FrontMatterCache, MarkdownView, Notice, Plugin, stringifyYaml, TFile } from 'obsidian';

import { Account, lacksAccounts, listedAccounts, withAccounts } from './helpers/accounts';
import { describeCheck, KeyStore } from './helpers/key-store';
import { Publisher } from './helpers/publisher';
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
import { SubmitConfirmModal } from './ui/submit_confirm_modal';

/** Local storage: the accounts of this vault, in case an older version saves data.json without them. */
const KNOWN_ACCOUNTS = 'steemit-accounts';

type Settings = SteemitPluginSettings & { accounts: Account[] };

export default class SteemitPlugin extends Plugin {
  settings?: SteemitPluginSettings;
  readonly appName = `${this.manifest.id}/${this.manifest.version}`;
  client?: SteemitClient;
  private checkingKey = false;
  private readonly publishing = new Set<TFile>();
  private queue: Promise<unknown> = Promise.resolve();
  /** Changes that are already in memory but not yet in data.json. */
  private readonly unsaved = new Set<Partial<SteemitPluginSettings>>();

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

    this.client = new SteemitClient(this.settings?.username, '', this.appName);

    this.app.workspace.onLayoutReady(() => void this.syncKey());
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
      postUrl(this.settings?.username.trim() ?? '', permlink?.toString() ?? '')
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
      const metadata = JSON.parse(res.json_metadata || '{}') as { tags?: string[] };
      const newFrontmatter = stringifyYaml({
        ...frontmatter,
        category: res.category,
        title: res.title,
        permlink: res.permlink,
        tags: metadata.tags,
        // The note now has the text on Steemit, so an older record would give a false warning.
        ...(res.author === this.settings?.username.trim() && { 'steemit-record': postRecord(res) }),
      });
      const content = `---\n${newFrontmatter}---\n${res.body}`;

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

  /** The key to publish with, or null after telling the user why there is none. */
  private async getCheckedKey(username: string) {
    if (this.checkingKey) {
      new Notice('Steemit: still checking your key. The publish window opens after that.');
      return null;
    }
    this.checkingKey = true;
    try {
      const key = await this.keys.findKey(username);
      const result = await this.keys.checkKey(username, key, true);
      if (result === 'posting') return key;
      const offline = result === 'offline';
      const message = describeCheck(result, username);
      new Notice(`Steemit: ${message}${offline ? ' You can still publish.' : ''}`, 10000);
      return offline ? key : null;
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
      const username = this.settings?.username.trim() ?? '';
      const postingKey = await this.getCheckedKey(username);
      if (!postingKey) return;

      const publisher = new Publisher(this);
      const post = await publisher.generate(file);
      if (!post.body) {
        throw new Error('Content is empty.');
      }

      if (
        this.settings?.username.trim() !== username ||
        this.keys.getKey(username) !== postingKey
      ) {
        throw new Error('The account settings changed. Run the command again.');
      }

      const client = new SteemitClient(username, postingKey);
      this.client = client;

      new SubmitConfirmModal(
        this,
        client,
        post,
        (post, postOptions, existing) => {
          void this.publishAndUpdate(client, post, postOptions, file, existing);
        },
        publisher.warnings,
        publisher.getFrontMatter(file)?.['steemit-record'] as unknown,
      ).open();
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

  private async sendAndSave(
    client: SteemitClient,
    post: SteemitPost,
    postOptions: SteemitPostOptions,
    file: TFile,
    existing?: SteemitContent,
  ) {
    const url = postUrl(client.username, post.permlink);
    try {
      await client.publishPost(post, postOptions, existing);
      const message = createFragment(el => {
        el.appendText(`Post ${existing ? 'updated' : 'published'} successfully! `);
        if (url) el.createEl('a', { text: 'Open post', href: url, attr: { target: '_blank' } });
      });
      new Notice(message, 10 * 1000);
    } catch (err) {
      console.warn(err);
      new Notice(String(err));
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
      new Notice("The post was published, but the note's properties could not be updated.");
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
