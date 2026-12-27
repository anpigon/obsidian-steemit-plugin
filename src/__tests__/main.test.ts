import { MarkdownView, TFile } from 'obsidian';
import { addAccount, removeAccount } from '../helpers/accounts';
import { Authorities, describeCheck, publicKeyOf } from '../helpers/key-store';
import { Publisher } from '../helpers/publisher';
import { postRecord, SteemitClient, SteemitContent } from '../helpers/steemit-client';
import SteemitPlugin from '../main';
import { DEFAULT_SETTINGS } from '../settings';
import { RewardType } from '../types';
import { SubmitConfirmModal } from '../ui/submit_confirm_modal';
import { addObsidianDom } from './helpers/dom';
import { randomWif } from './helpers/wif';

const mockNotice = vi.fn();

// The obsidian package ships types only, so the runtime parts are stubbed here.
vi.mock('obsidian', () => ({
  Plugin: class {
    manifest = { id: 'obsidian-steemit', version: 'test' };
  },
  PluginSettingTab: class {},
  Modal: class {},
  Setting: class {},
  AbstractInputSuggest: class {},
  MarkdownView: class {},
  Notice: class {
    constructor(message: string | DocumentFragment, duration?: number) {
      if (typeof message === 'string') mockNotice(message);
      else mockNotice(message.textContent, message, duration);
    }
  },
  stringifyYaml: (value: unknown) => `${JSON.stringify(value)}\n`,
  getLinkpath: (path: string) => path,
  request: vi.fn(),
}));

addObsidianDom();

const post = {
  author: 'author',
  category: 'kr',
  title: 'Title',
  permlink: 'my-post',
  body: 'Imported body',
  json_metadata: '{"tags":["kr"]}',
};
/** Local storage of a device that stored this key for the account. */
function markerFor(account: string, wif: string, name: string) {
  const markers = { [account]: { name, publicKey: publicKeyOf(wif), origin: 1 } };
  return (id: string) => (id === 'steemit-key-markers' ? markers : null);
}

const missingPost = {
  author: '',
  category: '',
  title: '',
  permlink: '',
  body: '',
  json_metadata: '',
};

async function importFrom(
  url: string,
  response: typeof post,
  username = 'tester',
  others: string[] = [],
  record?: string,
) {
  const getPost = vi.spyOn(SteemitClient.prototype, 'getPost').mockResolvedValue(response);
  const original = `---\nurl: ${url}\n---\nMy note`;
  const setValue = vi.fn();
  const view = {
    file: {} as TFile,
    getMode: () => 'source',
    editor: { getValue: () => original, setValue },
  };
  const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
  Object.assign(plugin, {
    app: {
      metadataCache: {
        getFileCache: () => ({ frontmatter: { url, ...(record && { 'steemit-record': record }) } }),
      },
    },
    settings: { username, accounts: others.map(name => ({ name })) },
  });
  await plugin.scrapSteemit(view as unknown as MarkdownView, view.file);
  return { getPost, setValue };
}

describe('Import from URL', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockNotice.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each(['https://steemit.com/kr/@author/my-post', 'https://steemit.com/@author/my-post'])(
    'imports %s',
    async url => {
      const { getPost, setValue } = await importFrom(url, post);
      expect(getPost).toHaveBeenCalledWith('author', 'my-post');
      expect(setValue).toHaveBeenCalledWith(expect.stringContaining('Imported body'));
    },
  );

  it.each([
    ['renews the record for a post of the user', 'author', true],
    ['ignores spaces around the username', ' author ', true],
    ['renews the record for a post of another listed account', 'tester', true, ['author']],
    ['writes no record for a post of someone else', 'tester', false],
  ])('%s', async (_case, username, expected, others?: string[]) => {
    const url = 'https://steemit.com/@author/my-post';
    const { setValue } = await importFrom(url, post, username, others);
    const content = setValue.mock.calls[0][0] as string;
    expect(content.includes(postRecord(post))).toBe(expected);
  });

  it.each([
    ['removes the old record for a post of someone else', ['second'], undefined],
    ['replaces the old record for a post of a listed account', ['author'], postRecord(post)],
  ])('%s', async (_case, others, expected) => {
    const url = 'https://steemit.com/@author/my-post';
    const old = 'second/other#0123456789abcdef';
    const { setValue } = await importFrom(url, post, 'tester', others, old);
    const [, yaml] = (setValue.mock.calls[0][0] as string).split('---\n');
    const properties = JSON.parse(yaml) as Record<string, unknown>;
    expect(properties).toMatchObject({ url, permlink: 'my-post' });
    expect(properties['steemit-record']).toBe(expected);
  });

  it('writes the properties of the note, then those of the post, then its text', async () => {
    const url = 'https://steemit.com/kr/@author/my-post';
    const old = 'second/other#0123456789abcdef';
    const { setValue } = await importFrom(url, post, 'author', [], old);
    const properties = {
      url,
      'steemit-record': postRecord(post),
      category: 'kr',
      title: 'Title',
      permlink: 'my-post',
      tags: ['kr'],
    };
    expect(setValue).toHaveBeenCalledWith(`---\n${JSON.stringify(properties)}\n---\nImported body`);
  });

  it.each(['not JSON', 'null', '{"tags":{"a":1}}', '{"tags":true}', '{"tags":null}'])(
    'imports a post with the metadata %s',
    async json_metadata => {
      const url = 'https://steemit.com/@author/my-post';
      const { setValue } = await importFrom(url, { ...post, json_metadata });
      const [, yaml] = (setValue.mock.calls[0][0] as string).split('---\n');
      expect(JSON.parse(yaml)).not.toHaveProperty('tags');
    },
  );

  it('keeps tags that are a single number', async () => {
    const url = 'https://steemit.com/@author/my-post';
    const { setValue } = await importFrom(url, { ...post, json_metadata: '{"tags":5}' });
    const [, yaml] = (setValue.mock.calls[0][0] as string).split('---\n');
    expect(JSON.parse(yaml)).toHaveProperty('tags', 5);
  });

  it('leaves the note unchanged when the post does not exist', async () => {
    const { setValue } = await importFrom('https://steemit.com/@author/nothing', missingPost);
    expect(setValue).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Post not found'));
  });

  it('leaves the note unchanged when the URL cannot be read', async () => {
    const { getPost, setValue } = await importFrom('https://steemit.com/author', post);
    expect(getPost).not.toHaveBeenCalled();
    expect(setValue).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Could not read'));
  });
});

describe('Publishing', () => {
  const note = { category: 'kr', permlink: 'p', title: 't', body: 'b', tags: 'a' };

  const notices = () => mockNotice.mock.calls.map(([text]) => text as string);

  async function finish(
    frontMatter: Record<string, unknown> | Error,
    existing?: SteemitContent,
    published = note,
  ) {
    const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
    const processFrontMatter = async (_file: TFile, change: (value: object) => void) => {
      if (frontMatter instanceof Error) throw frontMatter;
      change(frontMatter);
    };
    Object.assign(plugin, { app: { fileManager: { processFrontMatter } } });
    const client = new SteemitClient('tester');
    const publishPost = vi
      .spyOn(client, 'publishPost')
      .mockResolvedValue({ id: 'stub', block_num: 1, trx_num: 1, expired: false });
    const options = { rewardType: RewardType.DEFAULT };
    mockNotice.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await plugin.publishAndUpdate(client, published, options, {} as TFile, existing);
    expect(publishPost.mock.calls).toEqual([[published, options, existing]]);
    return client;
  }

  it('records in the note what was published', async () => {
    const frontMatter: Record<string, unknown> = {};
    const client = await finish(frontMatter);
    expect(frontMatter['steemit-record']).toBe(postRecord(client.createCommentOperation(note)));
    expect(notices()).toEqual(['Post published successfully! Open post']);
    const link = (mockNotice.mock.calls[0][1] as DocumentFragment).querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://steemit.com/@tester/p');
    expect(frontMatter.url).toBe('https://steemit.com/@tester/p');
  });

  it('says that an existing post was updated', async () => {
    await finish({}, { ...post, author: 'tester', permlink: 'p' });
    expect(notices()).toEqual(['Post updated successfully! Open post']);
  });

  it.each([
    ['https://example.com/@tester/other', 1],
    ['https://steemit.com/kr/@tester/p', 1],
    ['https://steemit.com/@tester/other', 2],
  ])('keeps the url %s', async (url, count) => {
    const frontMatter = { url };
    await finish(frontMatter);
    expect(frontMatter.url).toBe(url);
    expect(notices()).toHaveLength(count);
  });

  const hash = '0123456789abcdef';

  it.each([
    ['https://steemit.com/@tester/old', `tester/old#${hash}`],
    ['https://steemit.com/kr/@tester/old', `tester/old#${hash}`],
    ['https://steemit.com/@former/p', `former/p#${hash}`],
  ])('moves the url %s along with the post', async (url, record) => {
    const frontMatter: Record<string, unknown> = { url, 'steemit-record': record };
    const client = await finish(frontMatter);
    expect(frontMatter.url).toBe('https://steemit.com/@tester/p');
    expect(frontMatter['steemit-record']).toBe(postRecord(client.createCommentOperation(note)));
    expect(notices()).toEqual(['Post published successfully! Open post']);
  });

  it.each([
    ['of another post', 'https://steemit.com/@tester/other', `tester/old#${hash}`, 2],
    ['with a longer permlink', 'https://steemit.com/@tester/old-2', `tester/old#${hash}`, 2],
    ['with a shorter permlink', 'https://steemit.com/@tester/old', `tester/old-2#${hash}`, 2],
    ['of another account', 'https://steemit.com/@tester/old', `former/old#${hash}`, 2],
    ['without a record', 'https://steemit.com/@tester/old', undefined, 2],
    ['with a cut record', 'https://steemit.com/@tester/old', 'tester/old', 2],
    ['with a wrong hash', 'https://steemit.com/@tester/old', 'tester/old#x', 2],
    ['with a record that is a list', 'https://steemit.com/@tester/old', [`tester/old#${hash}`], 2],
    ['of another site', 'https://example.com/@tester/old', `tester/old#${hash}`, 1],
    ['that is a list', ['https://steemit.com/@tester/old'], `tester/old#${hash}`, 1],
    ['that is a number', 5, `tester/old#${hash}`, 1],
    ['of this post', 'https://steemit.com/kr/@tester/p', `tester/p#${hash}`, 1],
  ])('keeps a url %s', async (_case, url, record, count) => {
    const frontMatter = { url, 'steemit-record': record };
    await finish(frontMatter);
    expect(frontMatter.url).toEqual(url);
    expect(notices()).toHaveLength(count);
    if (count === 2) expect(notices()[1]).toContain('url property was kept');
  });

  it('leaves the url alone when the new address is not valid', async () => {
    const url = 'https://steemit.com/@tester/old';
    const frontMatter = { url, 'steemit-record': `tester/old#${hash}` };
    await finish(frontMatter, undefined, { ...note, permlink: 'Not valid' });
    expect(frontMatter.url).toBe(url);
    expect(notices()).toHaveLength(1);
  });

  it('tells apart a post that was published from a note that was not updated', async () => {
    await finish(new Error('locked'));
    expect(notices()).toEqual([
      'Post published successfully! Open post',
      expect.stringContaining('properties could not be updated'),
    ]);
    const [text, message, duration] = mockNotice.mock.calls[1] as [
      string,
      DocumentFragment,
      number,
    ];
    expect(text).toContain('published as "tester"');
    const link = message.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://steemit.com/@tester/p');
    // Until it is clicked.
    expect(duration).toBe(0);
  });

  describe('one at a time per note', () => {
    const busy = 'This note is still being published. Try again when that is done.';
    const options = { rewardType: RewardType.DEFAULT };
    const sent = { id: 'stub', block_num: 1, trx_num: 1, expired: false };

    function setup() {
      const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
      const saved = new Map<TFile, Record<string, unknown>>();
      const processFrontMatter = vi.fn(async (file: TFile, change: (value: object) => void) => {
        const frontMatter = saved.get(file) ?? {};
        change(frontMatter);
        saved.set(file, frontMatter);
      });
      Object.assign(plugin, { app: { fileManager: { processFrontMatter } } });
      const client = new SteemitClient('tester');
      const publishPost = vi.spyOn(client, 'publishPost').mockResolvedValue(sent);
      const publish = (file: TFile, permlink: string) =>
        plugin.publishAndUpdate(client, { ...note, permlink }, options, file);
      mockNotice.mockClear();
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      return { plugin, saved, processFrontMatter, publishPost, publish };
    }

    it('refuses the same note while the request is pending, but not another one', async () => {
      const { plugin, saved, publishPost, publish } = setup();
      const [file, other] = [{} as TFile, {} as TFile];
      let answer = (_value: typeof sent) => {};
      publishPost.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
      const getKey = vi.spyOn(plugin.keys, 'getKey');

      const first = publish(file, 'first');
      await publish(file, 'second');
      await plugin.publishSteemit(file);
      expect(notices()).toEqual([busy, busy]);
      expect(getKey).not.toHaveBeenCalled();

      await publish(other, 'other');
      expect(saved.get(other)?.permlink).toBe('other');

      answer(sent);
      await first;
      expect(publishPost.mock.calls.map(([{ permlink }]) => permlink)).toEqual(['first', 'other']);
      expect(saved.get(file)).toMatchObject({
        permlink: 'first',
        url: 'https://steemit.com/@tester/first',
        'steemit-record': expect.stringMatching(/^tester\/first#/) as string,
      });
    });

    it('refuses the same note until its properties are saved', async () => {
      const { processFrontMatter, publishPost, publish } = setup();
      const file = {} as TFile;
      let finishSaving = () => {};
      processFrontMatter.mockReturnValueOnce(new Promise(resolve => (finishSaving = resolve)));
      const first = publish(file, 'first');
      await vi.waitFor(() => expect(processFrontMatter).toHaveBeenCalled());
      await publish(file, 'second');
      expect(notices()).toContain(busy);
      expect(publishPost).toHaveBeenCalledTimes(1);
      finishSaving();
      await first;
    });

    it.each(['success', 'a failed request', 'a failed save'])(
      'can publish the note again after %s',
      async outcome => {
        const { saved, processFrontMatter, publishPost, publish } = setup();
        const file = {} as TFile;
        if (outcome === 'a failed request') publishPost.mockRejectedValueOnce(new Error('offline'));
        if (outcome === 'a failed save')
          processFrontMatter.mockRejectedValueOnce(new Error('locked'));
        const first = publish(file, 'first');
        await publish(file, 'refused');
        await first;
        await publish(file, 'second');
        expect(publishPost.mock.calls.map(([{ permlink }]) => permlink)).toEqual([
          'first',
          'second',
        ]);
        expect(saved.get(file)?.permlink).toBe('second');
      },
    );
  });
});

describe('Open published post', () => {
  type Command = { id: string; checkCallback: (checking: boolean) => boolean };

  async function command(frontmatter: object | undefined, username = 'tester') {
    const commands: Command[] = [];
    const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
    Object.assign(plugin, {
      app: {
        workspace: {
          getActiveViewOfType: () => ({ file: {} }),
          onLayoutReady: () => undefined,
        },
        loadLocalStorage: () => null,
        saveLocalStorage: () => undefined,
        metadataCache: { getFileCache: () => ({ frontmatter }) },
      },
      loadData: async () => ({ username, accounts: [{ name: 'second' }] }),
      addCommand: (added: Command) => commands.push(added),
      addSettingTab: () => undefined,
      registerMarkdownPostProcessor: () => undefined,
    });
    await plugin.onload();
    return commands.find(({ id }) => id === 'open-published-post')?.checkCallback;
  }

  it.each([
    ['the url', { url: 'https://steemit.com/kr/@other/q', permlink: 'p' }, '@other/q'],
    ['the permlink', { permlink: 'p' }, '@tester/p'],
    [
      'the permlink, for a username with spaces around it',
      { permlink: 'p' },
      '@tester/p',
      ' tester ',
    ],
    ['a permlink that is a number', { permlink: 2026 }, '@tester/2026'],
    [
      'the permlink in the account of the note',
      { permlink: 'p', 'steemit-record': 'second/p#0123456789abcdef' },
      '@second/p',
    ],
    [
      'the permlink in the account of the note, although it is not listed',
      { permlink: 'p', 'steemit-record': 'former/p#0123456789abcdef', url: 'https://x.y/' },
      '@former/p',
    ],
    [
      'the url when it differs from the record',
      { url: 'https://steemit.com/@other/q', 'steemit-record': 'second/p#0123456789abcdef' },
      '@other/q',
    ],
    [
      'the permlink, not a url of another site',
      { url: 'https://x.y/@a/b', permlink: 'p' },
      '@tester/p',
    ],
  ])('opens %s', async (_case, frontmatter, expected, username?: string) => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    open.mockClear();
    const check = await command(frontmatter, username);
    expect(check?.(true)).toBe(true);
    expect(open).not.toHaveBeenCalled();
    check?.(false);
    expect(open.mock.calls).toEqual([[`https://steemit.com/${expected}`, '_blank']]);
  });

  it.each([
    ['without properties', undefined, 'tester'],
    ['with only a url of another site', { url: 'https://example.com/@a/b' }, 'tester'],
    ['with a permlink but no username', { permlink: 'p' }, ''],
    ['with a permlink that is not valid', { permlink: '../x' }, 'tester'],
  ])('is not available %s', async (_case, frontmatter, username) => {
    expect((await command(frontmatter, username))?.(true)).toBe(false);
  });
});

describe('Checking the key before the publish window opens', () => {
  const accountOf = (wif: string, role: 'posting' | 'active' = 'posting'): Authorities => {
    const none = { key_auths: [] };
    const keys = { key_auths: [[publicKeyOf(wif) ?? '', 1]] as [string, number][] };
    return { owner: none, active: none, posting: none, memo_key: '', [role]: keys };
  };

  function setup(username = 'tester') {
    const first = randomWif();
    const state = { key: first as string | null };
    const name = 'steemit-posting-key';
    const open = vi.fn();
    Object.assign(SubmitConfirmModal.prototype, { open });
    vi.spyOn(Publisher.prototype, 'generate').mockResolvedValue({
      category: 'kr',
      permlink: 'p',
      title: 't',
      body: 'b',
      tags: '',
    });
    const lookup = vi.spyOn(SteemitClient.prototype, 'getAccount');
    const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
    Object.assign(plugin, {
      app: {
        secretStorage: {
          getSecret: (id: string) => (id === name ? state.key : null),
          setSecret: vi.fn(),
        },
        loadLocalStorage: markerFor('tester', first, name),
        metadataCache: { getFileCache: () => null },
      },
      settings: { username, password: '', secretName: name },
    });
    const publish = () => plugin.publishSteemit({} as TFile);
    return { state, open, lookup, plugin, publish };
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    mockNotice.mockClear();
  });
  afterEach(() => {
    Reflect.deleteProperty(SubmitConfirmModal.prototype, 'open');
  });

  it('opens the window for a valid key, and asks Steem once for repeated publishes', async () => {
    const { state, open, lookup, publish } = setup(' tester ');
    lookup.mockResolvedValue(accountOf(state.key ?? ''));
    await publish();
    await publish();
    expect(open).toHaveBeenCalledTimes(2);
    expect((open.mock.contexts[0] as SubmitConfirmModal).options.account).toBe('tester');
    expect(lookup.mock.calls).toEqual([['tester']]);
    expect(mockNotice).not.toHaveBeenCalled();
  });

  it.each([
    ['noMatch', () => accountOf(randomWif())],
    ['notPosting', (key: string) => accountOf(key, 'active')],
    ['noAccount', () => null],
  ] as const)('explains and does not open the window: %s', async (result, answer) => {
    const { state, open, lookup, publish } = setup();
    lookup.mockResolvedValue(answer(state.key ?? ''));
    await publish();
    expect(open).not.toHaveBeenCalled();
    expect(mockNotice.mock.calls).toEqual([[`Steemit: ${describeCheck(result, 'tester')}`]]);
  });

  it('does not ask Steem without a username or a key', async () => {
    const nameless = setup('');
    await nameless.publish();
    const keyless = setup();
    keyless.state.key = null;
    await keyless.publish();
    expect(keyless.lookup).not.toHaveBeenCalled();
    expect(mockNotice.mock.calls).toEqual([
      [`Steemit: ${describeCheck('noUsername', '')}`],
      [`Steemit: ${describeCheck('noKey', 'tester')}`],
    ]);
  });

  it('says that Steem could not be reached, and opens the window', async () => {
    const { open, lookup, publish } = setup();
    lookup.mockRejectedValue(new Error('net::ERR'));
    await publish();
    expect(open).toHaveBeenCalledTimes(1);
    expect(mockNotice.mock.calls).toEqual([
      [`Steemit: ${describeCheck('offline', 'tester')} You can still publish.`],
    ]);
  });

  it('checks again after the username or the key was changed', async () => {
    const { state, open, lookup, plugin, publish } = setup();
    lookup.mockResolvedValue(accountOf(state.key ?? ''));
    await publish();
    lookup.mockResolvedValue(accountOf(randomWif()));
    Object.assign(plugin.settings ?? {}, { username: 'other' });
    await publish();
    Object.assign(plugin.settings ?? {}, { username: 'tester' });
    state.key = randomWif();
    await publish();
    // Not for "other", because the only secret belongs to "tester".
    expect(lookup.mock.calls).toEqual([['tester'], ['tester']]);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each(['username', 'key'])('does not open the window when the %s changes', async what => {
    const { state, open, lookup, plugin, publish } = setup();
    lookup.mockResolvedValue(accountOf(state.key ?? ''));
    vi.mocked(Publisher.prototype.generate).mockImplementation(() => {
      if (what === 'key') state.key = randomWif();
      else Object.assign(plugin.settings ?? {}, { username: 'other' });
      return Promise.resolve({ category: 'kr', permlink: 'p', title: 't', body: 'b', tags: '' });
    });

    await publish();

    expect(open).not.toHaveBeenCalled();
    expect(mockNotice.mock.calls).toEqual([
      ['Error: The account settings changed. Run the command again.'],
    ]);
  });

  it('opens one window when the command is run again during the check', async () => {
    const { state, open, lookup, publish } = setup();
    lookup.mockResolvedValue(accountOf(state.key ?? ''));
    await Promise.all([publish(), publish()]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('still checking your key'));
  });
});

describe('Accounts in data.json', () => {
  /** A device whose data.json is `file.data`, as other devices write it. */
  async function start(data: object | null, local = new Map<string, unknown>()) {
    const file = { data };
    const copy = (value: unknown) => JSON.parse(JSON.stringify(value)) as object;
    const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
    const saveData = vi.fn(async (value: object) => void (file.data = copy(value)));
    Object.assign(plugin, {
      app: {
        secretStorage: { getSecret: () => null, setSecret: vi.fn() },
        loadLocalStorage: (id: string) => local.get(id) ?? null,
        saveLocalStorage: (id: string, value: unknown) => local.set(id, copy(value)),
      },
      loadData: async () => file.data,
      saveData,
    });
    await plugin.onExternalSettingsChange();
    return { file, plugin, saveData, local };
  }
  const listed = (file: { data: object | null }) =>
    (file.data as { accounts: { name: string }[] }).accounts.map(({ name }) => name);

  beforeEach(() => vi.restoreAllMocks());

  it('writes the list once for the settings of an older version', async () => {
    const { file, plugin, saveData } = await start({ username: 'tester', tags: 'a', other: 1 });
    expect(file.data).toMatchObject({
      username: 'tester',
      accounts: [{ name: 'tester' }],
      tags: 'a',
      other: 1,
    });
    await plugin.onExternalSettingsChange();
    expect(saveData).toHaveBeenCalledTimes(1);
  });

  it('writes nothing for a new user', async () => {
    expect((await start(null)).saveData).not.toHaveBeenCalled();
  });

  it('restores accounts that an older version dropped', async () => {
    const { file, plugin } = await start({ username: 'tester' });
    await plugin.changeAccounts(current => addAccount(current, { name: 'second' }));
    file.data = { username: 'tester', password: '' };
    await plugin.onExternalSettingsChange();
    expect(listed(file)).toEqual(['tester', 'second']);
  });

  it('does not write a username that is being typed in an older version', async () => {
    const { file, plugin, saveData, local } = await start({ username: 'tester' });
    saveData.mockClear();
    for (const username of ['t', 'th', 'third']) {
      file.data = { ...file.data, username };
      await plugin.onExternalSettingsChange();
      expect(plugin.settings?.username).toBe(username);
    }
    expect(saveData).not.toHaveBeenCalled();
    expect(local.get('steemit-accounts')).toEqual([{ name: 'tester' }]);
  });

  it('keeps what another device wrote when a setting is saved here', async () => {
    const { file, plugin } = await start({ username: 'tester', category: 'old' });
    const accounts = [{ name: 'tester' }, { name: 'second' }];
    file.data = { ...file.data, accounts, category: 'new' };
    await Promise.all([
      plugin.saveSettings({ tags: 'x' }),
      plugin.changeAccounts(current => addAccount(current, { name: 'third' })),
    ]);
    expect(file.data).toMatchObject({ category: 'new', tags: 'x' });
    expect(listed(file)).toEqual(['tester', 'second', 'third']);
  });

  const two = { accounts: [{ name: 'tester' }, { name: 'second' }] };

  it('uses the default account of the file after a change, also when it was not loaded', async () => {
    const { file, plugin } = await start({ username: 'tester', ...two });
    file.data = { ...file.data, username: 'second' };
    await plugin.changeAccounts(current => removeAccount(current, 'tester'));
    expect(file.data).toMatchObject({ username: 'second' });
    expect(plugin.settings?.username).toBe('second');
    expect(plugin.settings?.accounts).toMatchObject([{ name: 'second' }]);
  });

  it('forgets in memory what another device removed from the file', async () => {
    const { file, plugin } = await start({ username: 'tester', password: 'x', ...two });
    if (plugin.settings) plugin.settings.passwordAccount = 'second';
    await plugin.saveSettings({ tags: 'a' });
    expect(file.data).not.toHaveProperty('passwordAccount');
    expect(plugin.settings).not.toHaveProperty('passwordAccount');
  });

  it('keeps a setting that is changed while another one is being saved', async () => {
    const { file, plugin, saveData } = await start({ username: 'tester' });
    const write = saveData.getMockImplementation();
    const type = (tags: string) => {
      if (plugin.settings) plugin.settings.tags = tags;
      return plugin.saveSettings({ tags });
    };
    let second: Promise<void> | undefined;
    const seen: unknown[] = [];
    saveData.mockImplementationOnce(async value => {
      second = type('ab');
      void Promise.resolve().then(() => seen.push(plugin.settings?.tags));
      await write?.(value);
    });
    await type('a');
    seen.push(plugin.settings?.tags);
    await second;
    expect(seen).toEqual(['ab', 'ab']);
    expect(file.data).toMatchObject({ tags: 'ab' });
  });

  describe('the marker for older versions', () => {
    const [a, b] = [randomWif(), randomWif()];
    const markers = {
      tester: { name: 'secret-a', publicKey: publicKeyOf(a), origin: 1 },
      second: { name: 'secret-b', publicKey: publicKeyOf(b), origin: 1 },
    };
    const oldMarker = 'steemit-key-marker';

    async function withKeys() {
      const local = new Map<string, unknown>();
      const device = await start({ username: 'tester', ...two }, local);
      const secrets: Record<string, string> = { 'secret-a': a, 'secret-b': b, 'secret-c': a };
      const getSecret = (id: string) => secrets[id] ?? null;
      Object.assign(device.plugin.app, { secretStorage: { getSecret, setSecret: vi.fn() } });
      vi.spyOn(SteemitClient.prototype, 'getAccount').mockRejectedValue(new Error('net::ERR'));
      local.set('steemit-key-markers', markers);
      await device.plugin.onExternalSettingsChange();
      return device;
    }

    it('follows a default account that comes from another device', async () => {
      const { file, plugin, local } = await withKeys();
      expect(local.get(oldMarker)).toMatchObject({ name: 'secret-a' });
      file.data = { ...file.data, username: 'second' };
      await plugin.onExternalSettingsChange();
      expect(local.get(oldMarker)).toMatchObject({ name: 'secret-b' });
    });

    it('is kept when an older version wrote it for another key', async () => {
      const { file, plugin, local } = await withKeys();
      const real = { name: 'secret-c', publicKey: publicKeyOf(a), origin: 1 };
      local.set(oldMarker, real);
      file.data = { ...file.data, username: 'second' };
      await plugin.onExternalSettingsChange();
      expect(local.get(oldMarker)).toEqual(real);
    });
  });

  describe('when the file is missing for a moment', () => {
    const stored = {
      username: 'tester',
      category: 'kr',
      tags: 'a',
      rewardType: RewardType.SP,
      password: 'old-value-of-0.4',
      secretName: 'steemit-posting-key',
    };

    it('keeps everything, also an old password, when a setting is saved', async () => {
      const { file, plugin } = await start(stored);
      file.data = null;
      await plugin.saveSettings({ tags: 'b' });
      expect(file.data).toMatchObject({ ...stored, tags: 'b', accounts: [{ name: 'tester' }] });
    });

    it('keeps the settings of the running plugin, and writes nothing by itself', async () => {
      const { file, plugin, saveData } = await start(stored);
      const before = { ...plugin.settings };
      saveData.mockClear();
      file.data = null;
      await plugin.onExternalSettingsChange();
      expect(plugin.settings).toEqual(before);
      expect(saveData).not.toHaveBeenCalled();
    });

    it('does not remove an old password whose key is in the Keychain', async () => {
      const key = randomWif();
      const markers = { tester: { name: 'n', publicKey: publicKeyOf(key), origin: 1 } };
      const local = new Map<string, unknown>([['steemit-key-markers', markers]]);
      const { file, plugin } = await start(null, local);
      const secretStorage = { getSecret: () => key, setSecret: vi.fn() };
      Object.assign(plugin.app, { secretStorage });
      const old = { ...stored, password: key, keyNoticeShown: true };
      plugin.settings = { ...DEFAULT_SETTINGS, ...old };

      await plugin.onExternalSettingsChange();
      expect(plugin.settings.password === key).toBe(true);
      expect(file.data).toBeNull();

      // The file is back.
      file.data = old;
      await plugin.onExternalSettingsChange();
      expect(plugin.settings.password).toBe('');
    });

    it('starts with the defaults when the plugin starts, and does not write over the file', async () => {
      const local = new Map<string, unknown>([['steemit-accounts', [{ name: 'tester' }]]]);
      const { file, plugin, saveData } = await start(null, local);
      expect(plugin.settings).toMatchObject({ ...DEFAULT_SETTINGS, username: '' });
      expect(saveData).not.toHaveBeenCalled();
      file.data = stored;
      await plugin.onExternalSettingsChange();
      expect(plugin.settings).toMatchObject(stored);
    });

    it('starts a first install with the defaults', async () => {
      const { file, plugin } = await start(null);
      expect(plugin.settings).toMatchObject(DEFAULT_SETTINGS);
      await plugin.saveSettings({ tags: 'b' });
      expect(file.data).toMatchObject({ ...DEFAULT_SETTINGS, tags: 'b' });
    });
  });
});
