import { type App, Setting } from 'obsidian';
import { describeCheck, type EnterResult, type KeyCheck } from '../helpers/key-store';
import SteemitPlugin from '../main';
import { DEFAULT_SETTINGS, SteemitSettingTab } from '../settings';
import { RewardType } from '../types';

const mockNotice = vi.fn();
const mockRequireApiVersion = vi.fn();

// The obsidian package ships types only, so the parts the settings tab draws with are stubbed here.
vi.mock('obsidian', () => {
  const add = <T extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: T) =>
    parent.appendChild(document.createElement(tag));

  class Setting {
    private readonly nameEl: HTMLElement;
    private readonly descEl: HTMLElement;
    private readonly controlEl: HTMLElement;

    constructor(containerEl: HTMLElement) {
      const settingEl = add(containerEl, 'div');
      this.nameEl = add(settingEl, 'div');
      this.descEl = add(settingEl, 'div');
      this.controlEl = add(settingEl, 'div');
      this.nameEl.className = 'name';
      this.descEl.className = 'desc';
    }

    setName(name: string) {
      this.nameEl.textContent = name;
      return this;
    }

    setDesc(desc: string) {
      this.descEl.textContent = desc;
      return this;
    }

    addText(build: (text: unknown) => void) {
      const inputEl = add(this.controlEl, 'input');
      const text = {
        inputEl,
        setPlaceholder: (value: string) => ((inputEl.placeholder = value), text),
        setValue: (value: string) => ((inputEl.value = value), text),
        onChange: (handler: (value: string) => void) => (
          inputEl.addEventListener('input', () => handler(inputEl.value)),
          text
        ),
      };
      build(text);
      return this;
    }

    addDropdown(build: (dropdown: unknown) => void) {
      const selectEl = add(this.controlEl, 'select');
      const dropdown = {
        addOptions: (options: Record<string, string>) => (
          Object.entries(options).forEach(([value, label]) =>
            selectEl.add(new Option(label, value)),
          ),
          dropdown
        ),
        setValue: (value: string) => ((selectEl.value = value), dropdown),
        onChange: (handler: (value: string) => void) => (
          selectEl.addEventListener('change', () => handler(selectEl.value)),
          dropdown
        ),
      };
      build(dropdown);
      return this;
    }

    addButton(build: (button: unknown) => void) {
      const buttonEl = add(this.controlEl, 'button');
      const button = {
        setButtonText: (value: string) => ((buttonEl.textContent = value), button),
        setDisabled: (value: boolean) => ((buttonEl.disabled = value), button),
        onClick: (handler: () => void) => (buttonEl.addEventListener('click', handler), button),
      };
      build(button);
      return this;
    }
  }

  return {
    Setting,
    PluginSettingTab: class {
      containerEl = Object.assign(document.createElement('div'), {
        empty(this: HTMLElement) {
          this.replaceChildren();
        },
      });
    },
    Plugin: class {},
    Modal: class {},
    MarkdownView: class {},
    Notice: class {
      constructor(message: string) {
        mockNotice(message);
      }
    },
    requireApiVersion: (version: string) => mockRequireApiVersion(version),
  };
});

const FAKE_KEY = 'not-a-real-posting-key';

interface Definition {
  name: string;
  desc: string;
  control?: { type: string; key: string; placeholder?: string; options?: Record<string, string> };
}

function makeTab() {
  let inKeychain = false;
  const plugin = {
    settings: {
      ...DEFAULT_SETTINGS,
      username: 'author',
      password: 'old-stored-value',
      secretName: 'my-secret',
    },
    saveSettings: vi.fn().mockResolvedValue(undefined),
    keys: {
      inKeychain: () => inKeychain,
      getKey: vi.fn(() => FAKE_KEY),
      enterKey: vi.fn(async (): Promise<EnterResult> => {
        inKeychain = true;
        return 'saved';
      }),
      checkKey: vi.fn(async (): Promise<KeyCheck> => 'posting'),
    },
  };
  const tab = new SteemitSettingTab({} as App, plugin as unknown as SteemitPlugin);
  return { tab, plugin };
}

const rows = (tab: SteemitSettingTab) =>
  Array.from(tab.containerEl.children).map(row => ({
    name: row.querySelector('.name')?.textContent,
    desc: row.querySelector('.desc')?.textContent,
    placeholder: row.querySelector('input')?.placeholder,
    options: Array.from(row.querySelectorAll('option'), o => [o.value, o.text]),
  }));

async function saveKey(tab: SteemitSettingTab) {
  const input = tab.containerEl.querySelector<HTMLInputElement>('input[type="password"]');
  if (!input) throw new Error('No key box.');
  input.value = FAKE_KEY;
  input.dispatchEvent(new Event('input'));
  tab.containerEl.querySelector('button')?.click();
  await new Promise(resolve => setTimeout(resolve));
}

async function pressCheck(tab: SteemitSettingTab) {
  const button = Array.from(tab.containerEl.querySelectorAll('button')).find(
    ({ textContent }) => textContent === 'Check key',
  );
  button?.click();
  await new Promise(resolve => setTimeout(resolve));
}

function expectKeyNotShown(tab: SteemitSettingTab) {
  expect(tab.containerEl.innerHTML).not.toContain(FAKE_KEY);
  tab.containerEl
    .querySelectorAll('input')
    .forEach(input => expect(input.value).not.toBe(FAKE_KEY));
}

describe('Settings tab', () => {
  beforeEach(() => {
    mockNotice.mockClear();
    mockRequireApiVersion.mockReturnValue(false);
  });

  it('defines the same settings that display() draws', () => {
    const { tab } = makeTab();
    const definitions = tab.getSettingDefinitions() as unknown as Definition[];
    tab.display();

    expect(definitions.map(d => d.name)).toEqual([
      'Username',
      'Posting key',
      'Default category (optional)',
      'Default tags (optional)',
      'Default rewards',
    ]);
    expect(rows(tab)).toEqual(
      definitions.map(d => ({
        name: d.name,
        desc: d.desc,
        placeholder: d.name === 'Posting key' ? 'New posting key' : d.control?.placeholder,
        options: Object.entries(d.control?.options ?? {}),
      })),
    );
    expect(definitions[4].control?.options).toEqual({
      [RewardType.SP]: 'Power up 100%',
      [RewardType.DEFAULT]: 'Default (50% / 50%)',
      [RewardType.DP]: 'Decline payout',
    });
  });

  it('persists a control value and leaves the stored key alone', async () => {
    const { tab, plugin } = makeTab();

    await tab.setControlValue('tags', 'a,b');

    expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
    expect(plugin.settings).toMatchObject({
      tags: 'a,b',
      password: 'old-stored-value',
      secretName: 'my-secret',
    });
  });

  it.each(['password', 'secretName'])('never writes %s', async key => {
    const { tab, plugin } = makeTab();
    const before = { ...plugin.settings };

    await tab.setControlValue(key, 'changed');

    expect(plugin.settings).toEqual(before);
    expect(plugin.saveSettings).not.toHaveBeenCalled();
  });

  it('reports a failed save', async () => {
    const { tab, plugin } = makeTab();
    plugin.saveSettings.mockRejectedValue(new Error('disk'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await tab.setControlValue('category', 'kr');

    expect(mockNotice).toHaveBeenCalledWith('Error saving settings. Please check your settings.');
    error.mockRestore();
  });

  it('redraws through update() after the key is saved on 1.13.0 and later', async () => {
    mockRequireApiVersion.mockImplementation((version: string) => version === '1.13.0');
    const { tab } = makeTab();
    const display = vi.spyOn(tab, 'display');
    // Obsidian draws the definitions itself; update() reads them again and redraws.
    const update = vi.fn(() => {
      tab.containerEl.replaceChildren();
      for (const definition of tab.getSettingDefinitions()) {
        if ('render' in definition && definition.render) {
          definition.render(new Setting(tab.containerEl));
        }
      }
    });
    tab.update = update;
    update();
    update.mockClear();

    await saveKey(tab);

    expect(update).toHaveBeenCalledTimes(1);
    expect(display).not.toHaveBeenCalled();
    expect(tab.containerEl.textContent).toContain("Saved in Obsidian's Keychain.");
    expectKeyNotShown(tab);
  });

  it('redraws itself after the key is saved where there is no update()', async () => {
    const { tab } = makeTab();
    tab.display();
    const display = vi.spyOn(tab, 'display');
    expect(tab.containerEl.textContent).toContain('Stored in data.json, the old way.');

    await saveKey(tab);

    expect(display).not.toHaveBeenCalled();
    expect(rows(tab)).toHaveLength(5);
    expect(tab.containerEl.textContent).toContain("Saved in Obsidian's Keychain.");
    expect(mockNotice).toHaveBeenCalledWith("Saved in Obsidian's Keychain.");
    expectKeyNotShown(tab);
  });

  it.each([
    'posting',
    'notPosting',
    'noMatch',
    'noAccount',
    'noUsername',
    'offline',
    'noKey',
  ] as const)('explains the result of Check key: %s', async result => {
    const { tab, plugin } = makeTab();
    plugin.keys.checkKey.mockResolvedValue(result);
    tab.display();

    await pressCheck(tab);

    expect(plugin.keys.checkKey).toHaveBeenCalledWith('author', FAKE_KEY);
    expect(mockNotice.mock.calls).toEqual([[describeCheck(result, 'author')]]);
    expectKeyNotShown(tab);
  });

  it.each(['notPosting', 'noMatch', 'noAccount', 'noUsername', 'offline'] as const)(
    'explains why a new key was not saved: %s',
    async result => {
      const { tab, plugin } = makeTab();
      plugin.keys.enterKey.mockResolvedValue(result);
      tab.display();

      await saveKey(tab);

      expect(mockNotice.mock.calls).toEqual([[`Not saved. ${describeCheck(result, 'author')}`]]);
    },
  );

  it('asks to check the key after a change of username, without a lookup or a notice', async () => {
    const { tab, plugin } = makeTab();
    const hint = 'The username was changed';
    tab.display();

    for (const name of ['autho', 'auth', 'other']) {
      await tab.setControlValue('username', name);
      expect(tab.containerEl.textContent).toContain(hint);
    }
    expect(plugin.keys.checkKey).not.toHaveBeenCalled();
    expect(mockNotice).not.toHaveBeenCalled();

    plugin.keys.checkKey.mockResolvedValueOnce('noMatch');
    await pressCheck(tab);
    expect(tab.containerEl.textContent).toContain(hint);

    await pressCheck(tab);
    expect(plugin.keys.checkKey).toHaveBeenLastCalledWith('other', FAKE_KEY);
    expect(tab.containerEl.textContent).not.toContain(hint);

    await tab.setControlValue('username', 'author');
    expect(tab.containerEl.textContent).toContain(hint);
  });

  it.each(['key', 'username'])('keeps asking when the %s changes during the check', async what => {
    const { tab, plugin } = makeTab();
    tab.display();
    await tab.setControlValue('username', 'other');
    plugin.keys.checkKey.mockImplementation(async () => {
      if (what === 'key') plugin.keys.getKey.mockReturnValue('another-fake-key');
      else await tab.setControlValue('username', 'third');
      return 'posting';
    });

    await pressCheck(tab);

    expect(tab.containerEl.textContent).toContain('The username was changed');
  });

  it('says that the key was not saved when the username changed during the check', async () => {
    const { tab, plugin } = makeTab();
    plugin.keys.enterKey.mockResolvedValue('usernameChanged');
    tab.display();

    await saveKey(tab);

    expect(mockNotice.mock.calls).toEqual([
      ['Not saved. The username was changed during the check. Select Save again.'],
    ]);
  });

  it('does not ask for a check when the username is typed back or there is no key', async () => {
    const { tab, plugin } = makeTab();
    tab.display();
    await tab.setControlValue('username', 'autho');
    await tab.setControlValue('username', 'author');
    expect(tab.containerEl.textContent).not.toContain('The username was changed');

    plugin.settings.password = '';
    await tab.setControlValue('username', 'other');
    expect(tab.containerEl.textContent).not.toContain('The username was changed');
  });
});
