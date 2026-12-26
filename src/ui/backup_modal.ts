import {
  AbstractInputSuggest,
  App,
  ButtonComponent,
  Modal,
  Notice,
  Setting,
  TFolder,
} from 'obsidian';

import { isValidName, normalizeName } from '../helpers/accounts';
import { Backup, BackupCounts, BackupOptions, BackupResult } from '../helpers/backup';

class FolderSuggest extends AbstractInputSuggest<TFolder> {
  constructor(
    app: App,
    private readonly inputEl: HTMLInputElement,
    private readonly onPick: (path: string) => void,
  ) {
    super(app, inputEl);
  }

  getSuggestions(query: string) {
    const text = query.toLowerCase();
    return this.app.vault
      .getAllFolders()
      .filter(folder => folder.path.toLowerCase().includes(text));
  }

  renderSuggestion(folder: TFolder, el: HTMLElement) {
    el.setText(folder.path);
  }

  selectSuggestion(folder: TFolder) {
    this.setValue(folder.path);
    this.onPick(folder.path);
    this.inputEl.focus();
    this.close();
  }
}

const countsText = ({ saved, skipped, failures }: BackupCounts) =>
  `${saved} saved, ${skipped} skipped, ${failures.length} failed.`;

function summary(account: string, result: BackupResult) {
  const { status, saved, skipped, failures, error } = result;
  switch (status) {
    case 'complete':
      if (!saved && !skipped && !failures.length) {
        return `No posts were found for @${account}. Check the name of the account.`;
      }
      return failures.length
        ? 'The end of the list was reached, but not every post could be saved.'
        : 'Backup complete.';
    case 'stopped':
      return 'Backup stopped. It is not complete. Run it again to continue.';
    case 'list-failed':
      return `The backup is not complete, because the list of posts could not be read. ${error ?? ''} Run it again to continue.`;
    case 'too-many-failures':
      return 'The backup is not complete. It stopped because several posts in a row could not be saved.';
  }
}

export class BackupModal extends Modal {
  private account: string;
  private folder = 'Steemit backup';
  private closed = false;
  private running = false;
  private startButton?: ButtonComponent;
  private stopButton?: ButtonComponent;
  private statusEl?: HTMLElement;
  private failuresEl?: HTMLElement;

  constructor(
    app: App,
    private readonly backup: Backup,
    private readonly settings: BackupOptions['settings'],
  ) {
    super(app);
    this.account = settings?.username ?? '';
  }

  onOpen() {
    this.titleEl.setText('Back up all posts of an account');
    this.contentEl.classList.add('steem-plugin');
    new Setting(this.contentEl)
      .setName('Account')
      .setClass('full-width')
      .addText(text => {
        text
          .setPlaceholder('username')
          .setValue(this.account)
          .onChange(value => (this.account = value));
        this.submitOnEnter(text.inputEl);
        window.setTimeout(() => text.inputEl.focus());
      });
    new Setting(this.contentEl)
      .setName('Folder')
      .setClass('full-width')
      .addText(text => {
        text.setValue(this.folder).onChange(value => (this.folder = value));
        new FolderSuggest(this.app, text.inputEl, path => (this.folder = path));
        this.submitOnEnter(text.inputEl);
      });
    this.contentEl.createEl('p', {
      text: 'Saves the posts of the account, without reposts and comments. Posts that already have a note in the folder are skipped. If you stop or close this window, what is saved stays, and the next run continues from there.',
    });
    this.statusEl = this.contentEl.createDiv({
      cls: 'steem-plugin__status',
      attr: { 'aria-live': 'polite' },
    });
    this.failuresEl = this.contentEl.createDiv();
    new Setting(this.contentEl)
      .addButton(button => {
        this.stopButton = button.setButtonText('Stop').onClick(() => this.stop());
        button.buttonEl.hidden = true;
      })
      .addButton(button => {
        this.startButton = button
          .setButtonText('Back up')
          .setCta()
          .onClick(() => void this.submit());
      });
  }

  onClose() {
    this.closed = true;
    if (this.running) this.backup.stop();
    this.contentEl.empty();
  }

  private submitOnEnter(input: HTMLInputElement) {
    input.addEventListener('keydown', event => {
      // Enter can also pick a folder, or finish a character that is being composed, as in Korean.
      if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      void this.submit();
    });
  }

  private stop() {
    this.backup.stop();
    this.stopButton?.setDisabled(true);
    this.showStatus('Stopping...');
  }

  private setRunning(running: boolean) {
    this.running = running;
    this.startButton?.setDisabled(running);
    this.stopButton?.setDisabled(!running);
    if (this.stopButton) this.stopButton.buttonEl.hidden = !running;
    // The focused button is gone or disabled now.
    (running ? this.stopButton : this.startButton)?.buttonEl.focus();
  }

  private async submit() {
    if (this.running) return;
    const account = normalizeName(this.account);
    if (!isValidName(account)) {
      this.showStatus('Enter the name of a Steem account.', true);
      return;
    }
    if (this.backup.isRunning) {
      this.showStatus('A backup is already running. Try again when it has ended.', true);
      return;
    }

    this.failuresEl?.empty();
    this.showStatus('Getting the list of posts...');
    this.setRunning(true);
    try {
      const result = await this.backup.run({
        app: this.app,
        account,
        folderPath: this.folder,
        settings: this.settings,
        onProgress: counts => {
          if (!this.closed) this.showStatus(`Backing up... ${countsText(counts)}`);
        },
      });
      const found = result.saved + result.skipped + result.failures.length;
      const text = summary(account, result);
      const message =
        found || result.status !== 'complete' ? `${text} ${countsText(result)}` : text;
      if (this.closed) {
        const failed = result.failures.length ? ' Run it again to see what failed.' : '';
        new Notice(message + failed, result.failures.length ? 0 : 10000);
      } else {
        this.showStatus(message, result.status !== 'complete' || !found);
        this.showFailures(result);
      }
    } catch (error) {
      console.warn(error);
      const message = `Could not back up the posts. ${error instanceof Error ? error.message : String(error)}`;
      if (this.closed) new Notice(message, 0);
      else this.showStatus(message, true);
    } finally {
      if (!this.closed) this.setRunning(false);
    }
  }

  private showFailures({ failures }: BackupResult) {
    if (!failures.length || !this.failuresEl) return;
    const box = this.failuresEl.createDiv({
      cls: 'steem-plugin__warning',
      attr: { tabindex: '0' },
    });
    box.createEl('p', { text: 'Not saved:' });
    const list = box.createEl('ul');
    for (const { post, reason } of failures) list.createEl('li', { text: `${post}: ${reason}` });
  }

  private showStatus(text: string, isError = false) {
    const el = this.statusEl;
    if (!el) return;
    el.empty();
    el.toggleClass('steem-plugin__warning', isError);
    el.createEl('p', { text });
  }
}
