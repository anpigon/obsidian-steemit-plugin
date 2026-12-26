import { App, Notice, PluginSettingTab, requireApiVersion, Setting } from 'obsidian';
import type { SettingDropdownControl, SettingTextControl } from 'obsidian';
import SteemitPlugin from './main';
import { describeCheck } from './helpers/key-store';
import { RewardType, SteemitPluginSettings } from './types';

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
  usernameChanged: 'Not saved. The username was changed during the check. Select Save again.',
};

type TextSettingKey = 'category' | 'username' | 'tags' | 'rewardType';

/** A setting as Obsidian 1.13.0 takes it. display() draws the same ones on older versions. */
type SettingRow = { name: string; desc: string } & (
  | {
      control: SettingTextControl<TextSettingKey> | SettingDropdownControl<TextSettingKey>;
      render?: never;
    }
  | { control?: never; render: (setting: Setting) => void }
);

export class SteemitSettingTab extends PluginSettingTab {
  private keySetting?: Setting;
  /** The username before it was changed here, until the key is confirmed for the new one. */
  private previousUsername?: string;

  constructor(
    app: App,
    private readonly plugin: SteemitPlugin,
  ) {
    super(app, plugin);
  }

  async saveSettings(name: TextSettingKey, value: string) {
    if (this.plugin.settings && this.plugin.settings[name] !== value) {
      if (name === 'username') this.previousUsername ??= this.plugin.settings.username;
      this.plugin.settings[name] = value as RewardType;
      // Runs on every keystroke, so it only changes the text next to the button.
      if (name === 'username') this.keySetting?.setDesc(this.keyDescription());
      try {
        await this.plugin.saveSettings();
      } catch (error) {
        console.error(error);
        new Notice('Error saving settings. Please check your settings.');
      }
    }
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

  private settingRows(): SettingRow[] {
    return [
      {
        name: 'Username',
        desc: 'Enter your Steemit username',
        control: { type: 'text', key: 'username', placeholder: 'Your username' },
      },
      {
        name: 'Posting key',
        desc: this.keyDescription(),
        render: setting => this.renderKeySetting(setting),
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

  private keyDescription() {
    const stored = this.plugin.keys.inKeychain() || this.plugin.settings?.password;
    const changed =
      this.previousUsername !== undefined && this.previousUsername.trim() !== this.username;
    const hint =
      stored && changed
        ? ' The username was changed: select Check key to check the key again.'
        : '';
    const status = this.plugin.keys.inKeychain()
      ? "Saved in Obsidian's Keychain."
      : this.plugin.settings?.password
        ? 'Stored in data.json, the old way.'
        : 'Not set.';
    return `${status}${hint} Enter your private posting key and select Save. It is kept in Obsidian's Keychain, where other plugins in this vault can read it.`;
  }

  /** The stored key is never shown: the box is for entering a new one. */
  private renderKeySetting(setting: Setting) {
    let value = '';
    this.keySetting = setting;
    setting
      // Read again here: the key can move to the Keychain after the definitions were read.
      .setDesc(this.keyDescription())
      .addText(text => {
        text.inputEl.type = 'password';
        text.setPlaceholder('New posting key').onChange(input => {
          value = input;
        });
      })
      .addButton(button =>
        button.setButtonText('Save').onClick(async () => {
          button.setDisabled(true);
          try {
            const { username } = this;
            const result = await this.plugin.keys.enterKey(value, username);
            if (result === 'saved' || result === 'invalid' || result === 'usernameChanged') {
              new Notice(KEY_RESULTS[result]);
            } else {
              new Notice(`Not saved. ${describeCheck(result, username)}`);
            }
            if (result === 'saved') {
              this.keyConfirmed(username);
              this.refresh();
            }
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
            const { username } = this;
            const { keys } = this.plugin;
            const key = keys.getKey();
            const result = await keys.checkKey(username, key);
            new Notice(describeCheck(result, username));
            const unchanged = this.username === username && keys.getKey() === key;
            if (result === 'posting' && unchanged) this.keyConfirmed(username);
            this.keySetting?.setDesc(this.keyDescription());
          } catch (error) {
            console.warn('Steemit: could not check the key.', error);
            new Notice('Could not check the key.');
          } finally {
            button.setDisabled(false);
          }
        }),
      );
  }

  private keyConfirmed(username: string) {
    // The username may have been changed again during the check.
    if (this.previousUsername !== undefined) this.previousUsername = username;
  }

  /** Shows the new key status. */
  private refresh() {
    if (requireApiVersion('1.13.0')) this.update();
    else this.drawRows();
  }
}
