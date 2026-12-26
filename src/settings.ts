import { App, Notice, PluginSettingTab, requireApiVersion, Setting } from 'obsidian';
import type { SettingDropdownControl, SettingTextControl } from 'obsidian';
import SteemitPlugin from './main';
import {
  addAccount,
  isValidName,
  normalizeName,
  removeAccount,
  replaceAccount,
  setDefaultAccount,
} from './helpers/accounts';
import { describeCheck } from './helpers/key-store';
import { RewardType, SteemitPluginSettings } from './types';
import { RemoveAccountModal } from './ui/remove_account_modal';

export const DEFAULT_SETTINGS: SteemitPluginSettings = {
  category: '',
  username: '',
  password: '',
  appName: '',
  rewardType: RewardType.DEFAULT,
  tags: '',
};

const KEY_RESULTS = {
  saved: "Saved in Obsidian's Keychain.",
  invalid: 'That is not a Steem private key. Enter the posting key, not the master password.',
  usernameChanged:
    'Not saved. The account was changed or removed during the check. Select Save again.',
};

const KEY_HELP =
  "Enter your private posting key and select Save. It is kept in Obsidian's Keychain, where other plugins in this vault can read it.";

const notAUsername = (name: string) =>
  `"${name}" is not a Steem username. It has 3 to 16 lowercase letters, digits, dashes or dots.`;

type TextSettingKey = 'category' | 'tags' | 'rewardType';

/** A setting as Obsidian 1.13.0 takes it. display() draws the same ones on older versions. */
type SettingRow = { name: string; desc: string; visible?: () => boolean } & (
  | {
      control: SettingTextControl<TextSettingKey> | SettingDropdownControl<TextSettingKey>;
      render?: never;
    }
  | { control?: never; render: (setting: Setting) => void }
);

export class SteemitSettingTab extends PluginSettingTab {
  private usernameSetting?: Setting;
  private keySetting?: Setting;
  private addSetting?: Setting;
  /** What is in the username box, until it is saved. */
  private typedUsername?: string;
  private savingUsername: Promise<unknown> = Promise.resolve();
  /** The username in the box is valid, but data.json could not be written. */
  private usernameSaveFailed = false;
  private removeModal?: RemoveAccountModal;
  /** The username was changed here, and an old key in data.json was not checked since then. */
  private uncheckedUsername = false;

  constructor(
    app: App,
    private readonly plugin: SteemitPlugin,
  ) {
    super(app, plugin);
  }

  async saveSettings(name: TextSettingKey, value: string) {
    if (this.plugin.settings && this.plugin.settings[name] !== value) {
      this.plugin.settings[name] = value as RewardType;
      try {
        await this.plugin.saveSettings({ [name]: value });
      } catch (error) {
        this.reportSaveError(error);
      }
    }
  }

  private reportSaveError(error: unknown) {
    console.error(error);
    new Notice('Error saving settings. Please check your settings.');
  }

  /** Obsidian 1.13.0 and later draws these itself, and lists them in the settings search. */
  getSettingDefinitions() {
    return this.settingRows();
  }

  async setControlValue(key: string, value: unknown) {
    // Only the keys of the controls are written, so the stored posting key is out of reach.
    const control = this.settingRows().find(row => row.control?.key === key)?.control;
    if (control && typeof value === 'string') await this.saveSettings(control.key, value);
  }

  display(): void {
    this.drawRows();
  }

  /** Saves a username that was typed just before the settings were closed. */
  hide() {
    super.hide();
    void this.saveUsername().then(name => {
      if (name === null) new Notice(`Username not saved. ${this.usernameDescription()}`);
      this.typedUsername = undefined;
    });
  }

  private settingRows(): SettingRow[] {
    return [
      ...this.accountRows(),
      {
        name: 'Add another account',
        desc: 'Each account has its own posting key. Category, tags and rewards are the same for all.',
        visible: () => this.hasAccount(),
        render: setting => this.renderAddAccount(setting),
      },
      {
        name: 'Default category (optional)',
        desc: 'Enter the category you want to post.',
        control: { type: 'text', key: 'category', placeholder: 'ex. hive-101145' },
      },
      {
        name: 'Default tags (optional)',
        desc: 'Enter default tags for your posts. Separate multiple tags with commas.',
        control: { type: 'text', key: 'tags', placeholder: 'ex. steemit,hive,blog' },
      },
      {
        name: 'Default rewards',
        desc: 'Choose your default rewards.',
        control: {
          type: 'dropdown',
          key: 'rewardType',
          options: {
            [RewardType.SP]: 'Power up 100%',
            [RewardType.DEFAULT]: 'Default (50% / 50%)',
            [RewardType.DP]: 'Decline payout',
          },
        },
      },
    ];
  }

  private hasAccount() {
    return !!this.plugin.settings?.accounts?.length;
  }

  private accountRows(): SettingRow[] {
    const accounts = this.plugin.settings?.accounts ?? [];
    if (accounts.length > 1 || (accounts.length === 1 && !this.username)) {
      return [
        {
          name: 'Accounts',
          desc: `Notes are published from the default account. ${KEY_HELP}`,
          render: () => undefined,
        },
        ...accounts.map(({ name }) => ({
          name,
          desc: this.accountDescription(name),
          render: (setting: Setting) => this.renderAccount(setting, name),
        })),
      ];
    }
    return [
      {
        name: 'Username',
        desc: this.usernameDescription(),
        render: setting => this.renderUsername(setting),
      },
      {
        name: 'Posting key',
        desc: this.keyDescription(),
        render: setting => {
          this.keySetting = setting;
          // Read again here: the key can move to the Keychain after the definitions were read.
          setting.setDesc(this.keyDescription());
          this.renderKey(setting, () => this.saveUsername());
        },
      },
    ];
  }

  private drawRows() {
    const { containerEl } = this;
    containerEl.empty();

    for (const row of this.settingRows()) {
      const setting = new Setting(containerEl).setName(row.name).setDesc(row.desc);
      if (row.render) {
        row.render(setting);
        continue;
      }
      const { control } = row;
      const value = this.plugin.settings?.[control.key] || '';
      const onChange = (input: string) => this.saveSettings(control.key, input);
      if (control.type === 'text') {
        setting.addText(text => {
          if (control.placeholder) text.setPlaceholder(control.placeholder);
          text.setValue(value).onChange(onChange);
        });
      } else {
        setting.addDropdown(dropdown => {
          dropdown.addOptions(control.options).setValue(value).onChange(onChange);
        });
      }
    }
  }

  private get username() {
    return this.plugin.settings?.username.trim() ?? '';
  }

  private usernameDescription() {
    if (this.typedUsername === undefined) return 'Enter your Steemit username';
    const name = normalizeName(this.typedUsername);
    if (this.usernameSaveFailed) return `Saving "${name}" failed. Try again.`;
    if (isValidName(name)) return 'Enter your Steemit username';
    if (name) return notAUsername(name);
    return `The box is empty, so "${this.username}" is still used. Select Remove to remove it.`;
  }

  private keyStatus(name: string) {
    if (this.plugin.keys.inKeychain(name)) return "Saved in Obsidian's Keychain.";
    return this.plugin.keys.inDataFile(name)
      ? 'Stored in data.json, the old way.'
      : 'No key on this device.';
  }

  private keyDescription() {
    const { keys } = this.plugin;
    const { username } = this;
    const hint =
      this.uncheckedUsername && !keys.inKeychain(username) && keys.inDataFile(username)
        ? ' The username was changed: select Check key to check the key again.'
        : '';
    return `${this.keyStatus(username)}${hint} ${KEY_HELP}`;
  }

  private accountDescription(name: string) {
    return `${name === this.username ? 'Default account. ' : ''}${this.keyStatus(name)}`;
  }

  private showStatus(setting: Setting, name: string) {
    setting.setDesc(
      setting === this.keySetting ? this.keyDescription() : this.accountDescription(name),
    );
    this.removeModal?.showText();
  }

  private renderUsername(setting: Setting) {
    this.usernameSetting = setting;
    this.typedUsername = undefined;
    this.usernameSaveFailed = false;
    setting
      .setDesc(this.usernameDescription())
      .addText(text => {
        text
          .setPlaceholder('Your username')
          .setValue(this.username)
          .onChange(value => {
            this.typedUsername = value;
            this.usernameSaveFailed = false;
          });
        // Saved when the box is left, so that half a name never becomes an account.
        text.inputEl.addEventListener('change', () => void this.saveUsername());
      })
      .addExtraButton(button =>
        button
          .setIcon('trash-2')
          .setTooltip('Remove')
          .onClick(async () => {
            // Leaving the box to select this button may have started to save another name.
            await this.savingUsername;
            if (this.username) this.askToRemove(this.username);
          }),
      );
  }

  /** The username after saving what was typed, or null when usernameDescription() says why not. */
  private saveUsername(): Promise<string | null> {
    const result = this.savingUsername.then(() => this.saveTypedUsername());
    this.savingUsername = result;
    return result;
  }

  private async saveTypedUsername() {
    const typed = this.typedUsername;
    const from = this.username;
    if (typed === undefined) return from;
    const name = normalizeName(typed);
    if (name !== from) {
      if (!isValidName(name)) {
        this.usernameSetting?.setDesc(this.usernameDescription());
        return null;
      }
      const { keys } = this.plugin;
      this.usernameSaveFailed = false;
      try {
        const secretName = keys.secretOf(name)?.name;
        await this.plugin.changeAccounts(settings =>
          replaceAccount(settings, from, { name, secretName }, keys.inKeychain(from)),
        );
      } catch (error) {
        this.reportSaveError(error);
        this.usernameSaveFailed = this.typedUsername === typed;
        this.usernameSetting?.setDesc(this.usernameDescription());
        return null;
      }
      this.uncheckedUsername = true;
      const secret = from ? keys.secretOf(from) : null;
      if (secret) {
        new Notice(
          `The key of "${from}" stays in Obsidian's Keychain as "${secret.name}". Enter "${from}" again to use it.`,
          10000,
        );
      }
      const setting = this.keySetting;
      if (setting) void keys.findKey(name).then(() => this.showStatus(setting, name));
    }
    if (this.typedUsername === typed) this.typedUsername = undefined;
    this.usernameSetting?.setDesc(this.usernameDescription());
    if (this.keySetting) this.showStatus(this.keySetting, name);
    // Not a redraw: the user may already be typing in the key box.
    if (requireApiVersion('1.13.0')) this.refreshDomState();
    else this.addSetting?.settingEl.toggle(this.hasAccount());
    return name;
  }

  private renderAccount(setting: Setting, name: string) {
    setting.setDesc(this.accountDescription(name));
    this.renderKey(setting, async () => name, name);
    if (name !== this.username) {
      setting.addButton(button =>
        button
          .setButtonText('Set as default')
          .onClick(() => this.changeAccounts(settings => setDefaultAccount(settings, name))),
      );
    }
    setting.addExtraButton(button =>
      button
        .setIcon('trash-2')
        .setTooltip(`Remove ${name}`)
        .onClick(() => this.askToRemove(name)),
    );
  }

  /** The stored key is never shown: the box is for entering a new one. */
  private renderKey(setting: Setting, getAccount: () => Promise<string | null>, label?: string) {
    let value = '';
    setting
      .addText(text => {
        text.inputEl.type = 'password';
        if (label) text.inputEl.setAttribute('aria-label', `New posting key of ${label}`);
        text.setPlaceholder('New posting key').onChange(input => {
          value = input;
        });
      })
      .addButton(button =>
        button.setButtonText('Save').onClick(async () => {
          button.setDisabled(true);
          try {
            const account = await getAccount();
            if (account === null) {
              new Notice(`Not saved. ${this.usernameDescription()}`);
              return;
            }
            const result = await this.plugin.keys.enterKey(value, account);
            if (result === 'saved' || result === 'invalid' || result === 'usernameChanged') {
              new Notice(KEY_RESULTS[result]);
            } else {
              new Notice(`Not saved. ${describeCheck(result, account)}`);
            }
            if (result === 'saved') this.refresh();
          } catch (error) {
            console.warn('Steemit: could not save the key.', error);
            new Notice('Could not save the key.');
          } finally {
            button.setDisabled(false);
          }
        }),
      )
      .addButton(button =>
        button.setButtonText('Check key').onClick(async () => {
          button.setDisabled(true);
          try {
            const account = await getAccount();
            if (account === null) {
              new Notice(`Not checked. ${this.usernameDescription()}`);
              return;
            }
            const { keys } = this.plugin;
            const key = await keys.findKey(account);
            const result = await keys.checkKey(account, key);
            new Notice(describeCheck(result, account));
            const unchanged = this.username === account && keys.getKey(account) === key;
            if (result === 'posting' && unchanged) this.uncheckedUsername = false;
            this.showStatus(setting, account);
          } catch (error) {
            console.warn('Steemit: could not check the key.', error);
            new Notice('Could not check the key.');
          } finally {
            button.setDisabled(false);
          }
        }),
      );
  }

  private renderAddAccount(setting: Setting) {
    let value = '';
    this.addSetting = setting;
    // From 1.13.0 on, Obsidian does this with `visible`.
    if (!requireApiVersion('1.13.0')) setting.settingEl.toggle(this.hasAccount());
    setting
      .addText(text => {
        text.inputEl.setAttribute('aria-label', 'Username of the account to add');
        text.setPlaceholder('Username').onChange(input => {
          value = input;
        });
      })
      .addButton(button =>
        button.setButtonText('Add').onClick(async () => {
          // A username in the box above comes first.
          if ((await this.saveUsername()) === null) {
            new Notice(`Not added. ${this.usernameDescription()}`);
            return;
          }
          const name = normalizeName(value);
          if (!isValidName(name)) {
            new Notice(name ? notAUsername(name) : 'Enter the username of the account to add.');
            return;
          }
          if (this.plugin.settings?.accounts?.some(account => account.name === name)) {
            new Notice(`"${name}" is already in the list.`);
            return;
          }
          const { keys } = this.plugin;
          const secretName = keys.secretOf(name)?.name;
          await this.changeAccounts(settings => addAccount(settings, { name, secretName }));
          if (!keys.inKeychain(name) && (await keys.findKey(name))) this.refresh();
        }),
      );
  }

  private async changeAccounts(change: Parameters<SteemitPlugin['changeAccounts']>[0]) {
    try {
      await this.plugin.changeAccounts(change);
      this.refresh();
      return true;
    } catch (error) {
      this.reportSaveError(error);
      return false;
    }
  }

  private removalText(name: string) {
    const { keys, settings } = this.plugin;
    const secret = keys.secretOf(name);
    const next = settings?.accounts?.find(account => account.name !== name)?.name;
    const lines = [
      'The account is removed from this plugin on all your devices. Your posts are not changed.',
    ];
    if (secret) {
      lines.push(
        secret.usedBy.length
          ? `Its posting key stays in Obsidian's Keychain as "${secret.name}". Keep it there, because "${secret.usedBy.join('", "')}" uses it too.`
          : `Its posting key stays in Obsidian's Keychain, because the plugin cannot delete it. To delete it, open Keychain in Obsidian's settings and remove "${secret.name}". Until then, adding the account again brings the key back.`,
      );
    }
    if (keys.inDataFile(name)) {
      lines.push('A copy of its key that an older version stored also stays in data.json.');
    }
    if (name === this.username) {
      lines.push(
        next
          ? `"${next}" becomes the default account.`
          : 'There is no default account after this, so you cannot publish until you add one.',
      );
    }
    return lines;
  }

  private askToRemove(name: string) {
    const { keys } = this.plugin;
    const lines = () => this.removalText(name);
    this.removeModal = new RemoveAccountModal(this.app, name, lines, () => {
      // Read when it happens: a key may be saved or found after the dialog was opened.
      void this.changeAccounts(current => removeAccount(current, name, keys.inKeychain(name))).then(
        removed => {
          const secret = removed ? keys.secretOf(name) : null;
          if (!secret) return;
          const stays = `Removed "${name}". Its key is still in Obsidian's Keychain as "${secret.name}".`;
          const users = secret.usedBy.join('", "');
          new Notice(
            users ? `${stays} Keep it there, because "${users}" uses it too.` : stays,
            10000,
          );
        },
      );
    });
    this.removeModal.open();
  }

  /** Shows the new key status. */
  private refresh() {
    this.removeModal?.showText();
    if (requireApiVersion('1.13.0')) this.update();
    else this.drawRows();
  }
}
