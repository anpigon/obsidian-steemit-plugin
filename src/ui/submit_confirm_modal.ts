import {
  ButtonComponent,
  DropdownComponent,
  Modal,
  Notice,
  Setting,
  TextComponent,
} from 'obsidian';

import SteemitPlugin from '../main';
import { RewardType, SteemitPost, SteemitPostOptions } from '../types';
import CustomLoadingComponent from './loading_component';
import { RewardTypeOptions } from '../helpers/constants';
import { isRecordOf, postRecord, SteemitClient, SteemitContent } from '../helpers/steemit-client';
import { postUrl } from '../helpers/utils';

// A plain tag posts to the user's own blog, a community does not.
const categoryLabel = (category: string) =>
  /^hive-\d+$/.test(category) ? category : `My blog (${category})`;

const LOOKUP_DELAY = 400;
const LOOKUP_TIMEOUT = 15 * 1000;

/** What is known about the permlink in the window. */
type Target =
  | { kind: 'checking' }
  | { kind: 'unknown' }
  | { kind: 'comment' }
  | { kind: 'new' }
  // Published from this note before. The API can lag behind the chain, so it may still exist.
  | { kind: 'missing' }
  | { kind: 'update'; existing: SteemitContent; edited: boolean };

const sameTarget = (a: Target, b: Target) => {
  if (a.kind === 'update' && b.kind === 'update') {
    return (
      a.edited === b.edited &&
      a.existing.json_metadata === b.existing.json_metadata &&
      postRecord(a.existing) === postRecord(b.existing)
    );
  }
  return a.kind === b.kind;
};

export class SubmitConfirmModal extends Modal {
  private target: Target = { kind: 'checking' };
  // Raised by each lookup, each edit of the permlink and on close. An answer for an older number is dropped.
  private lookupId = 0;
  private lookupTimer?: number;
  private statusEl?: HTMLElement;
  private textInputs: TextComponent[] = [];
  private categoryDropdown?: DropdownComponent;
  private categoryLocked = false;
  private rewardSetting?: Setting;
  private rewardDropdown?: DropdownComponent;
  private submitButton?: ButtonComponent;

  private postOptions: SteemitPostOptions = {
    rewardType: RewardType.DEFAULT,
  };

  constructor(
    readonly plugin: SteemitPlugin,
    readonly client: SteemitClient,
    readonly postData: SteemitPost,
    readonly callback: (
      variables: SteemitPost,
      postOptions: SteemitPostOptions,
      existing?: SteemitContent,
    ) => void,
    readonly warnings: string[] = [],
    /** The note's property, which the user can change to anything. */
    readonly record?: unknown,
  ) {
    super(plugin.app);
    this.initializePostOptions();
  }

  // postOptions 초기화
  private initializePostOptions() {
    this.postData.category = this.postData.category || this.plugin.settings?.category || '';
    this.postData.tags = this.postData.tags || this.plugin.settings?.tags || '';
    this.postOptions.rewardType = this.plugin.settings?.rewardType || RewardType.DEFAULT;
  }

  // 커뮤니티 카테고리를 가져온다.
  async getCommunityCategories(category?: string) {
    // The post goes to the current category, so it is always offered.
    const current = category ? { [category]: categoryLabel(category) } : {};

    try {
      const myCommunities = await this.client.getMyCommunities();
      const categoryOptions = myCommunities?.reduce<Record<string, string>>(
        (acc, community) => ({ ...acc, [community.name]: community.title }),
        {},
      );

      return {
        '': 'My blog',
        ...current,
        ...categoryOptions,
      };
    } catch (error) {
      console.error(error);
      new Notice('Error fetching community categories. Please check your settings.');
      return { '': 'My blog', ...current };
    }
  }

  validateRequiredFields() {
    const requiredFields: Array<keyof SteemitPost> = ['permlink', 'title', 'tags'];
    const missingFields = requiredFields.filter(field => !this.postData[field]);

    if (missingFields.length > 0) {
      new Notice(`The following fields are required: ${missingFields.join(', ')}`);
      return false;
    }

    return true;
  }

  /** Never fails: whatever goes wrong, the user is told that the check did not work. */
  private async lookUp(post: SteemitPost): Promise<Target> {
    let timer: number | undefined;
    try {
      const existing = await Promise.race([
        this.client.findPost(post.permlink),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('Lookup timed out.')), LOOKUP_TIMEOUT);
        }),
      ]);

      const record = typeof this.record === 'string' ? this.record : undefined;
      const recorded = isRecordOf(record, this.client.username, post.permlink);
      if (!existing) return { kind: recorded ? 'missing' : 'new' };
      if (existing.parent_author) return { kind: 'comment' };

      // Nothing is lost when Steemit already has what is about to be sent.
      const current = postRecord(existing);
      const next = postRecord(this.client.createCommentOperation(post, existing));
      const edited = recorded && current !== record && current !== next;
      return { kind: 'update', existing, edited };
    } catch (error) {
      console.warn(error);
      return { kind: 'unknown' };
    } finally {
      window.clearTimeout(timer);
    }
  }

  /** Shows what the permlink stands for now. */
  async refreshTarget() {
    const id = ++this.lookupId;
    this.showTarget({ kind: 'checking' });
    const target: Target = this.postData.permlink
      ? await this.lookUp({ ...this.postData })
      : { kind: 'new' };
    if (id === this.lookupId) this.showTarget(target);
  }

  private changePermlink(permlink: string) {
    this.postData.permlink = permlink;
    this.lookupId++;
    this.showTarget({ kind: 'checking' });
    window.clearTimeout(this.lookupTimer);
    this.lookupTimer = window.setTimeout(() => void this.refreshTarget(), LOOKUP_DELAY);
  }

  async handleSubmit() {
    const shown = this.target;
    // While checking, which also covers a second click.
    if (shown.kind === 'checking' || shown.kind === 'comment') return;
    if (!this.validateRequiredFields()) return;

    // Looked up again, because the post may have changed while the window was open.
    const id = ++this.lookupId;
    const post = { ...this.postData };
    const postOptions = { ...this.postOptions };
    this.showTarget({ kind: 'checking' }, true);
    const target = await this.lookUp(post);
    if (id !== this.lookupId) return;

    if (!sameTarget(shown, target)) {
      this.showTarget(target);
      new Notice('Nothing was sent, because the check gave a new result. Please read it again.');
      return;
    }

    try {
      if (target.kind === 'update') {
        post.category = target.existing.parent_permlink || target.existing.category;
        this.callback(post, postOptions, target.existing);
      } else {
        // The rewards are sent even if the post may exist. A new post would be paid out against the
        // user's choice without them, and the chain refuses the whole edit if it does not allow them.
        this.callback(post, postOptions);
      }
      this.close();
    } catch (error) {
      console.error(error);
      this.showTarget(target);
      new Notice('Error publishing post. Please check your settings.');
    }
  }

  /** `locked` is for the check before sending: what is sent has to be what the window shows. */
  private showTarget(target: Target, locked = false) {
    this.target = target;
    this.showStatus(target);

    const updating = target.kind === 'update';
    const busy = target.kind === 'checking';
    this.titleEl.setText(updating ? 'Update post on Steemit' : 'Publish to Steemit');

    const careful =
      this.warnings.length > 0 ||
      target.kind === 'unknown' ||
      target.kind === 'missing' ||
      (updating && target.edited);
    const action = updating ? 'Update' : 'Publish';
    this.submitButton
      ?.setButtonText(busy ? 'Checking...' : careful ? `${action} anyway` : action)
      .setDisabled(busy || target.kind === 'comment');

    for (const input of this.textInputs) input.setDisabled(locked);
    if (locked) {
      this.rewardDropdown?.setDisabled(true);
      this.categoryDropdown?.setDisabled(true);
    }

    if (busy) return;
    this.rewardSetting
      ?.setDesc(updating ? 'An update keeps the rewards the post already has.' : '')
      .setDisabled(updating);
    // Left blank for an update: the user's own choice would look like that of the post.
    this.rewardDropdown?.setValue(updating ? '' : this.postOptions.rewardType);

    const category = updating
      ? target.existing.parent_permlink || target.existing.category
      : this.postData.category;
    const dropdown = this.categoryDropdown;
    if (!dropdown) return;
    if (!Array.from(dropdown.selectEl.options).some(option => option.value === category)) {
      dropdown.addOption(category, categoryLabel(category));
    }
    dropdown.setValue(category).setDisabled(updating || this.categoryLocked);
  }

  private showStatus(target: Target) {
    const el = this.statusEl;
    if (!el) return;
    el.empty();
    el.toggleClass('steem-plugin__warning', target.kind !== 'checking' && target.kind !== 'new');

    switch (target.kind) {
      case 'checking':
        el.createEl('p', { text: 'Checking whether this post already exists...' });
        break;
      case 'unknown':
        el.createEl('p', {
          text: 'Could not check whether you already have a post with this permlink. If you do, publishing replaces its text and metadata.',
        });
        break;
      case 'comment':
        el.createEl('p', {
          text: 'You already have a comment with this permlink. Choose another one.',
        });
        break;
      case 'new':
        el.createEl('p', { text: 'This will be a new post.' });
        break;
      case 'missing':
        el.createEl('p', {
          text: 'This note was published with this permlink before, but the post was not found. It may have been removed, or published only moments ago. If it still exists, publishing may replace it.',
        });
        break;
      case 'update': {
        const { author, permlink, title } = target.existing;
        const p = el.createEl('p', { text: 'You already have a post with this permlink: ' });
        const url = postUrl(author, permlink);
        if (url)
          p.createEl('a', { text: title || permlink, href: url, attr: { target: '_blank' } });
        else p.appendText(title || permlink);
        p.appendText('. Its title, text and tags will be replaced.');
        if (target.edited) {
          el.createEl('p', {
            text: 'It differs from what was last published from this note, for example because it was edited on Steemit. Those changes will be lost.',
          });
        }
      }
    }
  }

  private createWarning(contentEl: HTMLElement) {
    const warning = contentEl.createDiv({ cls: 'steem-plugin__warning' });
    warning.createEl('p', { text: 'This post may include private text:' });
    const list = warning.createEl('ul');
    for (const text of this.warnings) list.createEl('li', { text });
  }

  createUI(contentEl: HTMLElement, communityCategories: Record<string, string>) {
    if (this.warnings.length) this.createWarning(contentEl);

    // get my community categories
    new Setting(contentEl)
      .setName('Community')
      .setClass('no-border')
      .addDropdown(cb => {
        this.categoryDropdown = cb;
        cb.addOptions(communityCategories);
        cb.setValue(this.postData.category);
        cb.onChange(value => (this.postData.category = value));

        // 카테고리가 있으면 disabled
        this.categoryLocked = !!(this.postData.category && this.postData.permlink);
        cb.setDisabled(this.categoryLocked);
      });

    new Setting(contentEl)
      .setName('Permlink')
      .setClass('full-width')
      .addText(cb => {
        this.textInputs.push(cb);
        cb.setValue(this.postData.permlink);
        cb.onChange(value => this.changePermlink(value));
      });

    new Setting(contentEl)
      .setName('Title')
      .setClass('no-border')
      .setClass('full-width')
      .addText(cb => {
        this.textInputs.push(cb);
        cb.setValue(this.postData.title);
        cb.onChange(value => (this.postData.title = value));
      });

    new Setting(contentEl)
      .setName('Tags')
      .setClass('no-border')
      .setClass('full-width')
      .addText(cb => {
        this.textInputs.push(cb);
        cb.setValue(this.postData.tags)
          .setPlaceholder('tag1, tag2, tag3')
          .onChange(value => (this.postData.tags = value));
      });

    this.rewardSetting = new Setting(contentEl).setName('Rewards').addDropdown(cb => {
      this.rewardDropdown = cb;
      for (const { value, label } of RewardTypeOptions) {
        cb.addOption(value, label);
      }
      cb.setValue(this.postOptions.rewardType);
      cb.onChange(value => (this.postOptions.rewardType = value as RewardType));
    });

    this.statusEl = contentEl.createDiv({
      cls: 'steem-plugin__status',
      attr: { 'aria-live': 'polite' },
    });

    // buttons
    new Setting(contentEl)
      .addButton(btn => {
        btn.setButtonText('Cancel');
        btn.onClick(() => this.close());
      })
      .addButton(btn => {
        this.submitButton = btn;
        btn.setCta();
        btn.onClick(() => this.handleSubmit());
      });
  }

  async onOpen() {
    // Modal.setTitle()은 Obsidian 1.5.1부터 지원하므로 titleEl을 사용한다.
    this.titleEl.setText('Publish to Steemit');
    const { contentEl } = this;
    contentEl.classList?.add('steem-plugin');

    const loading = CustomLoadingComponent(contentEl);
    try {
      const communityCategories = await this.getCommunityCategories(this.postData.category);
      this.createUI(contentEl, communityCategories);
      void this.refreshTarget();
    } catch (error) {
      console.error('UI creation errors:', error);
      new Notice('An error occurred while generating the UI. Please check the console.');
    } finally {
      loading.remove();
    }
  }

  onClose() {
    this.lookupId++;
    window.clearTimeout(this.lookupTimer);
    const { contentEl } = this;
    contentEl.empty();
  }
}
