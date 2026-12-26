import { App, Modal, Setting } from 'obsidian';

export class RemoveAccountModal extends Modal {
  constructor(
    app: App,
    private readonly name: string,
    private readonly lines: string[],
    private readonly onConfirm: () => void,
  ) {
    super(app);
  }

  onOpen() {
    this.titleEl.setText(`Remove "${this.name}"?`);
    for (const text of this.lines) this.contentEl.createEl('p', { text });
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

  onClose() {
    this.contentEl.empty();
  }
}
