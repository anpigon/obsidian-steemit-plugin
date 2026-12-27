import { App, Component, Modal, Setting } from 'obsidian';

import { SkippedImage } from '../helpers/images';
import { renderPost } from '../helpers/render-post';

export interface Preview {
  title: string;
  tags: string[];
  /** The community or main tag, as the user knows it. */
  category: string;
  /** Whether it is still being checked if there is a post, which would decide the category. */
  isChecking: boolean;
  /** How the author rewards are shared, as the publish window says it. Empty when there is nothing to say. */
  rewards: string[];
  /** The text to be sent, with a placeholder for each address that is not known yet. */
  source: string;
  /** How many placeholders the text has. */
  unknown: number;
  /** The same text with the images of the vault in place of the placeholders. */
  toRender: string;
  warnings: string[];
  skipped: SkippedImage[];
}

export function showWarnings(parent: HTMLElement, texts: string[]) {
  if (!texts.length) return;
  const warning = parent.createDiv({ cls: 'steem-plugin__warning' });
  warning.createEl('p', { text: 'This post may include private text:' });
  const list = warning.createEl('ul');
  for (const text of texts) list.createEl('li', { text });
}

export function showSkipped(parent: HTMLElement, skipped: SkippedImage[]) {
  if (!skipped.length) return;
  const el = parent.createDiv({ cls: 'steem-plugin__images' });
  el.createEl('p', { text: 'These images are not uploaded, so the post will not show them:' });
  const list = el.createEl('ul');
  for (const { path, reason } of skipped) list.createEl('li', { text: `${path} (${reason})` });
}

/** Shows what would be sent. It sends and uploads nothing. */
export class PreviewModal extends Modal {
  private readonly component = new Component();
  private isOpen = false;

  constructor(
    app: App,
    private readonly preview: Preview,
    private readonly sourcePath: string,
    private readonly onClosed: () => void,
  ) {
    super(app);
  }

  onOpen() {
    const { contentEl, preview } = this;
    this.isOpen = true;
    this.component.load();
    this.modalEl.classList.add('steem-plugin__preview');
    this.titleEl.setText('Preview');

    const facts = contentEl.createDiv({ cls: 'steem-plugin__facts' });
    const addFact = (name: string, text: string) => {
      const p = facts.createEl('p');
      p.createEl('strong', { text: `${name}: ` });
      p.appendText(text || 'None');
    };
    addFact('Title', preview.title);
    addFact('Tags', preview.tags.join(', '));
    addFact('Posted to', preview.category);
    if (preview.isChecking) {
      facts.createEl('p', {
        text: 'It is still being checked whether this post exists. An update stays where the post is.',
      });
    }
    for (const text of preview.rewards) facts.createEl('p', { text });
    showWarnings(contentEl, preview.warnings);
    showSkipped(contentEl, preview.skipped);
    this.createViews(contentEl);
    new Setting(contentEl).addButton(btn => btn.setButtonText('Close').onClick(() => this.close()));
  }

  private createViews(parent: HTMLElement) {
    const { source, unknown } = this.preview;
    const buttons = parent.createDiv({ cls: 'steem-plugin__views' });
    const note = parent.createEl('p', { attr: { 'aria-live': 'polite' } });
    // Can be scrolled with the keyboard.
    const attr = { tabindex: '0', role: 'region' };
    const sourceEl = parent.createEl('pre', {
      text: source,
      cls: 'steem-plugin__post',
      attr: { ...attr, 'aria-label': 'Source' },
    });
    const renderedEl = parent.createDiv({
      cls: 'steem-plugin__post markdown-rendered',
      attr: { ...attr, 'aria-label': 'Rendered' },
    });

    const addresses = unknown === 1 ? '1 address is' : `${unknown} addresses are`;
    const sourceNote = unknown
      ? `This is the text that is sent. ${addresses} not known yet: each ⟨address of …⟩ is filled in when you publish.`
      : 'This is exactly the text that is sent.';
    const renderedNote =
      'Rendered by Obsidian. Steemit can show the post differently. Code is not run, and embeds are shown as text.';

    let isRendered = false;
    const show = (rendered: boolean) => {
      sourceEl.hidden = rendered;
      renderedEl.hidden = !rendered;
      sourceButton.setAttribute('aria-pressed', String(!rendered));
      renderedButton.setAttribute('aria-pressed', String(rendered));
      note.setText(rendered ? renderedNote : sourceNote);
      // Not before the user asks for it, because this loads images from the web.
      if (!rendered || isRendered) return;
      isRendered = true;
      void this.renderInto(renderedEl);
    };
    const addButton = (text: string, rendered: boolean) => {
      const button = buttons.createEl('button', { text });
      button.addEventListener('click', () => show(rendered));
      return button;
    };
    const sourceButton = addButton('Source', false);
    const renderedButton = addButton('Rendered', true);
    show(false);
  }

  private async renderInto(el: HTMLElement) {
    el.setText('Rendering...');
    try {
      // Lets the window show the text above first.
      await new Promise(resolve => window.setTimeout(resolve, 50));
      if (!this.isOpen) return;
      const post = await renderPost(
        this.app,
        this.preview.toRender,
        this.sourcePath,
        this.component,
      );
      if (!this.isOpen) return;
      el.empty();
      el.append(post);
    } catch (error) {
      console.error(error);
      el.setText('The post could not be rendered. Source shows what is sent.');
    }
  }

  onClose() {
    this.isOpen = false;
    this.component.unload();
    this.contentEl.empty();
  }

  close() {
    super.close();
    this.onClosed();
  }
}
