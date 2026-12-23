import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import SteemitPlugin from './main';
import { EnterResult } from './helpers/key-store';
import { RewardType, SteemitPluginSettings } from './types';

export const DEFAULT_SETTINGS: SteemitPluginSettings = {
  category: '',
  username: '',
  password: '',
  appName: '',
  rewardType: RewardType.DEFAULT,
  tags: '',
};

const KEY_RESULTS: Record<EnterResult, string> = {
  saved: "Saved in Obsidian's Keychain.",
  invalid: 'That is not a Steem private key. Enter the posting key, not the master password.',
  unknown: 'Not saved: could not confirm the key. Check the username and your connection.',
  'not-posting': 'Not saved: that is not a posting key.',
};

type TextSettingKey = 'category' | 'username' | 'tags' | 'rewardType';

interface CreateSettingArgs {
  type: 'text' | 'dropdown';
  key: TextSettingKey;
  name: string;
  desc: string;
  placeholder?: string;
  choices?: { value: string; label: string }[];
  defaultValue?: string;
}

export class SteemitSettingTab extends PluginSettingTab {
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
        await this.plugin.saveSettings();
      } catch (error) {
        console.error(error);
        new Notice('Error saving settings. Please check your settings.');
      }
    }
  }

  createSetting(
    containerEl: HTMLElement,
    { type, key, name, desc, placeholder, choices, defaultValue }: CreateSettingArgs,
  ) {
    const setting = new Setting(containerEl).setName(name);

    if (desc) {
      setting.setDesc(desc);
    }

    if (type === 'text') {
      setting.addText(text => {
        if (placeholder) text.setPlaceholder(placeholder);
        text.setValue(this.plugin.settings?.[key] || '');
        text.onChange(value => this.saveSettings(key, value));
      });
    } else if (type === 'dropdown') {
      setting.addDropdown(cb => {
        choices?.forEach(choice => {
          cb.addOption(choice.value, choice.label);
        });
        cb.setValue(this.plugin.settings?.[key] || defaultValue || '');
        cb.onChange(value => this.saveSettings(key, value));
      });
    }
  }

  /** The stored key is never shown: the box is for entering a new one. */
  createKeySetting(containerEl: HTMLElement) {
    let value = '';
    const status = this.plugin.keys.inKeychain()
      ? "Saved in Obsidian's Keychain."
      : this.plugin.settings?.password
        ? 'Stored in data.json, the old way.'
        : 'Not set.';

    new Setting(containerEl)
      .setName('Posting key')
      .setDesc(
        `${status} Enter your private posting key and select Save. It is kept in Obsidian's Keychain, where other plugins in this vault can read it.`,
      )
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
            const result = await this.plugin.keys.enterKey(value);
            new Notice(KEY_RESULTS[result]);
            if (result === 'saved') this.display();
          } catch (error) {
            console.warn('Steemit: could not save the key.', error);
            new Notice('Could not save the key.');
          } finally {
            button.setDisabled(false);
          }
        }),
      );
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    this.createSetting(containerEl, {
      type: 'text',
      key: 'username',
      name: 'Username',
      desc: 'Enter your Steemit username',
      placeholder: 'Your username',
      defaultValue: this.plugin.settings?.username,
    });

    this.createKeySetting(containerEl);

    this.createSetting(containerEl, {
      type: 'text',
      key: 'category',
      name: 'Default category (optional)',
      desc: 'Enter the category you want to post.',
      placeholder: 'ex. hive-101145',
      defaultValue: this.plugin.settings?.category,
    });

    this.createSetting(containerEl, {
      type: 'text',
      key: 'tags',
      name: 'Default tags (optional)',
      desc: 'Enter default tags for your posts. Separate multiple tags with commas.',
      placeholder: 'ex. steemit,hive,blog',
      defaultValue: this.plugin.settings?.tags,
    });

    this.createSetting(containerEl, {
      type: 'dropdown',
      key: 'rewardType',
      name: 'Default rewards',
      desc: 'Choose your default rewards.',
      defaultValue: this.plugin.settings?.rewardType,
      choices: [
        { value: RewardType.SP, label: 'Power up 100%' },
        { value: RewardType.DEFAULT, label: 'Default (50% / 50%)' },
        { value: RewardType.DP, label: 'Decline payout' },
      ],
    });
  }
}
