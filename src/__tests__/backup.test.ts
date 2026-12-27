import { request } from 'obsidian';
import {
  Backup,
  BackupCounts,
  folderPathOf,
  MAX_FAILURES_IN_A_ROW,
  REQUEST_PAUSE_MS,
  RETRY_PAUSES_MS,
} from '../helpers/backup';
import { SteemitContent } from '../helpers/steemit-client';
import SteemitPlugin from '../main';
import { DEFAULT_SETTINGS } from '../settings';
import { BackupModal } from '../ui/backup_modal';
import { addObsidianDom } from './helpers/dom';
import { FakeVault } from './helpers/vault';

const mockNotice = vi.hoisted(() => vi.fn());

vi.mock('obsidian', async () => ({
  ...(await import('./helpers/obsidian-ui')).obsidianUi(mockNotice),
  ...(await import('./helpers/vault')).vaultModule(),
  Plugin: class {},
  PluginSettingTab: class {},
  MarkdownView: class {},
}));

addObsidianDom();

const post = (number: number, changes: Partial<SteemitContent> = {}): SteemitContent => ({
  author: 'author',
  category: 'kr',
  title: `제목 ${number}`,
  permlink: `post-${number}`,
  body: `Body ${number}`,
  json_metadata: '{"tags":["kr"]}',
  parent_author: '',
  ...changes,
});
const posts = (count: number) => Array.from({ length: count }, (_, i) => post(i));

const reply = (result: unknown) => JSON.stringify({ result });

/** Answers like the node: newest first, starting with the post of the start permlink. */
const page = (list: SteemitContent[], body: string) => {
  const { params } = JSON.parse(body) as { params: [string, string, [string, string, '', number]] };
  const [, , [, start, , limit]] = params;
  const from = start ? list.findIndex(item => item.permlink === start) : 0;
  return reply(from < 0 ? [] : list.slice(from, from + limit));
};

function serve(list: SteemitContent[]) {
  vi.mocked(request).mockImplementation(param =>
    Promise.resolve(page(list, (param as { body: string }).body)),
  );
}

let vault: FakeVault;
let backup: Backup;

const run = (changes: Partial<Parameters<Backup['run']>[0]> = {}) =>
  backup.run({
    app: vault.app,
    account: 'author',
    folderPath: 'backup',
    settings: DEFAULT_SETTINGS,
    ...changes,
  });

async function finish<T>(promise: Promise<T>) {
  await vi.runAllTimersAsync();
  return promise;
}

const tick = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(request).mockReset();
  mockNotice.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vault = new FakeVault();
  backup = new Backup();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the list of posts', () => {
  it.each([
    [0, 1],
    [1, 2],
    [42, 2],
    [100, 2],
    [101, 3],
    [250, 4],
  ])('saves %i posts with %i requests', async (count, requests) => {
    serve(posts(count));

    const result = await finish(run());

    expect(result).toMatchObject({ status: 'complete', saved: count, skipped: 0, failures: [] });
    expect(vault.files()).toHaveLength(count);
    expect(request).toHaveBeenCalledTimes(requests);
  });

  it('asks for 100 posts and continues with the last one', async () => {
    serve(posts(150));

    await finish(run());

    const sent = vi.mocked(request).mock.calls.map(([param]) => {
      const { method, params } = JSON.parse((param as { body: string }).body) as {
        method: string;
        params: unknown[];
      };
      return [method, ...params];
    });
    const method = 'get_discussions_by_author_before_date';
    expect(sent).toEqual([
      ['call', 'condenser_api', method, ['author', '', '', 100]],
      ['call', 'condenser_api', method, ['author', 'post-99', '', 100]],
      ['call', 'condenser_api', method, ['author', 'post-149', '', 100]],
    ]);
  });

  it('waits between two requests', async () => {
    serve(posts(1));

    const result = run();
    await vi.advanceTimersByTimeAsync(REQUEST_PAUSE_MS - 1);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    await result;
  });

  it('leaves out reposts and comments', async () => {
    serve([
      post(1),
      post(2, { author: 'someone' }),
      post(3, { parent_author: 'someone' }),
      post(4),
    ]);

    expect(await finish(run())).toMatchObject({ status: 'complete', saved: 2, skipped: 0 });
    expect(vault.files()).toEqual(['backup/제목 1.md', 'backup/제목 4.md']);
  });

  it.each([
    ['the same page again', reply(posts(100))],
    ['nothing after the first page', null],
  ])('ends with an error for %s', async (_name, second) => {
    vi.mocked(request)
      .mockResolvedValue(second ?? reply([]))
      .mockResolvedValueOnce(reply(posts(100)));

    const result = await finish(run());

    expect(result).toMatchObject({
      status: 'list-failed',
      error: 'The list did not move forward.',
      saved: 100,
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('tries a failed request again with a growing pause', async () => {
    serve(posts(2));
    vi.mocked(request)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('<html>Too many requests</html>');

    const result = run();
    await tick();
    for (const [attempt, wait] of RETRY_PAUSES_MS.slice(0, 2).entries()) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(request).toHaveBeenCalledTimes(attempt + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(request).toHaveBeenCalledTimes(attempt + 2);
    }

    expect(await finish(result)).toMatchObject({ status: 'complete', saved: 2 });
    expect([...RETRY_PAUSES_MS]).toEqual([...RETRY_PAUSES_MS].sort((a, b) => a - b));
  });

  it('gives up after some tries, and says that it is not complete', async () => {
    vi.mocked(request)
      .mockRejectedValue(new Error('offline'))
      .mockResolvedValueOnce(reply(posts(100)));

    const result = await finish(run());

    expect(result).toMatchObject({ status: 'list-failed', error: 'offline', saved: 100 });
    expect(request).toHaveBeenCalledTimes(1 + 1 + RETRY_PAUSES_MS.length);
  });

  it.each([{}, [null], [{}]])('does not take %j for a list', async answer => {
    vi.mocked(request).mockResolvedValue(reply(answer));

    expect(await finish(run())).toMatchObject({ status: 'list-failed', saved: 0 });
  });
});

describe('what is saved', () => {
  it('has the text, the properties and the address of the post', async () => {
    serve([post(1)]);

    await finish(run({ settings: { ...DEFAULT_SETTINGS, username: 'author' } }));

    const [, properties, , body] = vault.read('backup/제목 1.md').split('\n');
    expect(JSON.parse(properties)).toMatchObject({
      url: 'https://steemit.com/@author/post-1',
      permlink: 'post-1',
      category: 'kr',
      tags: ['kr'],
      'steemit-record': expect.stringMatching(/^author\/post-1#/) as string,
    });
    expect(body).toBe('Body 1');
  });

  it('keeps both of two posts with the same title', async () => {
    serve([post(1, { title: '같음' }), post(2, { title: '같음' })]);

    await finish(run());

    expect(vault.files()).toEqual(['backup/같음.md', 'backup/같음 1.md']);
  });

  it('changes no existing file', async () => {
    vault.add('backup/제목 1.md', 'My own text');
    vault.add('backup/post.md', '---\n{"url":"https://steemit.com/@author/post-2"}\n---\nEdited');
    vault.add('other.md', 'Other');
    const before = vault.snapshot();
    serve(posts(3));

    expect(await finish(run())).toMatchObject({ saved: 2, skipped: 1 });

    expect(vault.snapshot()).toMatchObject(before);
    expect(vault.files()).toContain('backup/제목 1 1.md');
  });

  it.each([true, false])('skips everything on the next run (cache ready: %s)', async ready => {
    vault.cacheReady = ready;
    serve(posts(120));
    await finish(run());
    const before = vault.snapshot();

    expect(await finish(run())).toMatchObject({ status: 'complete', saved: 0, skipped: 120 });
    expect(vault.snapshot()).toEqual(before);
  });

  it('finds renamed, moved and edited notes by their url', async () => {
    vault.add(
      'backup/2024/kr/another name.md',
      '---\n{"url":"https://steemit.com/kr/@author/post-1","my":1}\n---\nRewritten',
    );
    serve([post(1)]);

    expect(await finish(run())).toMatchObject({ saved: 0, skipped: 1 });
  });

  it.each([
    ['a note of another author', 'backup/a.md', 'https://steemit.com/@someone/post-1'],
    ['a note outside the folder', 'elsewhere/a.md', 'https://steemit.com/@author/post-1'],
    ['a url that is not text', 'backup/a.md', ['https://steemit.com/@author/post-1']],
  ])('does not count %s', async (_name, path, url) => {
    vault.add(path, `---\n${JSON.stringify({ url })}\n---\n`);
    serve([post(1)]);

    expect(await finish(run())).toMatchObject({ saved: 1, skipped: 0 });
  });

  it.each(['---\n{broken\n---\n', 'No properties', '---\n\n---\n'])(
    'reads past the note %j',
    async content => {
      vault.cacheReady = false;
      vault.add('backup/a.md', content);
      serve([post(1)]);

      expect(await finish(run())).toMatchObject({ saved: 1 });
    },
  );

  it('saves a post that cannot have a url only once', async () => {
    serve([post(1, { permlink: 'old_permlink.1' })]);
    await finish(run());

    expect(vault.read('backup/제목 1.md')).not.toContain('"url"');
    expect(await finish(run())).toMatchObject({ saved: 0, skipped: 1 });
    expect(vault.files()).toHaveLength(1);
  });

  it('goes on after a post that cannot be saved, and lists it', async () => {
    serve([post(1), post(2), post(3, { title: '', body: null as never }), post(4)]);
    vault.failing.add('제목 2');

    const result = await finish(run());

    expect(result).toMatchObject({ status: 'complete', saved: 2 });
    expect(result.failures).toEqual([
      { post: '제목 2', reason: 'Disk full' },
      { post: 'post-3', reason: 'The reply of the Steem node could not be understood.' },
    ]);
  });

  it('stops after several failures in a row', async () => {
    serve(posts(20));
    for (let i = 3; i < 20; i++) vault.failing.add(`제목 ${i}`);

    const result = await finish(run());

    expect(result).toMatchObject({ status: 'too-many-failures', saved: 3 });
    expect(result.failures).toHaveLength(MAX_FAILURES_IN_A_ROW);
  });

  it('goes on when the failures are not in a row', async () => {
    serve(posts(20));
    for (let i = 0; i < 20; i += 2) vault.failing.add(`제목 ${i}`);

    expect(await finish(run())).toMatchObject({ status: 'complete', saved: 10 });
  });

  it('does not count skipped posts as part of a row of failures', async () => {
    serve(posts(20));
    for (let i = 0; i < 20; i += 2) vault.failing.add(`제목 ${i}`);
    await finish(run());

    expect(await finish(run())).toMatchObject({ status: 'complete', saved: 0, skipped: 10 });
  });

  it('reports the counts after each post', async () => {
    serve(posts(2));
    const onProgress = vi.fn((counts: BackupCounts) => counts.saved);

    await finish(run({ onProgress }));

    expect(onProgress.mock.results.map(result => result.value as number)).toEqual([1, 2]);
  });
});

describe('the folder', () => {
  it('is created with the folders above it, only when there is a post', async () => {
    serve([]);
    await finish(run({ folderPath: 'a/b' }));
    expect(vault.folder('a')).toBeUndefined();

    serve([post(1)]);
    await finish(run({ folderPath: ' /a//b/ ' }));
    expect(vault.files()).toEqual(['a/b/제목 1.md']);
  });

  it('can be the whole vault', async () => {
    serve([post(1)]);

    await finish(run({ folderPath: '/' }));

    expect(vault.files()).toEqual(['제목 1.md']);
  });

  it('is found when only the case differs', async () => {
    vault.add('Backup/a.md', '');
    serve([post(1)]);

    await finish(run({ folderPath: 'backup' }));

    expect(vault.files()).toEqual(['Backup/a.md', 'Backup/제목 1.md']);
  });

  it.each(['file.md', 'file.md/sub'])('cannot be the file %s', async folderPath => {
    vault.add('file.md', 'Text');

    await expect(run({ folderPath })).rejects.toThrow('"file.md" is a file, not a folder.');
    expect(request).not.toHaveBeenCalled();
  });

  it.each(['', '  ', '..', 'a/../b', '.hidden', 'a/.b', 'a:b', 'a?', 'a.', 'a|b', 'a[1]'])(
    'cannot be %j',
    async folderPath => {
      expect(() => folderPathOf(folderPath)).toThrow();
      await expect(run({ folderPath })).rejects.toThrow();
      expect(request).not.toHaveBeenCalled();
    },
  );
});

describe('stopping', () => {
  it('during a list request saves nothing of its answer', async () => {
    let answer = (_: string) => {};
    vi.mocked(request).mockReturnValue(new Promise(resolve => (answer = resolve)));

    const result = run();
    await tick();
    backup.stop();
    answer(reply(posts(3)));

    expect(await finish(result)).toMatchObject({ status: 'stopped', saved: 0 });
    expect(vault.files()).toEqual([]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the pause between requests', () => serve(posts(150)), 100],
    ['the pause before a retry', () => vi.mocked(request).mockRejectedValue(new Error('x')), 0],
  ])('during %s ends at once', async (_name, prepare, saved) => {
    prepare();

    const result = run();
    await tick();
    backup.stop();

    // No timer has to run.
    await expect(result).resolves.toMatchObject({ status: 'stopped', saved });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('while saving ends after the post in progress, and the next run continues', async () => {
    serve(posts(10));

    const stopped = await finish(run({ onProgress: ({ saved }) => saved === 4 && backup.stop() }));

    expect(stopped).toMatchObject({ status: 'stopped', saved: 4 });
    expect(vault.files()).toHaveLength(4);
    expect(await finish(run())).toMatchObject({ status: 'complete', saved: 6, skipped: 4 });
  });

  it('allows no second run while one is running', async () => {
    serve(posts(1));

    const first = run();
    await expect(run()).rejects.toThrow('already running');
    await finish(first);
    await expect(finish(run())).resolves.toMatchObject({ skipped: 1 });
  });

  it('allows no run after the plugin was turned off', async () => {
    serve(posts(150));

    const first = run();
    await tick();
    backup.unload();

    await expect(first).resolves.toMatchObject({ status: 'stopped' });
    await expect(run()).rejects.toThrow('turned off');
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('the command', () => {
  async function load() {
    const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
    const addCommand =
      vi.fn<(command: { id: string; name: string; callback?: () => void }) => void>();
    const register = vi.fn<(cleanUp: () => void) => void>();
    Object.assign(plugin, {
      addCommand,
      register,
      addSettingTab: vi.fn(),
      registerMarkdownPostProcessor: vi.fn(),
      loadSettings: async () => {},
      app: { ...(vault.app as object), workspace: { onLayoutReady: vi.fn() } },
      settings: { ...DEFAULT_SETTINGS, username: 'author' },
    });
    await plugin.onload();
    const command = addCommand.mock.calls
      .map(([item]) => item)
      .find(({ id }) => id === 'back-up-posts')!;
    return { plugin, command, register };
  }

  it('works without an open note, and closes its window with the plugin', async () => {
    const { plugin, command, register } = await load();
    const onOpen = vi.spyOn(BackupModal.prototype, 'onOpen');
    const onClose = vi.spyOn(BackupModal.prototype, 'onClose');

    expect(command.name).toBe('Back up all posts of an account');
    command.callback!();
    expect(onOpen).toHaveBeenCalled();

    plugin.onunload();
    for (const [cleanUp] of register.mock.calls) cleanUp();
    expect(onClose).toHaveBeenCalled();
    await expect(
      (onOpen.mock.contexts[0] as unknown as { backup: Backup }).backup.run({} as never),
    ).rejects.toThrow('turned off');
  });
});

describe('the backup window', () => {
  function open(username = 'author') {
    const modal = new BackupModal(vault.app, backup, { ...DEFAULT_SETTINGS, username });
    modal.onOpen();
    const [account, folder] = modal.contentEl.querySelectorAll('input');
    const [stop, start] = modal.contentEl.querySelectorAll('button');
    const type = (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    return {
      modal,
      account,
      folder,
      stop,
      start,
      type,
      text: () => modal.contentEl.querySelector('.steem-plugin__status')!.textContent,
      enter: (input = folder) =>
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })),
    };
  }

  it('starts with the default account, and asks for nothing before the button', () => {
    const { account, folder, stop } = open();

    expect(account.value).toBe('author');
    expect(folder.value).toBe('Steemit backup');
    expect(stop.hidden).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it('accepts a leading @ and capitals, and runs on Enter', async () => {
    serve([post(1)]);
    const { account, type, enter, text, start, stop } = open('');

    type(account, ' @Author ');
    enter();
    expect(start.disabled).toBe(true);
    expect(stop.hidden).toBe(false);
    await vi.runAllTimersAsync();

    expect(text()).toBe('Backup complete. 1 saved, 0 skipped, 0 failed.');
    expect(start.disabled).toBe(false);
    expect(stop.hidden).toBe(true);
  });

  it.each(['', 'a', 'no such', 'a'.repeat(17)])('asks for nothing for %j', name => {
    const { account, type, enter, text } = open();

    type(account, name);
    enter();

    expect(text()).toBe('Enter the name of a Steem account.');
    expect(request).not.toHaveBeenCalled();
  });

  it('tells that no posts were found', async () => {
    serve([]);
    const { start, text } = open('nobody');

    start.click();
    await vi.runAllTimersAsync();

    expect(text()).toBe('No posts were found for @nobody. Check the name of the account.');
  });

  it('tells that the folder is a file', async () => {
    vault.add('Steemit backup', '');
    const { start, text } = open();

    start.click();
    await vi.runAllTimersAsync();

    expect(text()).toContain('"Steemit backup" is a file, not a folder.');
    expect(request).not.toHaveBeenCalled();
  });

  it('lists the posts that failed', async () => {
    serve(posts(3));
    vault.failing.add('제목 1');
    const { modal, start, text } = open();

    start.click();
    await vi.runAllTimersAsync();

    expect(text()).toBe(
      'The end of the list was reached, but not every post could be saved. 2 saved, 0 skipped, 1 failed.',
    );
    expect(modal.contentEl.querySelector('li')!.textContent).toBe('제목 1: Disk full');
  });

  it('says that a failed list leaves the backup incomplete', async () => {
    vi.mocked(request).mockRejectedValue(new Error('offline'));
    const { start, text } = open();

    start.click();
    await vi.runAllTimersAsync();

    expect(text()).toContain('not complete');
    expect(text()).not.toContain('Backup complete');
  });

  it('stops with the Stop button', async () => {
    serve(posts(150));
    const { start, stop, text } = open();

    start.click();
    await tick();
    expect(text()).toBe('Backing up... 100 saved, 0 skipped, 0 failed.');
    stop.click();
    await tick();

    expect(text()).toBe(
      'Backup stopped. It is not complete. Run it again to continue. 100 saved, 0 skipped, 0 failed.',
    );
  });

  it('stops when it is closed, and tells the outcome in a notice', async () => {
    serve(posts(150));
    const { modal, start } = open();

    start.click();
    await tick();
    modal.close();
    await vi.runAllTimersAsync();

    expect(request).toHaveBeenCalledTimes(1);
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Backup stopped.'));
    expect(backup.isRunning).toBe(false);
  });

  it('does not start a second run', async () => {
    serve(posts(150));
    const first = run();
    const { modal, start, text } = open();

    start.click();
    expect(text()).toContain('already running');
    // Closing this window leaves the other run alone.
    modal.close();

    await expect(finish(first)).resolves.toMatchObject({ status: 'complete' });
  });
});
