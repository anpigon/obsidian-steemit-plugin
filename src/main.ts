import { FrontMatterCache, MarkdownView, Notice, Plugin, stringifyYaml, TFile } from 'obsidian';

import { Publisher } from './helpers/publisher';
import { SteemitClient } from './helpers/steemit-client';
import { applyPostFrontMatter, parseSteemitUrl } from './helpers/utils';
import { DEFAULT_SETTINGS, SteemitSettingTab } from './settings';
import { SteemitPluginSettings, SteemitPost, SteemitPostOptions } from './types';
import { SubmitConfirmModal } from './ui/submit_confirm_modal';
export default class SteemitPlugin extends Plugin {
  settings?: SteemitPluginSettings;
  readonly appName = `${this.manifest.id}/${this.manifest.version}`;
  client?: SteemitClient;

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
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...((await this.loadData()) as Partial<SteemitPluginSettings> | null),
    };
  }

  async saveSettings() {
    await this.saveData(this.settings);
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
    } catch (e) {
      new Notice(String(e));
    }
  }

  async publishAndUpdate(post: SteemitPost, postOptions: SteemitPostOptions, file: TFile) {
    if (this.client) {
      try {
        const response = await this.client.publishPost(post, postOptions);
        new Notice(`Post published successfully! ${response.id}`);
      } catch (err) {
        console.warn(err);
        new Notice(String(err));
        return;
      }

      try {
        await this.updateFileContent(post, file);
      } catch (err) {
        console.warn(err);
        new Notice("The post was published, but the note's properties could not be updated.");
      }
    }
  }

  async updateFileContent(post: SteemitPost, file: TFile) {
    await this.app.fileManager.processFrontMatter(file, (frontMatter: FrontMatterCache) => {
      applyPostFrontMatter(frontMatter, post);
    });
  }
}
