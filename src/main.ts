/* eslint-disable no-console */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { MarkdownView, Notice, Plugin, stringifyYaml, TFile } from 'obsidian';

import { Publisher } from './helpers/publisher';
import { SteemitClient } from './helpers/steemit-client';
import { applyPostFrontMatter } from './helpers/utils';
import { DEFAULT_SETTINGS, SteemitSettingTab } from './settings';
import { SteemitPluginSettings, SteemitPost, SteemitPostOptions } from './types';
import { SubmitConfirmModal } from './ui/submit_confirm_modal';
export default class SteemitPlugin extends Plugin {
  private _settings?: SteemitPluginSettings;
  readonly appName = `${this.manifest.id}/${this.manifest.version}`;
  client?: SteemitClient;

  get settings() {
    return this._settings;
  }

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

    // This adds a settings tab so the user can configure various aspects of the plugin
    this.addSettingTab(new SteemitSettingTab(this.app, this));

    this.client = new SteemitClient(this.settings?.username, this.settings?.password, this.appName);
  }

  async loadSettings() {
    this._settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this._settings);
  }

  async scrapSteemit(view: MarkdownView, file: TFile) {
    try {
      const frontmatter = new Publisher(this).getFrontMatter(file);
      const url = frontmatter?.url;
      if (!url) {
        throw new Error('Front Matter not found. expect a url.');
      }

      const isEditing = () => view.file === file && view.getMode() === 'source';
      const original = isEditing() ? view.editor.getValue() : await this.app.vault.read(file);
      const assertUnchanged = (current: string) => {
        if (current !== original) {
          throw new Error('The note was changed during the import. Please try again.');
        }
      };

      const [, , username, permlink] = new URL(url).pathname.split('/');
      const res = await new SteemitClient().getPost(username.slice(1), permlink);
      const metadata = JSON.parse(res.json_metadata || '{}');
      const newFrontmatter = stringifyYaml({
        ...frontmatter,
        category: res.category,
        title: res.title,
        permlink: res.permlink,
        tags: metadata.tags,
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
    } catch (ex: any) {
      console.warn(ex);
      new Notice(ex.toString());
    }
  }

  async publishSteemit(file: TFile) {
    try {
      // check username and password
      if (!this.settings || !this.settings.username || !this.settings.password) {
        throw Error('Your steemit username or password is invalid.');
      }

      const post = await new Publisher(this).generate(file);
      if (!post.body) {
        throw new Error('Content is empty.');
      }

      this.client = new SteemitClient(this.settings.username, this.settings.password);

      new SubmitConfirmModal(this, post, (post, postOptions) => {
        void this.publishAndUpdate(post, postOptions, file);
      }).open();
    } catch (e: any) {
      new Notice(e.toString());
    }
  }

  async publishAndUpdate(post: SteemitPost, postOptions: SteemitPostOptions, file: TFile) {
    if (this.client) {
      try {
        const response = await this.client.publishPost(post, postOptions);
        new Notice(`Post published successfully! ${response.id}`);
      } catch (err: any) {
        console.warn(err);
        new Notice(err.toString());
        return;
      }

      try {
        await this.updateFileContent(post, file);
      } catch (err: any) {
        console.warn(err);
        new Notice("The post was published, but the note's properties could not be updated.");
      }
    }
  }

  async updateFileContent(post: SteemitPost, file: TFile) {
    await this.app.fileManager.processFrontMatter(file, frontMatter => {
      applyPostFrontMatter(frontMatter, post);
    });
  }
}
