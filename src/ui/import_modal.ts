import { App, ButtonComponent, Modal, Notice, Setting } from 'obsidian';

import { SteemitClient, SteemitContent } from '../helpers/steemit-client';
import { parseSteemitUrl } from '../helpers/utils';

export class ImportModal extends Modal {
  private address = '';
  private busy = false;
  private closed = false;
  private button?: ButtonComponent;
  private statusEl?: HTMLElement;

  constructor(
    app: App,
    private readonly onImport: (post: SteemitContent, isClosed: () => boolean) => Promise<void>,
  ) {
    super(app);
  }

  onOpen() {
    this.titleEl.setText('Import post into a new note');
    this.contentEl.classList.add('steem-plugin');
    new Setting(this.contentEl)
      .setName('Address')
      .setClass('full-width')
      .addText(text => {
        text
          .setPlaceholder('https://steemit.com/@author/permlink')
          .onChange(value => (this.address = value));
        text.inputEl.addEventListener('keydown', event => {
          // Enter can also just finish a character that is being composed, as in Korean.
          if (event.key !== 'Enter' || event.isComposing) return;
          event.preventDefault();
          void this.submit();
        });
        window.setTimeout(() => text.inputEl.focus());
      });
    this.statusEl = this.contentEl.createDiv({ cls: 'steem-plugin__status' });
    new Setting(this.contentEl).addButton(button => {
      this.button = button
        .setButtonText('Import')
        .setCta()
        .onClick(() => void this.submit());
    });
  }

  onClose() {
    this.closed = true;
    this.contentEl.empty();
  }

  private async submit() {
    if (this.busy) return;
    const target = parseSteemitUrl(this.address);
    if (!target) {
      this.showStatus(
        'This is not the address of a post. It looks like https://steemit.com/@author/permlink.',
        true,
      );
      return;
    }

    this.busy = true;
    this.button?.setDisabled(true);
    this.showStatus('Getting the post...');
    let creating = false;
    try {
      const post = await new SteemitClient().getPost(target.author, target.permlink);
      if (this.closed) return;
      // The API answers with empty fields, not an error, when there is no such post.
      if (!post?.author || !post.permlink) {
        this.showStatus('Post not found. Check the address.', true);
        return;
      }
      creating = true;
      await this.onImport(post, () => this.closed);
      this.close();
    } catch (error) {
      console.warn(error);
      const message = `Could not import the post. ${String(error)}`;
      if (!this.closed) this.showStatus(message, true);
      else if (creating) new Notice(message);
    } finally {
      this.busy = false;
      this.button?.setDisabled(false);
    }
  }

  private showStatus(text: string, isError = false) {
    const el = this.statusEl;
    if (!el) return;
    el.empty();
    el.toggleClass('steem-plugin__warning', isError);
    el.createEl('p', { text });
  }
}
