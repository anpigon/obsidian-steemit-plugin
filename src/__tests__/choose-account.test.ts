import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { request, RequestUrlParam, TFile } from 'obsidian';
import { removeAccount } from '../helpers/accounts';
import { describeCheck, publicKeyOf } from '../helpers/key-store';
import { parsePrivateKey, SignedTransaction, transactionDigest } from '../helpers/steem-crypto';
import SteemitPlugin from '../main';
import { SubmitConfirmModal } from '../ui/submit_confirm_modal';
import { addObsidianDom } from './helpers/dom';
import { randomWif } from './helpers/wif';

const mockNotice = vi.hoisted(() => vi.fn());

vi.mock('obsidian', async () => ({
  ...(await import('./helpers/obsidian-ui')).obsidianUi(mockNotice),
  Plugin: class {
    manifest = { id: 'obsidian-steemit', version: 'test' };
  },
  PluginSettingTab: class {},
  MarkdownView: class {},
  getLinkpath: (path: string) => path,
}));

addObsidianDom();

const hash = '0123456789abcdef';
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve));
};

/** The plugin with its window. `request` answers in place of a Steem node, so nothing is sent. */
async function setup({
  names = ['tester', 'second'],
  keyless = [] as string[],
  frontMatter = {} as Record<string, unknown>,
} = {}) {
  const keys = Object.fromEntries(names.map(name => [name, randomWif()]));
  const secrets = new Map(
    names.filter(name => !keyless.includes(name)).map(name => [`key-${name}`, keys[name]]),
  );
  const local = new Map<string, unknown>([
    [
      'steemit-key-markers',
      Object.fromEntries(
        names.map(name => [
          name,
          { name: `key-${name}`, publicKey: publicKeyOf(keys[name]), origin: 1 },
        ]),
      ),
    ],
  ]);
  const file = {
    data: { username: names[0], password: '', accounts: names.map(name => ({ name })) } as object,
  };
  const windows: SubmitConfirmModal[] = [];
  const note = { basename: 'note', path: 'note.md' } as TFile;
  const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
  Object.assign(plugin, {
    app: {
      secretStorage: {
        getSecret: (id: string) => secrets.get(id) ?? null,
        setSecret: (id: string, value: string) => secrets.set(id, value),
      },
      loadLocalStorage: (id: string) => local.get(id) ?? null,
      saveLocalStorage: (id: string, value: unknown) => local.set(id, value),
      vault: { read: async () => 'Body', getMarkdownFiles: () => [] },
      metadataCache: { getFileCache: () => ({ frontmatter: frontMatter }) },
      fileManager: {
        processFrontMatter: async (_file: TFile, change: (value: object) => void) =>
          change(frontMatter),
      },
    },
    loadData: async () => file.data,
    saveData: async (value: object) => void (file.data = value),
  });
  await plugin.loadSettings();

  const broadcasts: SignedTransaction[] = [];
  const node = {
    offline: false,
    keyOf: { ...keys } as Record<string, string | null>,
    role: 'posting' as 'posting' | 'active',
    beforeProps: async () => {},
  };
  const respond = async (method: string, params: unknown[]) => {
    switch (method) {
      case 'condenser_api.get_accounts': {
        if (node.offline) throw new Error('offline');
        const wif = node.keyOf[(params as string[][])[0][0]];
        const none = { key_auths: [] };
        const own = { key_auths: [[wif && publicKeyOf(wif), 1]] };
        const none4 = { owner: none, active: none, posting: none, memo_key: '' };
        return wif ? [{ ...none4, [node.role]: own }] : [];
      }
      case 'bridge.list_all_subscriptions':
        return [];
      case 'get_content':
        return { author: '' };
      case 'get_dynamic_global_properties':
        await node.beforeProps();
        return {
          head_block_number: 1,
          head_block_id: '00'.repeat(20),
          time: '2026-01-01T00:00:00',
        };
      case 'broadcast_transaction_synchronous':
        broadcasts.push(params[0] as SignedTransaction);
        return { id: 'stub', expired: false };
    }
    throw new Error(`unexpected ${method}`);
  };
  vi.mocked(request)
    .mockReset()
    .mockImplementation((async ({ body }: RequestUrlParam) => {
      const call = JSON.parse(body as string) as { method: string; params: unknown[] };
      const [method, params] =
        call.method === 'call'
          ? (call.params.slice(1) as [string, unknown[]])
          : [call.method, call.params];
      return JSON.stringify({ result: await respond(method, params) });
    }) as typeof request);

  const open = vi.spyOn(SubmitConfirmModal.prototype, 'open').mockClear();
  open.mockImplementation(function (this: SubmitConfirmModal) {
    windows.push(this);
    this.onOpen();
  });
  const el = <T extends HTMLElement>(selector: string) =>
    windows[0].contentEl.querySelector(selector) as T;
  return {
    plugin,
    keys,
    secrets,
    file,
    node,
    windows,
    broadcasts,
    frontMatter,
    open: async () => {
      await plugin.publishSteemit(note);
      await settle();
    },
    account: () => el<HTMLSelectElement>('[data-name="Account"] select'),
    text: () => windows[0].contentEl.textContent ?? '',
    button: () => el<HTMLButtonElement>('.mod-cta'),
    choose: async (name: string) => {
      const select = el<HTMLSelectElement>('[data-name="Account"] select');
      select.value = name;
      select.dispatchEvent(new Event('change'));
      await settle();
    },
    publish: async () => {
      // Notes have no tags by default, and the window requires them.
      const tags = el<HTMLInputElement>('[data-name="Tags"] input');
      tags.value = 'a';
      tags.dispatchEvent(new Event('input'));
      el<HTMLButtonElement>('.mod-cta').click();
      await settle();
    },
  };
}

/** The author and the public key that a transaction was signed with. */
function signedBy({ signatures, ...transaction }: SignedTransaction) {
  const compact = hexToBytes(signatures[0]);
  // The header byte is the recovery number plus 31.
  compact[0] -= 31;
  const key = secp256k1.recoverPublicKey(compact, transactionDigest(transaction), {
    prehash: false,
  });
  return [transaction.operations[0][1].author, key];
}
const publicBytes = (wif: string) => secp256k1.getPublicKey(parsePrivateKey(wif));
const notices = () => mockNotice.mock.calls.map(([text]) => text as string);

beforeEach(() => {
  mockNotice.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('publishing from the chosen account', () => {
  it.each([
    ['the default account', [], 'tester'],
    ['the second account', ['second'], 'second'],
    ['the first account again', ['second', 'tester'], 'tester'],
  ])('signs with the key of %s and records it', async (_case, choices, expected) => {
    const { open, choose, publish, broadcasts, keys, frontMatter } = await setup();
    await open();
    for (const name of choices) await choose(name);
    await publish();
    expect(broadcasts.map(signedBy)).toEqual([[expected, publicBytes(keys[expected])]]);
    const { permlink } = broadcasts[0].operations[0][1];
    expect(frontMatter).toMatchObject({
      permlink,
      url: `https://steemit.com/@${expected}/${permlink}`,
      'steemit-record': expect.stringMatching(new RegExp(`^${expected}/${permlink}#`)) as string,
    });
  });

  it('starts with the account of the note, and moves the note to the account that publishes', async () => {
    const frontMatter = {
      permlink: 'p',
      url: 'https://steemit.com/@second/p',
      'steemit-record': `second/p#${hash}`,
    };
    const window = await setup({ frontMatter });
    await window.open();
    expect(window.account().value).toBe('second');
    await window.choose('tester');
    expect(window.button().textContent).toBe('Publish anyway');
    expect(window.text()).toContain('The post of "second" stays as it is.');
    await window.publish();
    expect(window.broadcasts.map(signedBy)).toEqual([['tester', publicBytes(window.keys.tester)]]);
    expect(frontMatter.url).toBe('https://steemit.com/@tester/p');
    expect(frontMatter['steemit-record']).toMatch(/^tester\/p#/);
  });

  it('sends once for a double click', async () => {
    const { open, publish, button, broadcasts } = await setup();
    await open();
    const first = publish();
    button().click();
    await first;
    expect(broadcasts).toHaveLength(1);
  });
});

describe('an account of the note that cannot publish', () => {
  const ofSecond = () => ({ permlink: 'p', 'steemit-record': `second/p#${hash}` });

  it('is shown when it is not listed, also with one listed account', async () => {
    const { open, account, button, text, broadcasts, publish } = await setup({
      names: ['tester'],
      frontMatter: ofSecond(),
    });
    await open();
    expect(account().value).toBe('second');
    expect(text()).toContain('"second", which is not in the plugin settings');
    expect(button().disabled).toBe(true);
    await publish();
    expect(broadcasts).toEqual([]);
    expect(notices()).toEqual([]);
  });

  it('is shown when it has no key on this device', async () => {
    const window = await setup({ keyless: ['second'], frontMatter: ofSecond() });
    await window.open();
    expect(window.account().value).toBe('second');
    expect(window.text()).toContain(describeCheck('noKey', 'second'));
    expect(window.button().disabled).toBe(true);
    await window.choose('tester');
    expect(window.button().disabled).toBe(false);
  });

  it.each([
    ['noMatch', { keyOf: { second: randomWif() } }],
    ['notPosting', { role: 'active' as const }],
    ['noAccount', { keyOf: { second: null } }],
  ] as const)('is shown when Steem refuses its key: %s', async (result, answer) => {
    const window = await setup({ frontMatter: ofSecond() });
    Object.assign(window.node, answer);
    await window.open();
    expect(window.text()).toContain(describeCheck(result, 'second'));
    expect(window.button().disabled).toBe(true);
    expect(notices()).toEqual([]);
  });

  it('can publish when Steem could not be reached for the check', async () => {
    const window = await setup({ frontMatter: ofSecond() });
    window.node.offline = true;
    await window.open();
    expect(window.text()).toContain(`${describeCheck('offline', 'second')} You can still publish.`);
    await window.publish();
    expect(window.broadcasts.map(signedBy)).toEqual([['second', publicBytes(window.keys.second)]]);
  });
});

describe('settings that change while the window is open', () => {
  type Window = Awaited<ReturnType<typeof setup>>;
  const changes: [string, (window: Window) => Promise<unknown>][] = [
    ['is removed', ({ plugin }) => plugin.changeAccounts(s => removeAccount(s, 'second', true))],
    [
      'is removed on another device',
      ({ plugin, file }) => {
        file.data = {
          username: 'tester',
          accounts: [{ name: 'tester' }],
          removedAccounts: ['second'],
        };
        return plugin.loadSettings();
      },
    ],
    [
      'gets another key',
      async ({ plugin, node }) => {
        const key = randomWif();
        node.keyOf.second = key;
        expect(await plugin.keys.enterKey(key, 'second')).toBe('saved');
      },
    ],
    ['has its secret replaced', async ({ secrets }) => secrets.set('key-second', randomWif())],
  ];

  it.each(changes)('nothing is sent when the account %s', async (_case, change) => {
    const window = await setup();
    await window.open();
    await window.choose('second');
    expect(window.button().disabled).toBe(false);
    await change(window);
    await window.publish();
    expect(window.broadcasts).toEqual([]);
    expect(notices()).toContainEqual(expect.stringContaining('Nothing was sent'));
    expect(window.account().value).toBe('second');
  });

  it.each(changes)(
    'nothing is signed when the account %s at the last moment',
    async (_c, change) => {
      const window = await setup();
      await window.open();
      await window.choose('second');
      window.node.beforeProps = async () => void (await change(window));
      await window.publish();
      expect(window.broadcasts).toEqual([]);
      expect(notices()).toContainEqual(expect.stringContaining('The post was not sent'));
      expect(window.frontMatter).toEqual({});
    },
  );

  it('still publishes when only the default account changes', async () => {
    const window = await setup();
    await window.open();
    await window.plugin.changeAccounts(() => ({ username: 'second' }));
    await window.publish();
    expect(window.broadcasts.map(signedBy)).toEqual([['tester', publicBytes(window.keys.tester)]]);
  });
});

describe('a note that changes while the window is open', () => {
  const record = (author: string, end = 'f') => `${author}/p#0123456789abcde${end}`;
  const url = 'https://steemit.com/@second/p';

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ['was published from another account', {}, { 'steemit-record': record('second') }],
    [
      'moved to another account',
      { 'steemit-record': record('tester') },
      { 'steemit-record': record('second') },
    ],
    [
      'was published again from the same account',
      { 'steemit-record': record('tester') },
      { 'steemit-record': record('tester', '0') },
    ],
    ['lost its record', { 'steemit-record': record('tester') }, { 'steemit-record': undefined }],
    ['got the url of another account', {}, { url }],
  ])('sends nothing when it %s', async (_case, before, after) => {
    const frontMatter: Record<string, unknown> = { permlink: 'p', ...before };
    const window = await setup({ frontMatter });
    await window.open();
    Object.assign(frontMatter, after);
    const synced = { ...frontMatter };
    await window.publish();
    expect(window.broadcasts).toEqual([]);
    expect(frontMatter).toEqual(synced);
    expect(notices()).toEqual([expect.stringContaining('Close the window and run the command')]);
  });

  it('still publishes when only other properties changed', async () => {
    const frontMatter = { permlink: 'p', 'steemit-record': record('second') };
    const window = await setup({ frontMatter });
    await window.open();
    Object.assign(frontMatter, { aliases: ['x'] });
    await window.publish();
    expect(window.broadcasts.map(signedBy)).toEqual([['second', publicBytes(window.keys.second)]]);
  });
});

describe('one account', () => {
  it('opens a window without a choice, and signs with the key from the Keychain', async () => {
    const { open, account, text, publish, broadcasts, keys } = await setup({ names: ['tester'] });
    await open();
    expect(account()).toBeNull();
    expect(text()).toContain('tester');
    await publish();
    expect(broadcasts.map(signedBy)).toEqual([['tester', publicBytes(keys.tester)]]);
  });

  it('gives a notice instead of the window when there is no key', async () => {
    const { open, windows } = await setup({ names: ['tester'], keyless: ['tester'] });
    await open();
    expect(windows).toEqual([]);
    expect(notices()).toEqual([`Steemit: ${describeCheck('noKey', 'tester')}`]);
  });

  it.each([{}, { permlink: 'p', 'steemit-record': `former/p#${hash}` }])(
    'gives a notice when there is no account at all: %j',
    async frontMatter => {
      const { open, windows } = await setup({ names: [], frontMatter });
      await open();
      expect(windows).toEqual([]);
      expect(notices()).toEqual([`Steemit: ${describeCheck('noUsername', '')}`]);
    },
  );
});
