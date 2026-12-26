import { type App, Setting } from 'obsidian';
import { describeCheck, type EnterResult, type KeyCheck } from '../helpers/key-store';
import SteemitPlugin from '../main';
import { withAccounts } from '../helpers/accounts';
import { DEFAULT_SETTINGS, SteemitSettingTab } from '../settings';
import { RewardType, SteemitPluginSettings } from '../types';
import { addObsidianDom } from './helpers/dom';

addObsidianDom();

const mockNotice = vi.fn();
const mockRequireApiVersion = vi.fn();
const openModals: HTMLElement[] = [];

// The obsidian package ships types only, so the parts the settings tab draws with are stubbed here.
vi.mock('obsidian', () => {
  const add = <T extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: T) =>
    parent.appendChild(document.createElement(tag));

  class Setting {
    private readonly nameEl: HTMLElement;
    private readonly descEl: HTMLElement;
    private readonly controlEl: HTMLElement;

    readonly settingEl: HTMLElement;

    constructor(containerEl: HTMLElement) {
      const settingEl = Object.assign(add(containerEl, 'div'), {
        toggle(this: HTMLElement, show: boolean) {
          this.hidden = !show;
        },
      });
      this.settingEl = settingEl;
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
        buttonEl,
      };
      build(button);
      return this;
    }

    addExtraButton(build: (button: unknown) => void) {
      const buttonEl = add(this.controlEl, 'button');
      const button = {
        setIcon: () => button,
        setTooltip: (value: string) => ((buttonEl.ariaLabel = value), button),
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
      hide() {}
    },
    Plugin: class {},
    Modal: class {
      titleEl = document.createElement('h2');
      contentEl = document.createElement('div');
      onOpen() {}
      open() {
        openModals.push(this.contentEl);
        this.onOpen();
      }
      close() {}
    },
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

function makeTab(data: Partial<SteemitPluginSettings> = {}) {
  const inKeychain = new Set<string>();
  /** Accounts that use the same secret as every other one. */
  const sharing: string[] = [];
  const plugin = {
    settings: withAccounts<SteemitPluginSettings>({
      ...DEFAULT_SETTINGS,
      username: 'author',
      password: 'old-stored-value',
      secretName: 'my-secret',
      ...data,
    }),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    changeAccounts: vi.fn(async (change: (current: object) => object) => {
      Object.assign(plugin.settings, change(plugin.settings));
    }),
    keys: {
      inKeychain: (name: string) => inKeychain.has(name),
      inDataFile: (name: string) =>
        !!plugin.settings.password &&
        name === (plugin.settings.passwordAccount ?? plugin.settings.username),
      secretOf: (name: string) =>
        inKeychain.has(name) ? { name: `secret-${name}`, usedBy: sharing } : null,
      getKey: vi.fn((_name: string) => FAKE_KEY),
      findKey: vi.fn(async (name: string) => plugin.keys.getKey(name)),
      enterKey: vi.fn(async (_key: string, name: string): Promise<EnterResult> => {
        inKeychain.add(name);
        return 'saved';
      }),
      checkKey: vi.fn(async (_name: string, _key: string): Promise<KeyCheck> => 'posting'),
    },
  };
  const tab = new SteemitSettingTab({} as App, plugin as unknown as SteemitPlugin);
  return { tab, plugin, inKeychain, sharing };
}

const settle = () => new Promise(resolve => setTimeout(resolve));

/** Types into the box of a row, and leaves it. */
async function type(tab: SteemitSettingTab, placeholder: string, value: string, leave = true) {
  const input = tab.containerEl.querySelector<HTMLInputElement>(`[placeholder="${placeholder}"]`);
  if (!input) throw new Error('No such box.');
  input.value = value;
  input.dispatchEvent(new Event('input'));
  if (leave) input.dispatchEvent(new Event('change'));
  await settle();
}
const typeUsername = (tab: SteemitSettingTab, value: string, leave?: boolean) =>
  type(tab, 'Your username', value, leave);

async function press(parent: HTMLElement | undefined, label: string) {
  const button = Array.from(parent?.querySelectorAll('button') ?? []).find(
    ({ textContent, ariaLabel }) => textContent === label || ariaLabel === label,
  );
  if (!button) throw new Error(`No button ${label}.`);
  button.click();
  await settle();
}
const row = (tab: SteemitSettingTab, name: string) =>
  Array.from(tab.containerEl.children).find(
    el => el.querySelector('.name')?.textContent === name,
  ) as HTMLElement | undefined;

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
  await press(input.closest<HTMLElement>('div')?.parentElement ?? undefined, 'Save');
}

const pressCheck = (tab: SteemitSettingTab) => press(tab.containerEl, 'Check key');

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
      'Add another account',
      'Default category (optional)',
      'Default tags (optional)',
      'Default rewards',
    ]);
    const boxes: Record<string, string> = {
      Username: 'Your username',
      'Posting key': 'New posting key',
      'Add another account': 'Username',
    };
    expect(rows(tab)).toEqual(
      definitions.map(d => ({
        name: d.name,
        desc: d.desc,
        placeholder: boxes[d.name] ?? d.control?.placeholder,
        options: Object.entries(d.control?.options ?? {}),
      })),
    );
    expect(definitions[5].control?.options).toEqual({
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

  it.each(['password', 'secretName', 'username', 'accounts'])('never writes %s', async key => {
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
    expect(rows(tab)).toHaveLength(6);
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

  it('asks to check an old key after a change of username, without a lookup or a notice', async () => {
    const { tab, plugin } = makeTab();
    const hint = 'The username was changed';
    tab.display();
    expect(tab.containerEl.textContent).not.toContain(hint);

    await typeUsername(tab, 'other');
    expect(tab.containerEl.textContent).toContain(hint);
    expect(plugin.keys.checkKey).not.toHaveBeenCalled();
    expect(mockNotice).not.toHaveBeenCalled();

    plugin.keys.checkKey.mockResolvedValueOnce('noMatch');
    await pressCheck(tab);
    expect(tab.containerEl.textContent).toContain(hint);

    await pressCheck(tab);
    expect(plugin.keys.checkKey).toHaveBeenLastCalledWith('other', FAKE_KEY);
    expect(tab.containerEl.textContent).not.toContain(hint);
  });

  it('keeps asking when the key changes during the check', async () => {
    const { tab, plugin } = makeTab();
    tab.display();
    await typeUsername(tab, 'other');
    plugin.keys.checkKey.mockImplementation(async () => {
      plugin.keys.getKey.mockReturnValue('another-fake-key');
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
      ['Not saved. The account was changed or removed during the check. Select Save again.'],
    ]);
  });

  describe('the username of one account', () => {
    it('is saved when the box is left, not on every letter', async () => {
      const { tab, plugin } = makeTab();
      tab.display();
      await typeUsername(tab, 'oth', false);
      expect(plugin.changeAccounts).not.toHaveBeenCalled();
      await typeUsername(tab, ' @Other ');
      expect(plugin.settings).toMatchObject({
        username: 'other',
        accounts: [{ name: 'other' }],
        removedAccounts: ['author'],
      });
      expect(rows(tab)).toHaveLength(6);
    });

    it('is saved before the key that is saved right after it', async () => {
      const { tab, plugin } = makeTab({ username: '', password: '' });
      tab.display();
      await typeUsername(tab, 'other', false);
      await saveKey(tab);
      expect(plugin.keys.enterKey).toHaveBeenCalledWith(FAKE_KEY, 'other');
      expect(plugin.settings.username).toBe('other');
    });

    it('is saved when the settings are closed', async () => {
      const { tab, plugin } = makeTab();
      tab.display();
      await typeUsername(tab, 'other', false);
      tab.hide();
      await settle();
      expect(plugin.settings.username).toBe('other');
    });

    it.each(['a b', 'ab', ''])('is refused when it is "%s", and no key is saved', async name => {
      const { tab, plugin } = makeTab();
      tab.display();
      await typeUsername(tab, name);
      await saveKey(tab);
      expect(plugin.keys.enterKey).not.toHaveBeenCalled();
      expect(plugin.settings.username).toBe('author');
      expect(mockNotice.mock.calls).toEqual([[expect.stringContaining('Not saved. ')]]);
    });

    it.each(['a b', ''])('can be removed when "%s" was refused', async name => {
      const { tab, plugin } = makeTab();
      tab.display();
      await typeUsername(tab, name);
      await press(tab.containerEl, 'Remove');
      await press(openModals.at(-1), 'Remove');
      expect(plugin.settings).toMatchObject({ username: '', removedAccounts: ['author'] });
    });

    it('is removed under the name that was being saved', async () => {
      const { tab, plugin } = makeTab();
      tab.display();
      const change = plugin.changeAccounts.getMockImplementation();
      let write = () => {};
      plugin.changeAccounts.mockImplementationOnce(async patch => {
        await new Promise<void>(resolve => (write = resolve));
        await change?.(patch);
      });
      const before = openModals.length;
      await typeUsername(tab, 'other');
      await press(tab.containerEl, 'Remove');
      expect(openModals).toHaveLength(before);
      write();
      await settle();
      await press(openModals.at(-1), 'Remove');
      expect(plugin.settings).toMatchObject({
        username: '',
        removedAccounts: ['author', 'other'],
      });
    });

    it.each(['Save', 'Check key', 'Add', 'close'])(
      'tells a failed save from a wrong name: %s',
      async action => {
        const { tab, plugin } = makeTab();
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        tab.display();
        plugin.changeAccounts.mockRejectedValue(new Error('disk'));
        await typeUsername(tab, 'other');
        expect(row(tab, 'Username')?.textContent).toContain('Saving "other" failed. Try again.');
        mockNotice.mockClear();
        if (action === 'close') tab.hide();
        else await press(tab.containerEl, action);
        await settle();
        const last = mockNotice.mock.calls.at(-1)?.[0] as string;
        expect(last).toMatch(/^(Username not|Not) (saved|checked|added)\. Saving "other" failed/);
        expect(plugin.keys.enterKey).not.toHaveBeenCalled();
        expect(plugin.settings.username).toBe('author');
        error.mockRestore();
      },
    );

    it('says where the key of the former username is', async () => {
      const { tab, inKeychain } = makeTab();
      inKeychain.add('author');
      tab.display();
      await typeUsername(tab, 'other');
      expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('"secret-author"'));
      expect(row(tab, 'Posting key')?.textContent).toContain('No key on this device.');
    });
  });

  describe('the row that adds an account', () => {
    const none = { username: '', password: '' };

    it('appears after the first username, without a redraw', async () => {
      const { tab } = makeTab(none);
      tab.display();
      const keyBox = tab.containerEl.querySelector('input[type="password"]');
      expect(row(tab, 'Add another account')?.hidden).toBe(true);

      await typeUsername(tab, 'first');

      expect(row(tab, 'Add another account')?.hidden).toBe(false);
      expect(tab.containerEl.querySelector('input[type="password"]')).toBe(keyBox);
    });

    it('is left to Obsidian on 1.13.0 and later', async () => {
      mockRequireApiVersion.mockReturnValue(true);
      const { tab } = makeTab(none);
      const visible = () => {
        const definition = tab
          .getSettingDefinitions()
          .find(({ name }) => name === 'Add another account');
        return definition?.visible?.();
      };
      tab.refreshDomState = vi.fn();
      tab.display();
      expect(visible()).toBe(false);

      await typeUsername(tab, 'first');

      expect(visible()).toBe(true);
      expect(tab.refreshDomState).toHaveBeenCalled();
    });
  });

  describe('several accounts', () => {
    const two = { password: '', accounts: [{ name: 'author' }, { name: 'second' }] };

    it('adds one by name', async () => {
      const { tab, plugin } = makeTab();
      tab.display();
      await type(tab, 'Username', ' @Second ');
      await press(tab.containerEl, 'Add');
      expect(plugin.settings.accounts).toMatchObject([{ name: 'author' }, { name: 'second' }]);
      expect(plugin.settings.username).toBe('author');
      expect(rows(tab).map(({ name }) => name)).toEqual([
        'Accounts',
        'author',
        'second',
        'Add another account',
        'Default category (optional)',
        'Default tags (optional)',
        'Default rewards',
      ]);
      expect(row(tab, 'author')?.textContent).toContain('Default account.');
      expect(row(tab, 'second')?.textContent).toContain('No key on this device.');
    });

    it.each([
      ['Author', 'already in the list'],
      ['a_b', 'is not a Steem username'],
      ['', 'Enter the username'],
    ])('refuses "%s"', async (name, message) => {
      const { tab, plugin } = makeTab();
      tab.display();
      await type(tab, 'Username', name);
      await press(tab.containerEl, 'Add');
      expect(plugin.changeAccounts).not.toHaveBeenCalled();
      expect(mockNotice.mock.calls).toEqual([[expect.stringContaining(message)]]);
    });

    it('saves and checks the key of the account in the row', async () => {
      const { tab, plugin } = makeTab(two);
      tab.display();
      await press(row(tab, 'second'), 'Check key');
      expect(plugin.keys.checkKey).toHaveBeenCalledWith('second', FAKE_KEY);

      const input = row(tab, 'second')?.querySelector('input');
      if (input) input.value = FAKE_KEY;
      input?.dispatchEvent(new Event('input'));
      await press(row(tab, 'second'), 'Save');
      expect(plugin.keys.enterKey).toHaveBeenCalledWith(FAKE_KEY, 'second');
      expect(row(tab, 'second')?.textContent).toContain("Saved in Obsidian's Keychain.");
      expect(row(tab, 'author')?.textContent).toContain('No key on this device.');
      expectKeyNotShown(tab);
    });

    it('sets another default account', async () => {
      const { tab, plugin } = makeTab(two);
      tab.display();
      await press(row(tab, 'second'), 'Set as default');
      expect(plugin.settings.username).toBe('second');
      expect(row(tab, 'second')?.textContent).toContain('Default account.');
      expect(row(tab, 'author')?.textContent).toContain('Set as default');
    });

    it('asks before it removes an account, and names the secret', async () => {
      const { tab, plugin, inKeychain } = makeTab(two);
      inKeychain.add('author');
      tab.display();
      await press(row(tab, 'author'), 'Remove author');
      const modal = openModals.at(-1);
      expect(modal?.textContent).toContain('remove "secret-author"');
      expect(modal?.textContent).toContain('"second" becomes the default account.');
      await press(modal, 'Cancel');
      expect(plugin.settings.accounts).toHaveLength(2);

      await press(modal, 'Remove');
      expect(plugin.settings).toMatchObject({ username: 'second', accounts: [{ name: 'second' }] });
      expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('"secret-author"'));
      // One account is left, so the page is the simple one again.
      expect(rows(tab)[0].name).toBe('Username');
    });

    it('describes the key as it is, also when it changes while the dialog is open', async () => {
      const { tab, plugin, inKeychain, sharing } = makeTab({ ...two, password: 'old' });
      tab.display();
      let finish: (result: EnterResult) => void = () => undefined;
      plugin.keys.enterKey.mockReturnValueOnce(new Promise(resolve => (finish = resolve)));
      await press(row(tab, 'author'), 'Save');
      await press(row(tab, 'author'), 'Remove author');
      const modal = openModals.at(-1);
      expect(modal?.textContent).not.toContain('secret-author');

      inKeychain.add('author');
      finish('saved');
      await settle();
      expect(modal?.textContent).toContain('remove "secret-author"');

      // Found for another account as well, without a sign of it in the dialog.
      sharing.push('second');
      mockNotice.mockClear();
      await press(modal, 'Remove');
      expect(mockNotice.mock.calls).toEqual([
        [expect.stringMatching(/"secret-author"\. Keep it there, because "second" uses it too/)],
      ]);
    });

    it('knows at the time of the removal that the key is in the Keychain', async () => {
      const { tab, plugin, inKeychain } = makeTab();
      tab.display();
      await press(tab.containerEl, 'Remove');
      inKeychain.add('author');
      await press(openModals.at(-1), 'Remove');
      expect(plugin.settings).toMatchObject({ username: '', passwordAccount: 'author' });
      expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('"secret-author"'));
    });

    it('can remove the only account', async () => {
      const { tab, plugin } = makeTab({ password: '' });
      tab.display();
      await press(tab.containerEl, 'Remove');
      expect(openModals.at(-1)?.textContent).toContain('There is no default account after this');
      await press(openModals.at(-1), 'Remove');
      expect(plugin.settings).toMatchObject({ username: '', accounts: [] });
      expect(row(tab, 'Username')).toBeDefined();
      expect(row(tab, 'Add another account')?.hidden).toBe(true);
    });

    it('lists the accounts when an older version cleared the username', () => {
      const { tab } = makeTab({ username: '', accounts: [{ name: 'author' }] });
      tab.display();
      expect(row(tab, 'author')?.textContent).toContain('Set as default');
    });
  });
});
