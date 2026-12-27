import { request, TFile } from 'obsidian';
import { noteContent } from '../helpers/import-post';
import { noteAccount } from '../helpers/note-account';
import { Publisher } from '../helpers/publisher';
import { postRecord, SteemitClient, SteemitContent } from '../helpers/steemit-client';
import { postUrl } from '../helpers/utils';
import SteemitPlugin from '../main';
import { DEFAULT_SETTINGS } from '../settings';
import { ImportModal } from '../ui/import_modal';
import { PublishOptions, SubmitConfirmModal } from '../ui/submit_confirm_modal';
import { addObsidianDom } from './helpers/dom';

const mockNotice = vi.hoisted(() => vi.fn());

vi.mock('obsidian', async () => ({
  ...(await import('./helpers/obsidian-ui')).obsidianUi(mockNotice),
  Plugin: class {},
  PluginSettingTab: class {},
  MarkdownView: class {},
  normalizePath: (path: string) => path.replace(/^\/+/, ''),
  // JSON is also YAML. What Obsidian writes is checked in the app.
  stringifyYaml: (value: unknown) => `${JSON.stringify(value)}\n`,
  getLinkpath: (path: string) => path,
}));

addObsidianDom();

const post: SteemitContent = {
  author: 'author',
  category: 'kr',
  title: '제목: "하나"',
  permlink: 'my-post',
  body: 'Imported body',
  json_metadata: '{"tags":["kr","dev"]}',
};
const url = 'https://steemit.com/@author/my-post';
const missing = { ...post, author: '', permlink: '' };

const propertiesOf = (content: string) =>
  JSON.parse(content.split('\n')[1]) as Record<string, unknown>;

const settle = () => new Promise(resolve => window.setTimeout(resolve));

beforeEach(() => {
  vi.restoreAllMocks();
  mockNotice.mockClear();
  vi.mocked(request).mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('the content of an imported note', () => {
  const settings = { ...DEFAULT_SETTINGS, username: 'author' };

  it.each(['a: b', '---', 'one\ntwo\n---\nextra: 1', 'x"\ny: z'])(
    'hands the title %j to the YAML writer as one value',
    title => {
      const properties = propertiesOf(noteContent({ ...post, title }, {}, settings));
      expect(Object.keys(properties)).toEqual([
        'category',
        'title',
        'permlink',
        'tags',
        'steemit-record',
      ]);
      expect(properties.title).toBe(title);
    },
  );

  it.each([
    ['{', undefined],
    ['null', undefined],
    ['[1]', undefined],
    ['', undefined],
    ['{"tags":{"a":1}}', undefined],
    ['{"tags":true}', undefined],
    ['{"tags":null}', undefined],
    ['{"tags":5}', 5],
    ['{"tags":0}', 0],
    ['{"tags":"kr dev"}', 'kr dev'],
    ['{"tags":["kr",null,{"a":1},5]}', ['kr', 5]],
  ])('reads the tags of the metadata %j', (json_metadata, tags) => {
    const properties = propertiesOf(noteContent({ ...post, json_metadata }, {}, settings));
    expect(properties.tags).toEqual(tags);
  });
});

describe('the window', () => {
  function open() {
    const getPost = vi.spyOn(SteemitClient.prototype, 'getPost').mockResolvedValue(post);
    const onImport = vi.fn(async (_post: SteemitContent) => {});
    const modal = new ImportModal({} as never, onImport);
    const closed = vi.spyOn(modal, 'onClose');
    modal.onOpen();
    const input = modal.contentEl.querySelector('input')!;
    const button = modal.contentEl.querySelector('button')!;
    return {
      modal,
      getPost,
      onImport,
      closed,
      input,
      button,
      status: () => modal.contentEl.querySelector('.steem-plugin__status')!.textContent,
      type(value: string) {
        input.value = value;
        input.dispatchEvent(new Event('input'));
      },
      enter(isComposing = false) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing }));
      },
    };
  }

  it('imports on Enter, and closes', async () => {
    const { type, enter, getPost, onImport, closed } = open();
    type(` ${url} `);
    enter();
    await settle();
    expect(getPost).toHaveBeenCalledWith('author', 'my-post');
    expect(onImport).toHaveBeenCalledWith(post, expect.any(Function));
    expect(closed).toHaveBeenCalled();
  });

  it('imports with the button', async () => {
    const { type, button, onImport } = open();
    type(url);
    button.click();
    await settle();
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it('ignores the Enter that finishes a composed character', async () => {
    const { type, enter, getPost } = open();
    type(url);
    enter(true);
    await settle();
    expect(getPost).not.toHaveBeenCalled();
  });

  it.each(['', 'hello', 'https://steemit.com/@author'])(
    'keeps the wrong address %j and says so',
    async address => {
      const { type, enter, status, input, getPost, closed } = open();
      type(address);
      enter();
      await settle();
      expect(status()).toContain('not the address of a post');
      expect(input.value).toBe(address);
      expect(getPost).not.toHaveBeenCalled();
      expect(closed).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['there is no such post', () => Promise.resolve(missing), 'Post not found'],
    ['the network fails', () => Promise.reject(new Error('net down')), 'net down'],
  ])('stays open when %s, and can try again', async (_case, answer, message) => {
    const { type, enter, status, input, button, getPost, onImport, closed } = open();
    getPost.mockImplementationOnce(answer);
    type(url);
    enter();
    await settle();
    expect(status()).toContain(message);
    expect(input.value).toBe(url);
    expect(button.disabled).toBe(false);
    expect(onImport).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();

    enter();
    await settle();
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it('says when the note could not be created', async () => {
    const { type, enter, status, onImport, closed } = open();
    onImport.mockRejectedValue(new Error('read-only'));
    type(url);
    enter();
    await settle();
    expect(status()).toContain('read-only');
    expect(closed).not.toHaveBeenCalled();
  });

  it('does nothing on a second submit while it loads', async () => {
    const { type, enter, button, getPost, onImport } = open();
    let answer: (value: SteemitContent) => void = () => {};
    getPost.mockReturnValue(new Promise(resolve => (answer = resolve)));
    type(url);
    enter();
    enter();
    button.click();
    expect(button.disabled).toBe(true);
    answer(post);
    await settle();
    expect(getPost).toHaveBeenCalledTimes(1);
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a post', true],
    ['an error', false],
  ])('does nothing after it was closed during the request, which gives %s', async (_c, ok) => {
    const { modal, type, enter, getPost, onImport } = open();
    let finish = () => {};
    getPost.mockReturnValue(
      new Promise((resolve, reject) => {
        finish = () => (ok ? resolve(post) : reject(new Error('net down')));
      }),
    );
    type(url);
    enter();
    modal.close();
    finish();
    await settle();
    expect(onImport).not.toHaveBeenCalled();
    expect(mockNotice).not.toHaveBeenCalled();
  });
});

/** A plugin on a vault in memory. */
function pluginWith(username: string, files = new Map<string, string>()) {
  const openFile = vi.fn(async (_file: TFile) => {});
  const getLeaf = vi.fn(() => ({ openFile }));
  const getNewFileParent = vi.fn(() => ({ path: 'Inbox', children: [] }));
  const create = vi.fn(async (path: string, content: string) => {
    if (files.has(path)) throw new Error('File already exists.');
    files.set(path, content);
    return { path, basename: path.slice(6, -3) } as TFile;
  });
  const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
  Object.assign(plugin, {
    app: {
      vault: { create, adapter: { exists: async (path: string) => files.has(path) } },
      fileManager: { getNewFileParent },
      workspace: { getActiveFile: () => ({ path: 'Daily/today.md' }), getLeaf },
    },
    settings: { ...DEFAULT_SETTINGS, username, accounts: [{ name: username }] },
  });
  return { plugin, files, create, openFile, getLeaf, getNewFileParent };
}

describe('Import post into a new note', () => {
  it('is a command that needs no open note, next to the old ones', async () => {
    const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
    const addCommand = vi.fn<(command: { id: string; callback?: () => void }) => void>();
    Object.assign(plugin, {
      addCommand,
      addSettingTab: vi.fn(),
      registerMarkdownPostProcessor: vi.fn(),
      loadSettings: async () => {},
      app: { workspace: { onLayoutReady: vi.fn() } },
    });
    await plugin.onload();
    const commands = addCommand.mock.calls.map(([command]) => command);
    expect(commands.map(({ id }) => id)).toEqual([
      'publish',
      'import-from-url',
      'import-new-note',
      'back-up-posts',
      'open-published-post',
    ]);
    expect(commands[2].callback).toBeTypeOf('function');
  });

  it('creates a note in the folder for new notes, and opens it', async () => {
    const { plugin, files, openFile, getLeaf, getNewFileParent } = pluginWith('other');
    await plugin.importIntoNewNote(post);
    expect(getNewFileParent).toHaveBeenCalledWith('Daily/today.md');
    expect([...files.keys()]).toEqual(['Inbox/제목 하나.md']);
    const content = files.get('Inbox/제목 하나.md')!;
    expect(propertiesOf(content)).toEqual({
      url,
      category: 'kr',
      title: post.title,
      permlink: 'my-post',
      tags: ['kr', 'dev'],
    });
    expect(content.endsWith('\n---\nImported body')).toBe(true);
    expect(getLeaf).toHaveBeenCalledWith(false);
    expect(openFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'Inbox/제목 하나.md' }));
  });

  it.each([
    ['whose name is taken', true],
    ['that works', false],
  ])('stops when the window is closed during a creation %s', async (_case, taken) => {
    const path = 'Inbox/제목 하나.md';
    const { plugin, files, create, openFile } = pluginWith('other');
    vi.spyOn(SteemitClient.prototype, 'getPost').mockResolvedValue(post);
    const modal = new ImportModal({} as never, (...args) => plugin.importIntoNewNote(...args));
    let finish = () => {};
    create.mockImplementationOnce(async (path, content) => {
      await new Promise<void>(resolve => (finish = resolve));
      files.set(path, taken ? 'synced' : content);
      if (taken) throw new Error('File already exists.');
      return { path } as TFile;
    });
    modal.onOpen();
    const input = modal.contentEl.querySelector('input')!;
    input.value = url;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(create).toHaveBeenCalledTimes(1);

    modal.close();
    finish();
    await settle();
    expect(create).toHaveBeenCalledTimes(1);
    expect([...files.keys()]).toEqual([path]);
    expect(openFile).not.toHaveBeenCalled();
    expect(mockNotice).not.toHaveBeenCalled();
  });

  it('tells where the note is when it cannot be opened', async () => {
    const { plugin, openFile } = pluginWith('other');
    openFile.mockRejectedValue(new Error('no'));
    await plugin.importIntoNewNote(post);
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Inbox/제목 하나.md'));
  });

  it('gives a note that is published as an update of the same post, without a warning', async () => {
    const own = { ...post, author: 'tester', parent_permlink: 'kr' };
    const { plugin, files } = pluginWith('tester');
    await plugin.importIntoNewNote(own);
    const content = [...files.values()][0];
    const frontMatter = propertiesOf(content);
    expect(frontMatter.url).toBe(postUrl('tester', 'my-post'));
    expect(frontMatter['steemit-record']).toBe(postRecord(own));
    expect(noteAccount(frontMatter, plugin.settings)).toBe('tester');

    Object.assign(plugin.app, {
      vault: { read: async () => content },
      metadataCache: { getFileCache: () => ({ frontmatter: frontMatter }) },
    });
    const generated = await new Publisher(plugin).generate({ basename: 'note' } as TFile);
    vi.spyOn(SteemitClient.prototype, 'getMyCommunities').mockResolvedValue([]);
    vi.spyOn(SteemitClient.prototype, 'findPost').mockResolvedValue(own);
    const onSubmit = vi.fn<PublishOptions['onSubmit']>();
    const modal = new SubmitConfirmModal(plugin, generated, {
      account: 'tester',
      record: frontMatter['steemit-record'],
      noteAccount: 'tester',
      isNoteCurrent: () => true,
      connect: async () => ({
        message: '',
        client: new SteemitClient('tester'),
        isCurrent: () => true,
      }),
      onSubmit,
    });
    modal.onOpen();
    await settle();
    const button = modal.contentEl.querySelector<HTMLButtonElement>('.mod-cta')!;
    expect(button.textContent).toBe('Update');

    await modal.handleSubmit();
    const [client, sent, , existing] = onSubmit.mock.calls[0];
    expect(existing).toBe(own);
    expect(client.createCommentOperation(sent, existing)).toMatchObject({
      author: 'tester',
      permlink: 'my-post',
      parent_permlink: 'kr',
      title: own.title,
    });
    expect(request).not.toHaveBeenCalled();
  });
});
