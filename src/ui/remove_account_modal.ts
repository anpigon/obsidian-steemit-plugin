import { App, Modal, Setting } from 'obsidian';

export class RemoveAccountModal extends Modal {
  private textEl?: HTMLElement;

  constructor(
    app: App,
    private readonly name: string,
    private readonly lines: () => string[],
    private readonly onConfirm: () => void,
  ) {
    super(app);
  }

  onOpen() {
    this.titleEl.setText(`Remove "${this.name}"?`);
    this.textEl = this.contentEl.createDiv();
    this.showText();
    new Setting(this.contentEl)
      .addButton(button => {
        button.setButtonText('Remove').onClick(() => {
          this.close();
          this.onConfirm();
        });
        button.buttonEl.classList.add('mod-warning');
      })
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()));
  }

  /** Called again when a key was saved or found while the dialog is open. */
  showText() {
    const { textEl } = this;
    textEl?.empty();
    for (const text of this.lines()) textEl?.createEl('p', { text });
  }

  onClose() {
    this.contentEl.empty();
    this.textEl = undefined;
  }
}
