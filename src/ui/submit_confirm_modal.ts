import {
  ButtonComponent,
  DropdownComponent,
  Modal,
  Notice,
  Setting,
  TextComponent,
  ToggleComponent,
} from 'obsidian';

import SteemitPlugin from '../main';
import { RewardType, SteemitJsonMetadata, SteemitPost, SteemitPostOptions } from '../types';
import { accountNames } from '../helpers/accounts';
import {
  Beneficiary,
  BeneficiaryRow,
  describeSplit,
  MAX_BENEFICIARIES,
  readBeneficiaries,
  readRows,
} from '../helpers/beneficiaries';
import { RewardTypeOptions } from '../helpers/constants';
import { bodyWithImages, ListedImage, PostImages } from '../helpers/images';
import type { LinkHints } from '../helpers/link-hints';
import {
  isRecordOf,
  MyCommunity,
  postRecord,
  SteemitClient,
  SteemitContent,
} from '../helpers/steemit-client';
import { postUrl } from '../helpers/utils';
import { PreviewModal, showSkipped, showWarnings } from './preview_modal';

// A plain tag posts to the user's own blog, a community does not.
const categoryLabel = (category: string) =>
  /^hive-\d+$/.test(category) ? category : `My blog (${category})`;

const LOOKUP_DELAY = 400;
const LOOKUP_TIMEOUT = 15 * 1000;
const SPLIT_NOTE = 'of the author rewards (curators are paid first).';
// A query result can hold hundreds of links.
const MAX_HINT_NAMES = 10;
const LINK_HINTS: [keyof LinkHints, string][] = [
  ['notPublished', 'Not published yet, so links to these notes become plain text:'],
  ['notFound', 'Not found, so these links become plain text:'],
  ['headings', 'Links to headings of this note become plain text:'],
  ['embeds', 'The content of these embedded notes is not published:'],
  ['files', 'These files are not published. Links to them and embeds of them stay as written:'],
];

async function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('Lookup timed out.')), LOOKUP_TIMEOUT);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

interface RowView {
  value: BeneficiaryRow;
  setting: Setting;
  account: TextComponent;
  percent: TextComponent;
  remove: ButtonComponent;
}

/** What the window needs to publish from an account. */
export interface Connection {
  /** What the user should know about the key. Empty when it is fine. */
  message: string;
  /** Signs with the checked key. Null when the account cannot publish. */
  client: SteemitClient | null;
  /** Whether the account is still listed and still has the checked key. */
  isCurrent: () => boolean;
}

export interface PublishOptions {
  /** The account that the window starts with. */
  account: string;
  /** The account that the note was published from, when that is known. */
  noteAccount: string | null;
  /** Whether the note still has the record and the account that the window was opened with. */
  isNoteCurrent: () => boolean;
  /** The connection of the first account, when it was made before the window opened. */
  first?: Connection;
  connect: (username: string) => Promise<Connection>;
  onSubmit: (
    client: SteemitClient,
    post: SteemitPost,
    postOptions: SteemitPostOptions,
    existing?: SteemitContent,
  ) => void;
  warnings?: string[];
  /** What the post loses of the links in the note. */
  hints?: LinkHints;
  images?: PostImages;
  /** The text of the note at this moment. Needed when there are images. */
  readNote?: () => Promise<string>;
  /** The path of the note. */
  path?: string;
  /** The note's property, which the user can change to anything. */
  record?: unknown;
}

/** What is known about the permlink in the window, for the account in the window. */
type Target = { account: string } & (
  | { kind: 'checking' }
  | { kind: 'unknown' }
  | { kind: 'comment' }
  | { kind: 'new' }
  // Published from this note before. The API can lag behind the chain, so it may still exist.
  | { kind: 'missing' }
  | { kind: 'update'; existing: SteemitContent; edited: boolean }
);

const sameTarget = (a: Target, b: Target) => {
  if (a.account !== b.account) return false;
  if (a.kind === 'update' && b.kind === 'update') {
    return (
      a.edited === b.edited &&
      a.existing.json_metadata === b.existing.json_metadata &&
      JSON.stringify(a.existing.beneficiaries) === JSON.stringify(b.existing.beneficiaries) &&
      postRecord(a.existing) === postRecord(b.existing)
    );
  }
  return a.kind === b.kind;
};

export class SubmitConfirmModal extends Modal {
  private account: string;
  /** Reads public data of the account. It has no key. */
  private reader: SteemitClient;
  /** Undefined while the key is checked. */
  private connection?: Connection;
  // Raised when an account is chosen and on close. An answer for an older number is dropped.
  private accountId = 0;
  private communities: MyCommunity[] = [];
  /** Of all accounts chosen so far. */
  private readonly communityTitles = new Map<string, string>();

  private target: Target;
  // Raised by each lookup, each edit of the permlink and on close. An answer for an older number is dropped.
  private lookupId = 0;
  private lookupTimer?: number;
  /** During the check before sending: what is sent has to be what the window shows. */
  private locked = false;

  private accountSetting?: Setting;
  private accountDropdown?: DropdownComponent;
  private accountStatusEl?: HTMLElement;
  private statusEl?: HTMLElement;
  private textInputs: TextComponent[] = [];
  private categoryDropdown?: DropdownComponent;
  /** The category that the window started with. It stays offered after another one is chosen. */
  private readonly firstCategory: string;
  /** The category in the note itself, not the default one of the settings. */
  private readonly noteCategory: string;
  private rewardSetting?: Setting;
  private rewardDropdown?: DropdownComponent;
  /** Kept in this window only: not saved in the settings or the note. */
  private readonly rows: RowView[] = [];
  private rowsEl?: HTMLElement;
  private addButton?: ButtonComponent;
  private splitEl?: HTMLElement;
  private imagesToggle?: ToggleComponent;
  private imagesEl?: HTMLElement;
  private submitButton?: ButtonComponent;
  private preview?: PreviewModal;

  /** Whether the user wants the images of the note to be uploaded. */
  private withImages = true;

  private postOptions: SteemitPostOptions = {
    rewardType: RewardType.DEFAULT,
  };

  constructor(
    readonly plugin: SteemitPlugin,
    readonly postData: SteemitPost,
    readonly options: PublishOptions,
  ) {
    super(plugin.app);
    this.account = options.account;
    this.reader = new SteemitClient(this.account);
    this.target = { account: this.account, kind: 'checking' };
    this.noteCategory = postData.category;
    this.initializePostOptions();
    this.firstCategory = this.postData.category;
  }

  // postOptions 초기화
  private initializePostOptions() {
    this.postData.category = this.postData.category || this.plugin.settings?.category || '';
    this.postData.tags = this.postData.tags || this.plugin.settings?.tags || '';
    this.postOptions.rewardType = this.plugin.settings?.rewardType || RewardType.DEFAULT;
  }

  /** Shows an account and checks everything for it. What the user typed or chose is kept. */
  private async chooseAccount(account: string, first?: Connection) {
    const id = ++this.accountId;
    this.account = account;
    this.reader = new SteemitClient(account);
    this.communities = [];
    this.connection = undefined;
    const names = accountNames(this.plugin.settings);
    const isListed = names.includes(account);
    if (!isListed) {
      const reason =
        account === this.options.noteAccount
          ? `This note was published as "${account}", which is not in the plugin settings.`
          : `"${account}" is not in the plugin settings.`;
      this.connection = {
        message: `${reason} Add it there, or choose another account.`,
        client: null,
        isCurrent: () => false,
      };
    }
    this.showAccounts(names);
    this.showCommunities(this.postData.category);
    void this.refreshTarget();
    if (!isListed) return;

    void this.loadCommunities();
    const connection = first ?? (await this.connect(account));
    if (id !== this.accountId) return;
    this.connection = connection;
    this.render();
  }

  private async connect(account: string): Promise<Connection> {
    try {
      return await this.options.connect(account);
    } catch (error) {
      console.error(error);
      const message = `The key of "${account}" could not be checked. Choose the account again, or check the plugin settings.`;
      return { message, client: null, isCurrent: () => false };
    }
  }

  // 커뮤니티 카테고리를 가져온다.
  private async loadCommunities() {
    const id = this.accountId;
    try {
      const communities = (await this.reader.getMyCommunities()) ?? [];
      if (id !== this.accountId) return;
      this.communities = communities;
      for (const { name, title } of communities) this.communityTitles.set(name, title);
      this.showCommunities(this.categoryDropdown?.selectEl.value ?? '');
    } catch (error) {
      console.error(error);
      if (id !== this.accountId) return;
      new Notice('Error fetching community categories. Please check your settings.');
    }
  }

  /** The post goes to the selected community, so it is always offered, also to a non-member. */
  private showCommunities(selected: string) {
    const dropdown = this.categoryDropdown;
    if (!dropdown) return;
    const joined = this.communities.map(({ name }) => name);
    const { options } = dropdown.selectEl;
    const offered = Array.from(options, option => `${option.value} ${option.text}`);
    const label = (name: string) =>
      name ? (this.communityTitles.get(name) ?? categoryLabel(name)) : 'My blog';
    const values = [
      ...new Set(['', this.firstCategory, this.postData.category, selected, ...joined]),
    ];
    if (offered.join('\n') !== values.map(value => `${value} ${label(value)}`).join('\n')) {
      dropdown.selectEl.empty();
      for (const value of values) dropdown.addOption(value, label(value));
    }
    dropdown.setValue(selected);
  }

  private showAccounts(names: string[]) {
    const setting = this.accountSetting;
    if (!setting) return;
    if (!this.accountDropdown) {
      setting.controlEl.empty();
      if (!names.some(name => name !== this.account)) {
        setting.controlEl.createSpan({ text: this.account });
        return;
      }
      setting.addDropdown(cb => {
        this.accountDropdown = cb;
        cb.onChange(value => {
          if (!this.locked) void this.chooseAccount(value);
        });
      });
    }
    const { accountDropdown } = this;
    accountDropdown?.selectEl.empty();
    for (const name of new Set([...names, this.account])) accountDropdown?.addOption(name, name);
    accountDropdown?.setValue(this.account);
  }

  private get isOtherAccount() {
    const { noteAccount } = this.options;
    return noteAccount !== null && noteAccount !== this.account;
  }

  private showAccountStatus() {
    const el = this.accountStatusEl;
    if (!el) return;
    const { account, connection } = this;
    const { noteAccount } = this.options;
    const texts = connection?.message ? [connection.message] : [];
    if (this.isOtherAccount) {
      texts.push(
        `This note was published as "${noteAccount}". Publishing as "${account}" creates or changes a post of "${account}". The post of "${noteAccount}" stays as it is.`,
      );
    }
    el.empty();
    el.toggleClass('steem-plugin__warning', texts.length > 0);
    for (const text of texts) el.createEl('p', { text });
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

  /** The images to upload, or undefined when nothing is uploaded. */
  private get images() {
    const { images } = this.options;
    return this.withImages && images?.listed.length ? images : undefined;
  }

  /**
   * The post as it would be sent, to compare it with the one on Steemit. An image that is not
   * uploaded yet has no address, but then the text is a new one anyway.
   */
  private withKnownImages(post: SteemitPost): SteemitPost {
    return this.images ? { ...post, body: bodyWithImages(this.images.parts) } : post;
  }

  /** Shows what would be sent now. It changes nothing in this window and starts no check. */
  private openPreview(button: HTMLElement) {
    const { images, target, options } = this;
    const existing = target.kind === 'update' ? target.existing : undefined;
    const category = this.fixedCategory(target) ?? this.postData.category;
    const create = (addressOf: (image: ListedImage) => string) => {
      const body = images ? bodyWithImages(images.parts, addressOf) : this.postData.body;
      return this.reader.createCommentOperation({ ...this.postData, category, body }, existing);
    };
    const post = create(({ path }) => `⟨address of ${path}⟩`);
    const community = this.communityTitles.get(post.parent_permlink);

    this.preview = new PreviewModal(
      this.app,
      {
        title: post.title,
        tags: (JSON.parse(post.json_metadata) as SteemitJsonMetadata).tags ?? [],
        category: community
          ? `${community} (${post.parent_permlink})`
          : categoryLabel(post.parent_permlink),
        isChecking: target.kind === 'checking',
        rewards: this.splitTexts(target),
        source: post.body,
        unknown:
          images?.parts.filter(part => typeof part !== 'string' && !part.image.url).length ?? 0,
        toRender: create(({ path }) => this.vaultAddress(path)).body,
        warnings: options.warnings ?? [],
        skipped: [
          ...(images ? [] : (options.images?.listed ?? [])).map(({ path }) => ({
            path,
            reason: '"Upload images" is off',
          })),
          ...(options.images?.skipped ?? []),
        ],
      },
      options.path ?? '',
      () => {
        this.preview = undefined;
        button.focus();
      },
    );
    this.preview.open();
  }

  /** An address that shows an image of the vault on this device. */
  private vaultAddress(path: string) {
    const file = this.app.vault.getFileByPath(path);
    return file ? `<${this.app.vault.getResourcePath(file)}>` : '';
  }

  /** Never fails: whatever goes wrong, the user is told that the check did not work. */
  private async lookUp(post: SteemitPost): Promise<Target> {
    const { account, reader } = this;
    try {
      const existing = await withTimeout(reader.findPost(post.permlink));

      const { record } = this.options;
      const recorded = this.isRecorded(account, post.permlink);
      if (!existing) return { account, kind: recorded ? 'missing' : 'new' };
      if (existing.parent_author) return { account, kind: 'comment' };

      // Nothing is lost when Steemit already has what is about to be sent.
      const current = postRecord(existing);
      const next = postRecord(reader.createCommentOperation(post, existing));
      const edited = recorded && current !== record && current !== next;
      return { account, kind: 'update', existing, edited };
    } catch (error) {
      console.warn(error);
      return { account, kind: 'unknown' };
    }
  }

  /** What is wrong with the accounts of the beneficiaries, which have to exist. */
  private async checkAccounts(beneficiaries: Beneficiary[]): Promise<string | undefined> {
    const { reader } = this;
    try {
      const found = await withTimeout(
        Promise.all(
          beneficiaries.map(async ({ account }) => {
            const result = (await reader.getAccount(account)) as { name?: unknown } | null;
            if (result && result.name !== account) throw new Error('Unexpected account.');
            return result ? undefined : account;
          }),
        ),
      );
      const missing = found.filter(account => account !== undefined);
      if (!missing.length) return undefined;
      return `there is no account ${missing.map(account => `"${account}"`).join(' or ')}`;
    } catch (error) {
      console.warn(error);
      return 'the beneficiary accounts could not be looked up. Try again';
    }
  }

  /** Whether this note was last published at this address. */
  private isRecorded(account: string, permlink: string) {
    const { record } = this.options;
    return isRecordOf(typeof record === 'string' ? record : undefined, account, permlink);
  }

  /**
   * The category that the user cannot change, because the chain does not let an edit change it.
   * Undefined for a new post.
   */
  private fixedCategory(target: Target) {
    if (target.kind === 'update') {
      return target.existing.parent_permlink || target.existing.category;
    }
    // The post may still exist.
    const mayExist = target.kind === 'missing' || target.kind === 'unknown';
    return mayExist && this.isRecorded(target.account, this.postData.permlink)
      ? this.noteCategory || undefined
      : undefined;
  }

  /** Whether the account in the window cannot publish. */
  private get isBlocked() {
    return !!this.connection && !this.connection.client;
  }

  /** Shows what the permlink stands for now. */
  async refreshTarget() {
    const { account } = this;
    const id = ++this.lookupId;
    window.clearTimeout(this.lookupTimer);
    this.showTarget({ account, kind: 'checking' });
    const target: Target =
      this.postData.permlink && !this.isBlocked
        ? await this.lookUp(this.withKnownImages({ ...this.postData }))
        : { account, kind: 'new' };
    if (id === this.lookupId) this.showTarget(target);
  }

  private changePermlink(permlink: string) {
    this.postData.permlink = permlink;
    this.lookupId++;
    this.showTarget({ account: this.account, kind: 'checking' });
    window.clearTimeout(this.lookupTimer);
    this.lookupTimer = window.setTimeout(() => void this.refreshTarget(), LOOKUP_DELAY);
  }

  async handleSubmit() {
    const { target: shown, account, connection } = this;
    // While checking, which also covers a second click.
    if (!connection?.client || shown.kind === 'checking' || shown.kind === 'comment') return;
    if (!this.validateRequiredFields()) return;

    // Read once: what is checked here is what is sent. An update sends none.
    let beneficiaries: Beneficiary[] = [];
    if (shown.kind !== 'update' && this.rows.length) {
      if (this.postOptions.rewardType === RewardType.DP) {
        new Notice(
          'Nothing was sent, because a post that declines its payout cannot have beneficiaries. Remove them or choose other rewards.',
        );
        return;
      }
      const rows = this.readRows();
      if ('error' in rows) {
        new Notice(`Nothing was sent. ${rows.error}`);
        return;
      }
      beneficiaries = rows.beneficiaries;
    }

    // Looked up again, because the post may have changed while the window was open.
    const id = ++this.lookupId;
    const post = { ...this.postData };
    const postOptions = { ...this.postOptions };
    const { images } = this;
    this.showTarget({ account, kind: 'checking' }, true);
    const compared = this.withKnownImages(post);
    const readNote = async () => this.options.readNote?.().catch(() => undefined);
    const text = images && (await readNote());
    const problem = beneficiaries.length ? await this.checkAccounts(beneficiaries) : undefined;
    if (id !== this.lookupId) return;
    // Last, so that the post is checked as close to sending it as possible.
    const target = await this.lookUp(compared);
    if (id !== this.lookupId) return;

    // The note and the settings can be synced while the window is open.
    if (!this.options.isNoteCurrent()) {
      this.showTarget(target);
      new Notice(
        'Nothing was sent, because the note was published or its account was changed while this window was open. Close the window and run the command again.',
      );
      return;
    }
    if (!connection.isCurrent()) {
      new Notice(
        `Nothing was sent, because "${account}" or its key was changed in the settings. Please read the window again.`,
      );
      void this.chooseAccount(account);
      return;
    }

    if (!sameTarget(shown, target) || connection.client.username !== target.account) {
      this.showTarget(target);
      new Notice('Nothing was sent, because the check gave a new result. Please read it again.');
      return;
    }

    if (problem) {
      this.showTarget(target);
      new Notice(`Nothing was sent, because ${problem}.`);
      return;
    }

    try {
      post.category = this.fixedCategory(target) ?? post.category;
      if (images) {
        const isCurrent = async () =>
          sameTarget(target, await this.lookUp(compared)) &&
          this.options.isNoteCurrent() &&
          text !== undefined &&
          text === (await readNote());
        postOptions.images = { ...images, isCurrent };
      }
      if (beneficiaries.length) postOptions.beneficiaries = beneficiaries;
      if (target.kind === 'update') {
        this.options.onSubmit(connection.client, post, postOptions, target.existing);
      } else {
        // The rewards are sent even if the post may exist. A new post would be paid out against the
        // user's choice without them, and the chain refuses the whole edit if it does not allow them.
        this.options.onSubmit(connection.client, post, postOptions);
      }
      this.close();
    } catch (error) {
      console.error(error);
      this.showTarget(target);
      new Notice('Error publishing post. Please check your settings.');
    }
  }

  private showTarget(target: Target, locked = false) {
    this.target = target;
    this.locked = locked;
    this.render();
  }

  private render() {
    const { connection, isBlocked, locked } = this;
    // Nothing is known, or needed, about the posts of an account that cannot publish.
    const target: Target = isBlocked ? { account: this.account, kind: 'new' } : this.target;
    const updating = target.kind === 'update';
    const busy = !connection || target.kind === 'checking';
    this.showAccountStatus();
    this.showStatus(target);
    this.titleEl.setText(updating ? 'Update post on Steemit' : 'Publish to Steemit');

    const careful =
      !!this.options.warnings?.length ||
      this.isOtherAccount ||
      target.kind === 'unknown' ||
      target.kind === 'missing' ||
      (updating && target.edited);
    const action = updating ? 'Update' : 'Publish';
    this.submitButton
      ?.setButtonText(busy ? 'Checking...' : careful ? `${action} anyway` : action)
      .setDisabled(busy || isBlocked || target.kind === 'comment');

    for (const input of this.textInputs) input.setDisabled(locked);
    for (const { account, percent, remove } of this.rows) {
      account.setDisabled(locked);
      percent.setDisabled(locked);
      remove.setDisabled(locked);
    }
    this.showSplit(target);
    this.accountDropdown?.setDisabled(locked);
    this.imagesToggle?.setDisabled(locked);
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

    const fixed = this.fixedCategory(target);
    this.showCommunities(fixed ?? this.postData.category);
    this.categoryDropdown?.setDisabled(fixed !== undefined);
  }

  private readRows() {
    return readRows(
      this.rows.map(({ value }) => value),
      this.account,
    );
  }

  /** How the author rewards are shared. Empty without beneficiaries: then there is nothing to say. */
  private splitTexts(target: Target): string[] {
    const hasRows = this.rows.length > 0;
    if (target.kind === 'update') {
      const { author, beneficiaries } = target.existing;
      const existing = readBeneficiaries(beneficiaries);
      const texts: string[] = [];
      if (existing?.length) {
        texts.push(`Beneficiaries of this post: ${describeSplit(author, existing)} ${SPLIT_NOTE}`);
      } else if (hasRows) {
        texts.push(
          existing
            ? 'This post has no beneficiaries.'
            : 'The beneficiaries of this post could not be read.',
        );
      }
      if (hasRows) {
        texts.push('The rows are not sent: an update does not add or change beneficiaries.');
      }
      return texts;
    }
    if (!hasRows) return [];
    if (this.postOptions.rewardType === RewardType.DP) {
      return ['A post that declines its payout cannot have beneficiaries. Remove them.'];
    }
    const rows = this.readRows();
    if ('error' in rows) return [rows.error];
    const texts = [
      `Rewards split: ${describeSplit(this.account, rows.beneficiaries)} ${SPLIT_NOTE}`,
      'This cannot be changed after publishing.',
    ];
    if (target.kind === 'unknown' || target.kind === 'missing') {
      texts.push(
        'If the post exists, they are added only if it has no beneficiaries and no votes yet. Otherwise nothing is changed.',
      );
    }
    return texts;
  }

  private showSplit(target = this.target) {
    const updating = target.kind === 'update';
    this.addButton?.setDisabled(this.locked || updating || this.rows.length >= MAX_BENEFICIARIES);
    const el = this.splitEl;
    if (!el) return;
    const texts = this.splitTexts(this.isBlocked ? { account: this.account, kind: 'new' } : target);
    // Not written again when nothing changed, or a screen reader would read it again.
    if (el.textContent === texts.join('')) return;
    el.empty();
    for (const text of texts) el.createEl('p', { text });
  }

  private addRow() {
    if (this.locked || !this.rowsEl || this.rows.length >= MAX_BENEFICIARIES) return;
    const value: BeneficiaryRow = { account: '', percent: '' };
    const setting = new Setting(this.rowsEl);
    const addText = (key: keyof BeneficiaryRow, placeholder: string) => {
      let input!: TextComponent;
      setting.addText(cb => {
        input = cb;
        cb.setPlaceholder(placeholder).onChange(text => {
          value[key] = text;
          this.showSplit();
        });
      });
      return input;
    };
    const account = addText('account', 'Account');
    const percent = addText('percent', 'Percent');
    let remove!: ButtonComponent;
    setting.addButton(btn => {
      remove = btn;
      btn.setButtonText('Remove');
      btn.onClick(() => this.removeRow(row));
    });
    const row: RowView = { value, setting, account, percent, remove };
    this.rows.push(row);
    this.labelRows();
    this.showSplit();
    account.inputEl.focus();
  }

  private removeRow(row: RowView) {
    if (this.locked) return;
    const index = this.rows.indexOf(row);
    this.rows.splice(index, 1);
    row.setting.settingEl.remove();
    this.labelRows();
    this.showSplit();
    const next = this.rows[index] ?? this.rows[index - 1];
    (next?.account.inputEl ?? this.addButton?.buttonEl)?.focus();
  }

  private labelRows() {
    this.rows.forEach(({ setting, account, percent, remove }, index) => {
      const label = `Beneficiary ${index + 1}`;
      setting.setName(label);
      account.inputEl.setAttribute('aria-label', `${label} account`);
      percent.inputEl.setAttribute('aria-label', `${label} percentage`);
      remove.buttonEl.setAttribute('aria-label', `Remove ${label.toLowerCase()}`);
    });
  }

  private createBeneficiaries(contentEl: HTMLElement) {
    const el = contentEl.createDiv({ cls: 'steem-plugin__beneficiaries' });
    this.rowsEl = el.createDiv();
    new Setting(el)
      .setDesc('Beneficiaries are accounts that get a part of the author rewards.')
      .addButton(btn => {
        this.addButton = btn;
        btn.setButtonText('Add beneficiary');
        btn.onClick(() => this.addRow());
      });
  }

  private showStatus(target: Target) {
    const el = this.statusEl;
    if (!el) return;
    el.empty();
    const checkingKey = !this.connection && target.kind !== 'checking';
    el.toggleClass(
      'steem-plugin__warning',
      !checkingKey && target.kind !== 'checking' && target.kind !== 'new',
    );
    if (this.isBlocked) return;
    if (checkingKey) {
      el.createEl('p', { text: 'Checking the posting key...' });
      return;
    }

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

  private createImages(contentEl: HTMLElement, { listed, skipped }: PostImages) {
    if (listed.length) {
      new Setting(contentEl).setName('Upload images').addToggle(cb => {
        this.imagesToggle = cb;
        cb.setValue(this.withImages);
        cb.onChange(value => {
          if (this.locked) return;
          this.withImages = value;
          this.showImages(listed);
          // The text to compare with the post on Steemit is another one now.
          void this.refreshTarget();
        });
      });
      this.imagesEl = contentEl.createDiv({ cls: 'steem-plugin__images' });
      this.showImages(listed);
    }
    showSkipped(contentEl, skipped);
  }

  private showImages(listed: PostImages['listed']) {
    const el = this.imagesEl;
    if (!el) return;
    el.empty();
    if (!this.withImages) {
      el.createEl('p', {
        text: 'Nothing is uploaded. The post will not show the images of this note.',
      });
      return;
    }
    const isNew = listed.some(({ url }) => !url);
    el.createEl('p', {
      text: isNew
        ? 'These images are uploaded to steemitimages.com when you publish:'
        : 'These images were uploaded before, so they are not uploaded again:',
    });
    const list = el.createEl('ul');
    for (const { path, url } of listed) {
      list.createEl('li', { text: isNew && url ? `${path} (uploaded before)` : path });
    }
    el.createEl('p', {
      text: 'The location and other hidden metadata are left out of the uploaded copies. The pictures themselves are public, and it may not be possible to remove them.',
    });
  }

  private showLinkHints(contentEl: HTMLElement) {
    const { hints } = this.options;
    for (const [group, text] of LINK_HINTS) {
      const names = hints?.[group];
      if (!names?.length) continue;
      const el = contentEl.createDiv({ cls: 'steem-plugin__links' });
      el.createEl('p', { text });
      const list = el.createEl('ul');
      for (const name of names.slice(0, MAX_HINT_NAMES)) list.createEl('li', { text: name });
      const more = names.length - MAX_HINT_NAMES;
      if (more > 0) el.createEl('p', { text: `and ${more} more` });
    }
  }

  private createUI(contentEl: HTMLElement) {
    showWarnings(contentEl, this.options.warnings ?? []);

    this.accountSetting = new Setting(contentEl).setName('Account').setClass('no-border');
    this.accountStatusEl = contentEl.createDiv({
      cls: 'steem-plugin__status',
      attr: { 'aria-live': 'polite' },
    });

    new Setting(contentEl)
      .setName('Community')
      .setClass('no-border')
      .addDropdown(cb => {
        this.categoryDropdown = cb;
        cb.onChange(value => (this.postData.category = value));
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
      cb.onChange(value => {
        this.postOptions.rewardType = value as RewardType;
        this.showSplit();
      });
    });
    this.createBeneficiaries(contentEl);

    if (this.options.images) this.createImages(contentEl, this.options.images);
    this.showLinkHints(contentEl);

    this.statusEl = contentEl.createDiv({
      cls: 'steem-plugin__status',
      attr: { 'aria-live': 'polite' },
    });

    this.splitEl = contentEl.createDiv({
      cls: 'steem-plugin__split',
      attr: { 'aria-live': 'polite' },
    });
    // buttons
    new Setting(contentEl)
      .addButton(btn => {
        btn.setButtonText('Preview');
        btn.onClick(() => this.openPreview(btn.buttonEl));
      })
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

  open() {
    super.open();
    // Obsidian focuses the first field, where a stray key press would choose another account.
    this.titleEl.setAttribute('tabindex', '-1');
    this.titleEl.focus();
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.classList?.add('steem-plugin');
    this.createUI(contentEl);
    void this.chooseAccount(this.account, this.options.first);
  }

  onClose() {
    this.accountId++;
    this.lookupId++;
    window.clearTimeout(this.lookupTimer);
    this.preview?.close();
    const { contentEl } = this;
    contentEl.empty();
    this.rows.length = 0;
  }
}
