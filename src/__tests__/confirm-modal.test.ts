import { MarkdownPostProcessorContext, MarkdownRenderer, request } from 'obsidian';
import { DEFAULT_FOOTER } from '../helpers/constants';
import { takePost } from '../helpers/render-post';
import { CommentOperation, SignedTransaction } from '../helpers/steem-crypto';
import { Authorities } from '../helpers/key-store';
import { MyCommunity, postRecord, SteemitClient, SteemitContent } from '../helpers/steemit-client';
import type SteemitPlugin from '../main';
import { RewardType, SteemitPost } from '../types';
import { PreviewModal } from '../ui/preview_modal';
import { Connection, PublishOptions, SubmitConfirmModal } from '../ui/submit_confirm_modal';
import { addObsidianDom } from './helpers/dom';
import { randomWif } from './helpers/wif';

const mockNotice = vi.hoisted(() => vi.fn());

vi.mock('obsidian', async () => (await import('./helpers/obsidian-ui')).obsidianUi(mockNotice));

addObsidianDom();

const subscribed = [{ name: 'hive-1', title: 'Subscribed', role: 'guest', context: '' }];
const note: SteemitPost = { category: 'kr', permlink: 'p', title: 't', body: 'b', tags: 'a' };

type Answer = SteemitContent | null | Error;

const settle = () => vi.advanceTimersByTimeAsync(0);

/** What the plugin returns for an account whose key is fine. */
const connected = (account: string, message = ''): Connection => ({
  message,
  client: new SteemitClient(account),
  isCurrent: () => true,
});
const refused = (message: string): Connection => ({
  message,
  client: null,
  isCurrent: () => false,
});

interface Setup {
  names?: string[];
  options?: Partial<PublishOptions>;
  post?: Partial<SteemitPost>;
  /** The default category in the settings. */
  category?: string;
  communities?: (account: string) => Promise<MyCommunity[]>;
}

/** Opens a window for "tester". Lookups are answered by `answer`, and nothing reaches Steem. */
async function open(
  answer: Answer | ((permlink: string, account: string) => Promise<Answer>),
  {
    names = ['tester'],
    options = {},
    post = {},
    category,
    communities = async () => subscribed,
  }: Setup = {},
) {
  let current = answer;
  vi.spyOn(SteemitClient.prototype, 'getMyCommunities').mockImplementation(function (
    this: SteemitClient,
  ) {
    return communities(this.username);
  });
  const findPost = vi.spyOn(SteemitClient.prototype, 'findPost').mockClear();
  findPost.mockImplementation(async function (this: SteemitClient, permlink) {
    const result = typeof current === 'function' ? await current(permlink, this.username) : current;
    if (result instanceof Error) throw result;
    return result;
  });
  const settings = {
    username: names[0],
    accounts: names.map(name => ({ name })),
    rewardType: RewardType.SP,
    category,
  };
  // Every account exists unless a test says otherwise.
  const getAccount = vi.spyOn(SteemitClient.prototype, 'getAccount').mockClear();
  getAccount.mockImplementation(async name => ({ name }) as unknown as Authorities);
  const connect = vi.fn(async (account: string) => connected(account));
  const onSubmit = vi.fn<PublishOptions['onSubmit']>();
  const modal = new SubmitConfirmModal(
    { settings } as unknown as SteemitPlugin,
    { ...note, ...post },
    {
      account: 'tester',
      noteAccount: null,
      isNoteCurrent: () => true,
      connect,
      onSubmit,
      ...options,
    },
  );
  modal.onOpen();
  await settle();
  const find = <T extends HTMLElement>(selector: string) =>
    modal.contentEl.querySelector(selector) as T;
  const select = (name: string) => find<HTMLSelectElement>(`[data-name="${name}"] select`);
  const change = (name: string, value: string, event = 'input') => {
    const input = find<HTMLInputElement>(`[data-name="${name}"] :is(input, select)`);
    input.value = value;
    input.dispatchEvent(new Event(event));
  };
  return {
    modal,
    settings,
    connect,
    onSubmit,
    /** What was handed over to be sent, with the account that it is sent from. */
    sent: () => onSubmit.mock.calls.map(([client, ...rest]) => [client.username, ...rest]),
    findPost,
    getAccount,
    press: (name: string) =>
      Array.from(modal.contentEl.querySelectorAll('button'))
        .find(button => (button.getAttribute('aria-label') ?? button.textContent) === name)
        ?.click(),
    /** Adds a row and fills it in. */
    addBeneficiary(account: string, percent: string) {
      this.press('Add beneficiary');
      const number = modal.contentEl.querySelectorAll('[data-name^="Beneficiary "]').length;
      const [first, second] = Array.from(
        find(`[data-name="Beneficiary ${number}"]`).querySelectorAll('input'),
      );
      for (const [input, value] of [
        [first, account],
        [second, percent],
      ] as const) {
        input.value = value;
        input.dispatchEvent(new Event('input'));
      }
    },
    split: () => find('.steem-plugin__split').textContent,
    answer: (next: Answer) => (current = next),
    button: () => find<HTMLButtonElement>('.mod-cta'),
    accountStatus: () => modal.contentEl.querySelectorAll('.steem-plugin__status')[0].textContent,
    status: () => modal.contentEl.querySelectorAll('.steem-plugin__status')[1],
    select,
    options: (name: string) =>
      Object.fromEntries(Array.from(select(name).options, ({ value, text }) => [value, text])),
    change,
    choose: (account: string) => change('Account', account, 'change'),
    type: (value: string) => change('Permlink', value),
  };
}

/** Presses "Preview" and returns the window that opens. */
function openPreview(modal: SubmitConfirmModal) {
  const opened = vi.spyOn(PreviewModal.prototype, 'onOpen');
  const buttons = Array.from(modal.contentEl.querySelectorAll('button'));
  const button = buttons.find(({ textContent }) => textContent === 'Preview')!;
  button.click();
  const preview = opened.mock.contexts.at(-1) as PreviewModal;
  return {
    preview,
    button,
    text: () => preview.contentEl.textContent ?? '',
    source: () => preview.contentEl.querySelector('pre')?.textContent,
    press: (name: string) =>
      Array.from(preview.contentEl.querySelectorAll('button'))
        .find(({ textContent }) => textContent === name)
        ?.click(),
  };
}

/** Promises that the test settles, by name, in the order it wants. */
function later<T>() {
  const answers: Record<string, (value: T) => void> = {};
  return { answers, wait: (name: string) => new Promise<T>(resolve => (answers[name] = resolve)) };
}

beforeEach(() => {
  mockNotice.mockClear();
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => void vi.useRealTimers());

const onSteemit = (changes: Partial<SteemitContent> = {}): SteemitContent => ({
  author: 'tester',
  permlink: 'p',
  category: 'hive-9',
  parent_author: '',
  parent_permlink: 'hive-9',
  title: 'Old title',
  body: 'Old body',
  json_metadata: '{"tags":["x"]}',
  ...changes,
});

describe('community options', () => {
  const failing = async () => {
    throw new Error('offline');
  };
  const categories = async (category: string, communities?: Setup['communities']) =>
    (await open(null, { post: { category }, communities })).options('Community');

  it.each([
    ['hive-101145', 'hive-101145'],
    ['kr', 'My blog (kr)'],
  ])('keeps %s when the list cannot be loaded', async (category, label) => {
    expect(await categories(category, failing)).toEqual({ '': 'My blog', [category]: label });
  });

  it.each([
    ['hive-101145', 'hive-101145'],
    ['kr', 'My blog (kr)'],
    ['hive-mind', 'My blog (hive-mind)'],
    ['hive-1', 'Subscribed'],
  ])('labels the current category %s', async (category, label) => {
    expect(await categories(category)).toEqual({
      '': 'My blog',
      'hive-1': 'Subscribed',
      [category]: label,
    });
  });

  it('offers only the blog and the communities without a category', async () => {
    expect(await categories('')).toEqual({ '': 'My blog', 'hive-1': 'Subscribed' });
    expect(await categories('', failing)).toEqual({ '': 'My blog' });
  });
});

describe('new post or update', () => {
  it('publishes a new post with the chosen category and rewards', async () => {
    const { button, status, select, sent, modal } = await open(null);
    expect(modal.titleEl.textContent).toBe('Publish to Steemit');
    expect(button().textContent).toBe('Publish');
    expect(status().textContent).toContain('new post');
    expect(select('Rewards').disabled).toBe(false);

    button().click();
    await settle();
    expect(sent()).toEqual([['tester', note, { rewardType: RewardType.SP }]]);
  });

  it('presents an update, with a link and without the choices that cannot change', async () => {
    const existing = onSteemit();
    const { button, status, select, sent, modal } = await open(existing);
    expect(modal.titleEl.textContent).toBe('Update post on Steemit');
    expect(button().textContent).toBe('Update');
    expect(status().querySelector('a')?.getAttribute('href')).toBe('https://steemit.com/@tester/p');
    expect(status().textContent).not.toContain('differs');
    expect(select('Rewards').disabled).toBe(true);
    expect(select('Rewards').value).toBe('');
    expect(select('Community').disabled).toBe(true);
    expect(select('Community').value).toBe('hive-9');

    button().click();
    await settle();
    expect(sent()).toEqual([
      ['tester', { ...note, category: 'hive-9' }, { rewardType: RewardType.SP }, existing],
    ]);
  });

  it('lets the user decide when the lookup fails', async () => {
    const { button, status, onSubmit } = await open(new Error('offline'));
    expect(button().textContent).toBe('Publish anyway');
    expect(status().textContent).toContain('Could not check');
    button().click();
    await settle();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('gives up on a lookup that never ends', async () => {
    const { button, status } = await open(() => new Promise<Answer>(() => {}));
    expect(button().disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(status().textContent).toContain('Could not check');
    expect(button().disabled).toBe(false);
  });

  it.each<[string, Answer, string]>([
    ['a new post', null, 'Publish anyway'],
    ['an update', onSteemit(), 'Update anyway'],
    ['an unknown state', new Error('offline'), 'Publish anyway'],
  ])('keeps the private text warning for %s', async (_state, answer, label) => {
    const { button, modal } = await open(answer, { options: { warnings: ['secret in "n"'] } });
    expect(button().textContent).toBe(label);
    expect(modal.contentEl.textContent).toContain('may include private text');
    expect(modal.contentEl.textContent).toContain('secret in "n"');
  });

  it('does not publish over a comment', async () => {
    const { button, status, modal, onSubmit } = await open(onSteemit({ parent_author: 'other' }));
    expect(status().textContent).toContain('comment');
    expect(button().disabled).toBe(true);
    await modal.handleSubmit();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('follows the permlink and drops a late answer for an earlier one', async () => {
    const answers: Record<string, (answer: Answer) => void> = {};
    const { button, type, select, findPost } = await open(
      permlink => new Promise<Answer>(resolve => (answers[permlink] = resolve)),
    );
    type('q');
    expect(button().disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(400);
    expect(findPost.mock.calls).toEqual([['p'], ['q']]);

    answers.q(onSteemit({ permlink: 'q' }));
    await settle();
    expect(button().textContent).toBe('Update');
    answers.p(null);
    await settle();
    expect(button().textContent).toBe('Update');

    type('r');
    await vi.advanceTimersByTimeAsync(400);
    answers.r(null);
    await settle();
    expect(button().textContent).toBe('Publish');
    expect(select('Rewards').disabled).toBe(false);
    expect(select('Rewards').value).toBe(RewardType.SP);
    expect(select('Community').value).toBe('kr');
  });

  it.each<[string, Answer, Answer, string]>([
    ['appeared', null, onSteemit(), 'Update'],
    ['appeared after a failed lookup', new Error('offline'), onSteemit(), 'Update'],
    ['disappeared', onSteemit(), null, 'Publish'],
    ['changed', onSteemit(), onSteemit({ body: 'Edited' }), 'Update'],
    ['got other metadata', onSteemit(), onSteemit({ json_metadata: '{}' }), 'Update'],
  ])(
    'asks again when the post %s while the window was open',
    async (_case, before, after, label) => {
      const { button, onSubmit, answer } = await open(before);
      answer(after);
      button().click();
      await settle();
      expect(onSubmit).not.toHaveBeenCalled();
      expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Nothing was sent'));
      expect(button().textContent).toBe(label);

      button().click();
      await settle();
      expect(onSubmit).toHaveBeenCalledTimes(1);
    },
  );

  describe('inputs', () => {
    type Window = Awaited<ReturnType<typeof open>>;
    const inputs = ['Account', 'Community', 'Permlink', 'Title', 'Tags', 'Rewards'];
    const locked = ({ modal }: Window) =>
      inputs.filter(
        name =>
          modal.contentEl.querySelector<HTMLInputElement>(
            `[data-name="${name}"] :is(input, select)`,
          )?.disabled,
      );
    const slow = () => {
      const answers: ((answer: Answer) => void)[] = [];
      return { answers, lookUp: () => new Promise<Answer>(resolve => answers.push(resolve)) };
    };

    it.each<[string, Answer, Partial<SteemitPost>, string[]]>([
      ['a new post', null, { category: '' }, []],
      ['a new post with a category', null, {}, []],
      ['an update', onSteemit(), { category: '' }, ['Community', 'Rewards']],
      ['a failed check', new Error('offline'), { category: '' }, []],
    ])('are locked during the last check only: %s', async (_case, after, post, expected) => {
      const { answers, lookUp } = slow();
      const window = await open(lookUp, { post, names: ['tester', 'second'] });
      expect(locked(window)).toEqual([]);
      // Not the state after the last check, so that nothing is sent.
      answers[0](onSteemit({ body: 'Before' }));
      await settle();

      window.button().click();
      expect(locked(window)).toEqual(inputs);
      answers[1](after);
      await settle();
      expect(window.onSubmit).not.toHaveBeenCalled();
      expect(locked(window)).toEqual(expected);
    });

    it('stay usable while the permlink is edited', async () => {
      const window = await open(slow().lookUp, { post: { category: '' } });
      window.type('q');
      expect(locked(window)).toEqual([]);
      await vi.advanceTimersByTimeAsync(400);
      expect(window.findPost).toHaveBeenCalledTimes(2);
      expect(locked(window)).toEqual([]);
    });

    it('are usable again when the post could not be handed over', async () => {
      const window = await open(null, { post: { category: '' } });
      window.onSubmit.mockImplementationOnce(() => {
        throw new Error('broken');
      });
      window.button().click();
      await settle();
      expect(locked(window)).toEqual([]);
      expect(window.button().textContent).toBe('Publish');
      expect(window.button().disabled).toBe(false);
    });
  });

  it('does not stay on checking when the answer cannot be compared', async () => {
    const { button, status } = await open(onSteemit({ title: undefined }));
    expect(status().textContent).toContain('Could not check');
    expect(button().disabled).toBe(false);
  });

  it('sends once for a double click', async () => {
    const { modal, onSubmit } = await open(null);
    await Promise.all([modal.handleSubmit(), modal.handleSubmit()]);
    await modal.handleSubmit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the window is closed or the permlink edited during the last check', async () => {
    const closed = await open(null);
    const submitted = closed.modal.handleSubmit();
    closed.modal.close();
    await submitted;
    expect(closed.onSubmit).not.toHaveBeenCalled();

    const edited = await open(null);
    edited.button().click();
    edited.type('q');
    await vi.advanceTimersByTimeAsync(400);
    expect(edited.onSubmit).not.toHaveBeenCalled();
    expect(edited.button().textContent).toBe('Publish');
  });

  describe('compared with the last published version', () => {
    const record = postRecord(onSteemit());

    it('says nothing when it is unchanged', async () => {
      const { button, status } = await open(onSteemit({ body: 'Old body\n' }), {
        options: { record },
      });
      expect(status().textContent).not.toContain('differs');
      expect(button().textContent).toBe('Update');
    });

    it('warns after an edit on Steemit', async () => {
      const { button, status } = await open(onSteemit({ body: 'Edited' }), { options: { record } });
      expect(status().textContent).toContain('differs');
      expect(button().textContent).toBe('Update anyway');
    });

    it.each([
      ['is missing', undefined],
      ['belongs to another post', record.replace('/p#', '/other#')],
      ['is not text', { a: 1 }],
    ])('says nothing when the record %s', async (_case, other) => {
      const { status } = await open(onSteemit({ body: 'Edited' }), { options: { record: other } });
      expect(status().textContent).not.toContain('differs');
    });

    it('says nothing when Steemit already has the text of the note', async () => {
      const sent = new SteemitClient('tester').createCommentOperation(note, onSteemit());
      const { status } = await open(onSteemit(sent), { options: { record } });
      expect(status().textContent).not.toContain('differs');
    });

    it('takes care when a published post is not found, and sends the chosen rewards', async () => {
      const { button, status, select, sent } = await open(null, { options: { record } });
      expect(status().textContent).toContain('published only moments ago');
      expect(status().textContent).toContain('may replace it');
      expect(status().classList.contains('steem-plugin__warning')).toBe(true);
      expect(button().textContent).toBe('Publish anyway');
      expect(select('Rewards').disabled).toBe(false);

      button().click();
      await settle();
      expect(sent()).toEqual([['tester', note, { rewardType: RewardType.SP }]]);
    });

    it('asks again when a post that was not found turns up', async () => {
      const { button, onSubmit, answer } = await open(null, { options: { record } });
      answer(onSteemit());
      button().click();
      await settle();
      expect(onSubmit).not.toHaveBeenCalled();
      expect(button().textContent).toBe('Update');
    });
  });
});

describe('the account', () => {
  const names = ['tester', 'second'];
  const byAccount = (posts: Record<string, Answer>) => async (_permlink: string, account: string) =>
    posts[account] ?? null;
  const postOf = (author: string): SteemitContent => ({
    author,
    permlink: 'p',
    category: 'hive-9',
    parent_permlink: 'hive-9',
    title: `Post of ${author}`,
    body: 'Body',
    json_metadata: '{}',
  });

  it('is plain text when there is nothing to choose', async () => {
    const { modal, select, button, connect } = await open(null);
    expect(modal.contentEl.querySelector('[data-name="Account"]')?.textContent).toBe('tester');
    expect(select('Account')).toBeNull();
    expect(button().disabled).toBe(false);
    expect(connect.mock.calls).toEqual([['tester']]);
  });

  it('is not the focused field, where a stray key press would change it', async () => {
    const { modal } = await open(null, { names });
    document.body.append(modal.titleEl, modal.contentEl);
    modal.open();
    expect(document.activeElement).toBe(modal.titleEl);
    modal.titleEl.remove();
    modal.contentEl.remove();
  });

  it('does not check a key again that was checked before the window opened', async () => {
    const { connect, button } = await open(null, { options: { first: connected('tester') } });
    expect(connect).not.toHaveBeenCalled();
    expect(button().disabled).toBe(false);
  });

  it('starts with the given account and publishes from the chosen one', async () => {
    const { options, select, choose, button, sent, status, findPost } = await open(
      byAccount({ tester: postOf('tester') }),
      { names },
    );
    expect(options('Account')).toEqual({ tester: 'tester', second: 'second' });
    expect(select('Account').value).toBe('tester');
    expect(button().textContent).toBe('Update');

    choose('second');
    expect(button().disabled).toBe(true);
    await settle();
    expect(status().textContent).toContain('new post');
    expect(findPost.mock.contexts.map(client => (client as SteemitClient).username)).toEqual(names);
    button().click();
    await settle();
    expect(sent()).toEqual([['second', note, { rewardType: RewardType.SP }]]);
  });

  it('uses the first account again after a change of mind', async () => {
    const { choose, button, sent } = await open(null, { names });
    choose('second');
    await settle();
    choose('tester');
    await settle();
    button().click();
    await settle();
    expect(sent().map(([account]) => account)).toEqual(['tester']);
  });

  it('keeps what the user typed and chose', async () => {
    const post = { category: '', permlink: 'p' };
    const { modal, change, choose, options, select, button, sent } = await open(null, {
      names,
      post,
      communities: async account =>
        account === 'tester'
          ? subscribed
          : [{ name: 'hive-2', title: 'Two', role: 'guest', context: '' }],
    });
    change('Community', 'hive-1', 'change');
    change('Title', 'New title');
    change('Tags', 'x y');
    change('Rewards', RewardType.DP, 'change');
    change('Permlink', 'q');
    choose('second');
    await settle();

    const value = (name: string) =>
      modal.contentEl.querySelector<HTMLInputElement>(`[data-name="${name}"] input`)?.value;
    expect(['Permlink', 'Title', 'Tags'].map(value)).toEqual(['q', 'New title', 'x y']);
    // Not joined by the second account.
    expect(select('Community').value).toBe('hive-1');
    expect(options('Community')).toEqual({
      '': 'My blog',
      'hive-1': 'Subscribed',
      'hive-2': 'Two',
    });
    button().click();
    await settle();
    expect(sent()).toEqual([
      [
        'second',
        { ...note, category: 'hive-1', permlink: 'q', title: 'New title', tags: 'x y' },
        { rewardType: RewardType.DP },
      ],
    ]);
  });

  it.each([
    ['of the note', { category: 'hive-7', permlink: '' }, undefined],
    ['of the settings', { category: '', permlink: '' }, 'hive-7'],
  ])('keeps offering the first category %s after another choice', async (_case, post, category) => {
    const { change, type, choose, options, select, button, sent } = await open(null, {
      names,
      post,
      category,
    });
    const offered = { '': 'My blog', 'hive-7': 'hive-7', 'hive-1': 'Subscribed' };
    expect(select('Community').value).toBe('hive-7');
    change('Community', '', 'change');
    type('q');
    await vi.advanceTimersByTimeAsync(400);
    expect(options('Community')).toEqual(offered);
    choose('second');
    await settle();
    expect(options('Community')).toEqual(offered);
    expect(select('Community').value).toBe('');

    change('Community', 'hive-7', 'change');
    button().click();
    await settle();
    expect(sent()).toMatchObject([['second', { category: 'hive-7' }, {}]]);
  });

  describe('the community', () => {
    const recordOf = (account: string) => `${account}/p#0123456789abcdef`;
    const offline = new Error('offline');

    it.each([
      ['the note', 'hive-7', undefined],
      ['the settings', '', 'hive-7'],
    ])('can be chosen for a new post with a category from %s', async (_case, own, category) => {
      const { select, change, button, sent } = await open(null, {
        post: { category: own },
        category,
      });
      expect(select('Community').value).toBe('hive-7');
      expect(select('Community').disabled).toBe(false);
      change('Community', 'hive-1', 'change');
      button().click();
      await settle();
      expect(sent()).toMatchObject([['tester', { category: 'hive-1' }, {}]]);
    });

    it.each<[string, Answer, string, string, string | undefined, boolean]>([
      ['a missing post', null, recordOf('tester'), 'hive-7', undefined, true],
      ['a failed lookup', offline, recordOf('tester'), 'hive-7', undefined, true],
      ['a missing post, category of the settings', null, recordOf('tester'), '', 'hive-7', false],
      [
        'a failed lookup, category of the settings',
        offline,
        recordOf('tester'),
        '',
        'hive-7',
        false,
      ],
      ['a failed lookup without a record', offline, '', 'hive-7', undefined, false],
      ['a record of another account', null, recordOf('second'), 'hive-7', undefined, false],
      [
        'a record of another permlink',
        offline,
        'tester/q#0123456789abcdef',
        'hive-7',
        undefined,
        false,
      ],
    ])(
      'is locked only if the post may exist: %s',
      async (_case, answer, record, own, category, locked) => {
        const { select, button, sent } = await open(answer, {
          names,
          post: { category: own },
          category,
          options: { record },
        });
        expect(select('Community').disabled).toBe(locked);
        expect(select('Community').value).toBe('hive-7');
        button().click();
        await settle();
        expect(sent()).toMatchObject([['tester', { category: 'hive-7' }, {}]]);
      },
    );

    it('is decided again for another permlink or account, and keeps the choice', async () => {
      const { select, change, choose, type, button, sent } = await open(null, {
        names,
        post: { category: 'hive-7' },
        options: { record: recordOf('tester') },
      });
      const state = () => [select('Community').value, select('Community').disabled];
      expect(state()).toEqual(['hive-7', true]);

      type('q');
      await vi.advanceTimersByTimeAsync(400);
      expect(state()).toEqual(['hive-7', false]);
      change('Community', 'hive-1', 'change');

      // The post that may exist has the category of the note, not the later choice.
      type('p');
      await vi.advanceTimersByTimeAsync(400);
      expect(state()).toEqual(['hive-7', true]);
      choose('second');
      await settle();
      expect(state()).toEqual(['hive-1', false]);
      button().click();
      await settle();
      expect(sent()).toMatchObject([['second', { category: 'hive-1' }, {}]]);
    });

    it('sends the category that is shown for a post that may exist', async () => {
      const { change, type, button, sent } = await open(null, {
        post: { category: 'hive-7' },
        options: { record: recordOf('tester') },
      });
      type('q');
      await vi.advanceTimersByTimeAsync(400);
      change('Community', 'hive-1', 'change');
      type('p');
      await vi.advanceTimersByTimeAsync(400);
      button().click();
      await settle();
      expect(sent()).toMatchObject([['tester', { category: 'hive-7' }, {}]]);
    });

    it('keeps the choice when an update was shown in between', async () => {
      const { select, change, choose, button, sent } = await open(
        byAccount({ second: postOf('second') }),
        { names, post: { category: 'hive-7' } },
      );
      change('Community', 'hive-1', 'change');
      choose('second');
      await settle();
      expect([select('Community').value, select('Community').disabled]).toEqual(['hive-9', true]);
      choose('tester');
      await settle();
      expect([select('Community').value, select('Community').disabled]).toEqual(['hive-1', false]);
      button().click();
      await settle();
      expect(sent()).toMatchObject([['tester', { category: 'hive-1' }, {}]]);
    });
  });

  it('shows the community of the user again after an update of another account', async () => {
    const { choose, select } = await open(byAccount({ tester: postOf('tester') }), {
      names,
      post: { category: '' },
    });
    expect(select('Community').value).toBe('hive-9');
    choose('second');
    expect(select('Community').value).toBe('');
    await settle();
    expect(select('Community').disabled).toBe(false);
    expect(select('Rewards').value).toBe(RewardType.SP);
  });

  describe('drops a late answer for the account before it', () => {
    it('about the key', async () => {
      const { answers, wait } = later<Connection>();
      const { choose, button, accountStatus, status, sent } = await open(null, {
        names,
        options: { connect: wait },
      });
      expect(button().disabled).toBe(true);
      expect(status().textContent).toContain('Checking the posting key');
      choose('second');
      await settle();
      answers.tester(refused('wrong key of tester'));
      await settle();
      expect(accountStatus()).toBe('');
      expect(button().disabled).toBe(true);
      answers.second(connected('second'));
      await settle();
      button().click();
      await settle();
      expect(sent().map(([account]) => account)).toEqual(['second']);
    });

    it('about the key, when the newer answer came first', async () => {
      const { answers, wait } = later<Connection>();
      const { choose, button, accountStatus, sent } = await open(null, {
        names,
        options: { connect: wait },
      });
      choose('second');
      answers.second(refused('wrong key of second'));
      await settle();
      answers.tester(connected('tester'));
      await settle();
      expect(accountStatus()).toBe('wrong key of second');
      expect(button().disabled).toBe(true);
      expect(sent()).toEqual([]);
    });

    it.each([
      ['older', 'newer'],
      ['newer', 'older'],
    ])('about the communities: %s, then %s', async (...order) => {
      const { answers, wait } = later<MyCommunity[]>();
      const { choose, options } = await open(null, { names, communities: wait });
      choose('second');
      await settle();
      const list = (name: string) => [{ name, title: name, role: '', context: '' }];
      const answer = {
        older: () => answers.tester(list('hive-1')),
        newer: () => answers.second(list('hive-2')),
      };
      for (const which of order as ('older' | 'newer')[]) {
        answer[which]();
        await settle();
      }
      expect(options('Community')).toEqual({
        '': 'My blog',
        kr: 'My blog (kr)',
        'hive-2': 'hive-2',
      });
    });

    it.each([
      ['older', 'newer'],
      ['newer', 'older'],
    ])('about the post: %s, then %s', async (...order) => {
      const { answers, wait } = later<Answer>();
      const { choose, status, button } = await open((_permlink, account) => wait(account), {
        names,
      });
      choose('second');
      await settle();
      const answer = {
        older: () => answers.tester(postOf('tester')),
        newer: () => answers.second(null),
      };
      for (const which of order as ('older' | 'newer')[]) {
        answer[which]();
        await settle();
        expect(status().textContent).not.toContain('Post of tester');
        if (which === 'older' && order[0] === 'older') expect(button().disabled).toBe(true);
      }
      expect(button().textContent).toBe('Publish');
      expect(button().disabled).toBe(false);
    });

    it('about the communities, when loading failed', async () => {
      let fail = (_error: Error) => {};
      const { choose } = await open(null, {
        names,
        communities: account =>
          account === 'tester'
            ? new Promise((_, reject) => (fail = reject))
            : Promise.resolve(subscribed),
      });
      choose('second');
      fail(new Error('offline'));
      await settle();
      expect(mockNotice).not.toHaveBeenCalled();
    });
  });

  it('looks an edited permlink up once under the new account', async () => {
    const { type, choose, findPost } = await open(null, { names });
    findPost.mockClear();
    type('q');
    choose('second');
    await vi.advanceTimersByTimeAsync(1000);
    expect(findPost.mock.calls).toEqual([['q']]);
    expect((findPost.mock.contexts[0] as SteemitClient).username).toBe('second');
  });

  it('says what is wrong with the key, cannot publish, and lets the user choose', async () => {
    const { modal, button, accountStatus, status, choose, onSubmit, sent } = await open(null, {
      names,
      options: {
        connect: async account =>
          account === 'tester' ? refused('no key of tester') : connected(account),
      },
    });
    expect(accountStatus()).toBe('no key of tester');
    expect(status().textContent).toBe('');
    expect(button().disabled).toBe(true);
    await modal.handleSubmit();
    expect(onSubmit).not.toHaveBeenCalled();

    choose('second');
    await settle();
    expect(accountStatus()).toBe('');
    button().click();
    await settle();
    expect(sent().map(([account]) => account)).toEqual(['second']);
  });

  it('cannot publish when the check of the key fails in an unexpected way', async () => {
    const connect = async () => {
      throw new Error('broken');
    };
    const { button, accountStatus } = await open(null, { names, options: { connect } });
    expect(accountStatus()).toContain('could not be checked');
    expect(button().disabled).toBe(true);
  });

  it('can publish when Steem could not check the key, and says so', async () => {
    const connect = async (account: string) => connected(account, 'could not reach Steem');
    const { button, accountStatus } = await open(null, { names, options: { connect } });
    expect(accountStatus()).toBe('could not reach Steem');
    expect(button().disabled).toBe(false);
  });

  it('starts with an account that is not listed, asks nothing about it, and cannot publish', async () => {
    const communities = vi.fn(async () => subscribed);
    const { modal, connect, findPost, button, accountStatus, options, type, choose, sent } =
      await open(null, {
        communities,
        options: { account: 'former', noteAccount: 'former' },
      });
    expect(options('Account')).toEqual({ tester: 'tester', former: 'former' });
    expect(accountStatus()).toContain('published as "former", which is not in the plugin settings');
    type('q');
    await vi.advanceTimersByTimeAsync(400);
    expect(button().disabled).toBe(true);
    await modal.handleSubmit();
    for (const ask of [connect, findPost, communities]) expect(ask).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);

    choose('tester');
    await settle();
    expect(accountStatus()).toContain('published as "former". Publishing as "tester" creates');
    expect(button().textContent).toBe('Publish anyway');
    button().click();
    await settle();
    expect(sent().map(([account]) => account)).toEqual(['tester']);
  });

  it('warns only when another account than that of the note is chosen', async () => {
    const { button, accountStatus, choose } = await open(
      byAccount({ tester: postOf('tester'), second: postOf('second') }),
      { names, options: { noteAccount: 'tester' } },
    );
    expect(accountStatus()).toBe('');
    expect(button().textContent).toBe('Update');
    choose('second');
    await settle();
    expect(accountStatus()).toContain('The post of "tester" stays as it is.');
    expect(button().textContent).toBe('Update anyway');
    choose('tester');
    await settle();
    expect(accountStatus()).toBe('');
    expect(button().textContent).toBe('Update');
  });

  it('cannot be changed during the last check', async () => {
    const answers: ((answer: Answer) => void)[] = [];
    const { choose, select, button, connect, sent } = await open(
      () => new Promise<Answer>(resolve => answers.push(resolve)),
      { names },
    );
    answers[0](null);
    await settle();
    button().click();
    expect(select('Account').disabled).toBe(true);
    // Even if something changes the disabled field.
    choose('second');
    button().click();
    await settle();
    expect(connect.mock.calls).toEqual([['tester']]);
    answers[1](null);
    await settle();
    expect(answers).toHaveLength(2);
    expect(sent().map(([account]) => account)).toEqual(['tester']);
  });

  it('sends nothing when the connection signs for another account', async () => {
    const connect = async () => connected('second');
    const { button, onSubmit } = await open(null, { names, options: { connect } });
    button().click();
    await settle();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('sends nothing after the key was replaced, and checks the account again', async () => {
    let isCurrent = true;
    const connect = vi.fn(async (account: string) => ({
      ...connected(account),
      isCurrent: () => isCurrent,
    }));
    const { button, onSubmit } = await open(null, { names, options: { connect } });
    isCurrent = false;
    button().click();
    await settle();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Nothing was sent'));
    expect(connect).toHaveBeenCalledTimes(2);

    isCurrent = true;
    button().click();
    await settle();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('sends nothing after the note was changed, and keeps the window as it is', async () => {
    let isCurrent = true;
    const { change, button, onSubmit, connect, modal } = await open(null, {
      names,
      options: { isNoteCurrent: () => isCurrent },
    });
    change('Title', 'Typed');
    button().click();
    // During the last check.
    isCurrent = false;
    await settle();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('run the command again'));
    expect(connect).toHaveBeenCalledTimes(1);
    expect(modal.postData.title).toBe('Typed');
    expect(button().disabled).toBe(false);
  });

  it('offers the other accounts when the only one was replaced while the window was open', async () => {
    const { settings, button, onSubmit, options, accountStatus } = await open(null, {
      options: { first: { ...connected('tester'), isCurrent: () => false } },
    });
    settings.username = 'second';
    settings.accounts = [{ name: 'second' }];
    button().click();
    await settle();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(options('Account')).toEqual({ second: 'second', tester: 'tester' });
    expect(accountStatus()).toContain('"tester" is not in the plugin settings');
    expect(button().disabled).toBe(true);
  });

  it('does nothing with answers that arrive after the window was closed', async () => {
    const { answers, wait } = later<Connection>();
    const { modal, onSubmit } = await open(null, { names, options: { connect: wait } });
    modal.close();
    answers.tester(connected('tester'));
    await settle();
    await modal.handleSubmit();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('the preview', () => {
  const body = 'b \ud800 \b c';

  it.each([
    ['a new post', null, 'b'],
    ['a text with characters that are not sent', null, body],
    ['a text that has the footer', null, `b\n\n${DEFAULT_FOOTER}\nmore`],
    ['an update', onSteemit(), body],
  ])('shows exactly what is sent for %s', async (_case, existing, text) => {
    vi.mocked(request).mockReset();
    const { modal, onSubmit } = await open(existing, { post: { body: text } });
    const source = openPreview(modal).source();

    await modal.handleSubmit();
    const [client, ...args] = onSubmit.mock.calls[0];
    const node = {
      head_block_number: 1,
      head_block_id: '00'.repeat(20),
      time: '2026-01-01T00:00:00',
      id: 'stub',
      expired: false,
    };
    vi.mocked(request).mockResolvedValue(JSON.stringify({ result: node }));
    const signing = new SteemitClient(client.username, randomWif());
    await signing.publishPost(args[0], args[1], args[2]);
    const calls = vi.mocked(request).mock.calls.map(([call]) => (call as { body: string }).body);
    const { params } = JSON.parse(calls.at(-1)!) as { params: unknown[] };
    const [transaction] = params.flat().slice(-1) as SignedTransaction[];
    expect((transaction.operations[0][1] as CommentOperation).body).toBe(source);
  });

  it('shows the values of the window at that moment, and keeps them', async () => {
    const { modal, change, select, findPost } = await open(null);
    change('Title', 'New title');
    change('Tags', 'x, y');
    change('Community', 'hive-1', 'change');
    const lookups = findPost.mock.calls.length;

    const { preview, text, button } = openPreview(modal);
    expect(text()).toContain('Title: New title');
    expect(text()).toContain('Tags: x, y');
    expect(text()).toContain('Posted to: Subscribed (hive-1)');
    expect(text()).not.toContain('still being checked');

    const focus = vi.spyOn(button, 'focus');
    preview.close();
    expect(focus).toHaveBeenCalled();
    expect(select('Community').value).toBe('hive-1');
    expect(modal.postData).toMatchObject({ title: 'New title', tags: 'x, y', category: 'hive-1' });
    expect(findPost).toHaveBeenCalledTimes(lookups);
  });

  it('shows the main tag, and that of the post for an update', async () => {
    const blog = await open(null, { post: { category: '', tags: 'x, y' } });
    expect(openPreview(blog.modal).text()).toContain('Posted to: My blog (x)');
    const update = await open(onSteemit());
    expect(openPreview(update.modal).text()).toContain('Posted to: hive-9');
  });

  it('is available during the checks and does not disturb them', async () => {
    const { answers, wait } = later<Connection>();
    const lookup = later<Answer>();
    const { modal, button } = await open(() => lookup.wait('post'), {
      options: { connect: () => wait('key') },
    });
    const { text } = openPreview(modal);
    expect(text()).toContain('still being checked');
    answers.key(connected('tester'));
    lookup.answers.post(null);
    await settle();
    expect(button().textContent).toBe('Publish');
  });

  it('shows the warnings', async () => {
    const { modal } = await open(null, { options: { warnings: ['secret in "n"'] } });
    expect(openPreview(modal).text()).toContain('secret in "n"');
  });

  it('closes with the window below', async () => {
    const { modal } = await open(null);
    const { preview } = openPreview(modal);
    modal.close();
    expect(preview.contentEl.childNodes).toHaveLength(0);
  });

  it('renders only when the user asks for it, once, and releases it', async () => {
    const render = vi.mocked(MarkdownRenderer.render).mockReset();
    render.mockImplementation(async (_app, text, el) => {
      el.append(text);
      void takePost(el, {} as MarkdownPostProcessorContext);
    });
    const { modal } = await open(null, { options: { path: 'n.md' } });
    const { preview, press, text, source } = openPreview(modal);
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).not.toHaveBeenCalled();

    press('Rendered');
    await vi.advanceTimersByTimeAsync(1000);
    press('Source');
    press('Rendered');
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).toHaveBeenCalledOnce();
    expect(render.mock.calls[0][1]).toBe(source());
    expect(render.mock.calls[0][3]).toBe('n.md');
    expect(text()).toContain('Steemit can show the post differently');
    expect(preview.contentEl.querySelector('.markdown-rendered')?.textContent).toBe(source());

    const unload = vi.spyOn(render.mock.calls[0][4], 'unload');
    preview.close();
    expect(unload).toHaveBeenCalled();
    expect(preview.contentEl.childNodes).toHaveLength(0);
  });

  it('does not render after it was closed, and tells when it cannot', async () => {
    const render = vi.mocked(MarkdownRenderer.render).mockReset();
    const { modal } = await open(null);
    const first = openPreview(modal);
    first.press('Rendered');
    first.preview.close();
    await vi.advanceTimersByTimeAsync(1000);
    expect(render).not.toHaveBeenCalled();

    const second = openPreview(modal);
    second.press('Rendered');
    await vi.advanceTimersByTimeAsync(1000);
    expect(second.text()).toContain('could not be rendered');
  });
});

describe('beneficiaries', () => {
  const rows = [
    { account: 'bob', weight: 1000 },
    { account: 'carol', weight: 2550 },
  ];
  const SPLIT = '@tester 64.5% · @bob 10% · @carol 25.5% of the author rewards';
  const addTwo = (window: Awaited<ReturnType<typeof open>>) => {
    window.addBeneficiary('@carol', '25.5');
    window.addBeneficiary(' bob ', '10');
  };

  it('has none at first, and then shows and sends nothing about them', async () => {
    const { button, split, sent, getAccount } = await open(null);
    expect(split()).toBe('');
    button().click();
    await settle();
    expect(sent()).toEqual([['tester', note, { rewardType: RewardType.SP }]]);
    expect(getAccount).not.toHaveBeenCalled();
  });

  it('shows the split and sends the rows that it was made from, sorted', async () => {
    const window = await open(null);
    addTwo(window);
    expect(window.split()).toContain(SPLIT);
    expect(window.split()).toContain('cannot be changed after publishing');
    window.button().click();
    await settle();
    expect(window.getAccount.mock.calls).toEqual([['bob'], ['carol']]);
    expect(window.sent()).toEqual([
      ['tester', note, { rewardType: RewardType.SP, beneficiaries: rows }],
    ]);
  });

  it('shows the split in the preview', async () => {
    const window = await open(null);
    addTwo(window);
    expect(openPreview(window.modal).text()).toContain(SPLIT);
  });

  it('refuses a declined payout with a row', async () => {
    const window = await open(null);
    addTwo(window);
    window.change('Rewards', RewardType.DP, 'change');
    expect(window.split()).toContain('declines its payout cannot have beneficiaries');
    window.button().click();
    await settle();
    expect(window.onSubmit).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('declines its payout'));
  });

  it.each<[string, string, string, string]>([
    ['the author', 'tester', '1', 'is the author'],
    ['no account', '', '1', 'enter an account name'],
    ['a comma', 'bob', '1,5', 'enter a percentage'],
  ])('sends and looks up nothing with %s', async (_case, account, percent, message) => {
    const window = await open(null);
    window.addBeneficiary(account, percent);
    expect(window.split()).toContain(message);
    window.findPost.mockClear();
    window.button().click();
    await settle();
    expect(window.onSubmit).not.toHaveBeenCalled();
    expect(window.findPost).not.toHaveBeenCalled();
    expect(window.getAccount).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining(message));
  });

  it.each<[string, () => Promise<Authorities | null>, string]>([
    ['is missing', async () => null, 'there is no account "bob"'],
    [
      'cannot be looked up',
      async () => {
        throw new Error('offline');
      },
      'could not be looked up',
    ],
    ['never gets an answer', () => new Promise(() => {}), 'could not be looked up'],
    [
      'gets the answer for another one',
      async () => ({ name: 'eve' }) as unknown as Authorities,
      'could not be looked up',
    ],
  ])('sends nothing when an account %s', async (_case, lookUp, message) => {
    const window = await open(null);
    window.addBeneficiary('bob', '10');
    window.getAccount.mockImplementation(lookUp);
    window.button().click();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(window.onSubmit).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(
      `Nothing was sent, because ${message === 'could not be looked up' ? 'the beneficiary accounts could not be looked up. Try again' : message}.`,
    );
    expect(window.button().disabled).toBe(false);
  });

  it('locks the rows during the check', async () => {
    const window = await open(null);
    window.addBeneficiary('bob', '10');
    window.getAccount.mockImplementation(() => new Promise(() => {}));
    window.button().click();
    await settle();
    const controls = window.modal.contentEl.querySelectorAll<HTMLInputElement>(
      '[data-name^="Beneficiary"] :is(input, button)',
    );
    expect(Array.from(controls, control => control.disabled)).toEqual([true, true, true]);
  });

  it('checks the author again when the account changes', async () => {
    const window = await open(null, { names: ['tester', 'bob'] });
    window.addBeneficiary('bob', '10');
    expect(window.split()).toContain('@tester 90% · @bob 10%');
    window.choose('bob');
    await settle();
    expect(window.split()).toContain('"bob" is the author');
    window.button().click();
    await settle();
    expect(window.onSubmit).not.toHaveBeenCalled();
  });

  it('sends nothing when the account or its key changes during the lookup', async () => {
    let current = true;
    const first = { ...connected('tester'), isCurrent: () => current };
    const window = await open(null, { options: { first } });
    window.addBeneficiary('bob', '10');
    window.getAccount.mockImplementation(async name => {
      current = false;
      return { name } as unknown as Authorities;
    });
    window.button().click();
    await settle();
    expect(window.onSubmit).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('was changed in the settings'));
  });

  it('asks again when the post appears during the account lookup', async () => {
    const window = await open(null);
    window.addBeneficiary('bob', '10');
    window.getAccount.mockImplementation(async name => {
      window.answer(onSteemit());
      return { name } as unknown as Authorities;
    });
    window.button().click();
    await settle();
    expect(window.onSubmit).not.toHaveBeenCalled();
    expect(window.button().textContent).toBe('Update');
  });

  const existing = () => onSteemit({ beneficiaries: [{ account: 'dave', weight: 500 }] });

  it('shows the split of the post in an update, and sends and looks up none', async () => {
    const window = await open(existing());
    expect(window.split()).toContain('@tester 95% · @dave 5%');
    const add = () =>
      Array.from(window.modal.contentEl.querySelectorAll('button')).find(
        ({ textContent }) => textContent === 'Add beneficiary',
      )!;
    expect(add().disabled).toBe(true);
    window.button().click();
    await settle();
    expect(window.sent()).toEqual([
      ['tester', { ...note, category: 'hive-9' }, { rewardType: RewardType.SP }, existing()],
    ]);
    expect(window.getAccount).not.toHaveBeenCalled();
  });

  it('marks typed rows as not sent in an update, and does not check them', async () => {
    const window = await open(permlink =>
      Promise.resolve(permlink === 'q' ? onSteemit({ permlink: 'q', beneficiaries: [] }) : null),
    );
    window.addBeneficiary('', 'x');
    window.type('q');
    await vi.advanceTimersByTimeAsync(400);
    expect(window.split()).toBe(
      'This post has no beneficiaries.The rows are not sent: an update does not add or change beneficiaries.',
    );
    expect(openPreview(window.modal).text()).toContain('The rows are not sent');
    window.button().click();
    await settle();
    expect(window.onSubmit.mock.calls[0][2]).toEqual({ rewardType: RewardType.SP });
    expect(window.getAccount).not.toHaveBeenCalled();
  });

  it('asks again when the beneficiaries of the post changed', async () => {
    const window = await open(onSteemit({ beneficiaries: [] }));
    window.answer(existing());
    window.button().click();
    await settle();
    expect(window.onSubmit).not.toHaveBeenCalled();
    expect(window.split()).toContain('@dave 5%');
  });

  it('sends the rows when it is not known whether the post exists', async () => {
    const window = await open(new Error('offline'));
    window.addBeneficiary('bob', '10');
    expect(window.split()).toContain('If the post exists');
    window.button().click();
    await settle();
    expect(window.sent()[0][2]).toEqual({
      rewardType: RewardType.SP,
      beneficiaries: [{ account: 'bob', weight: 1000 }],
    });
  });

  it('labels the rows and moves the focus when one is added or removed', async () => {
    const window = await open(null);
    document.body.append(window.modal.contentEl);
    const focused = () =>
      document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent;
    window.press('Add beneficiary');
    expect(focused()).toBe('Beneficiary 1 account');
    window.addBeneficiary('bob', '10');
    window.press('Add beneficiary');
    window.press('Remove beneficiary 2');
    expect(focused()).toBe('Beneficiary 2 account');
    window.press('Remove beneficiary 2');
    expect(focused()).toBe('Beneficiary 1 account');
    window.press('Remove beneficiary 1');
    expect(focused()).toBe('Add beneficiary');
    expect(window.split()).toBe('');
    for (let i = 0; i < 9; i++) window.press('Add beneficiary');
    expect(window.modal.contentEl.querySelectorAll('[data-name^="Beneficiary "]')).toHaveLength(8);
    window.modal.contentEl.remove();
  });
});

describe('SubmitConfirmModal hints about lost links', () => {
  const hints = {
    notPublished: ['<b>Draft</b>'],
    notFound: Array.from({ length: 12 }, (_, i) => `n${i}`),
    headings: [],
    embeds: [],
    files: [],
  };

  it('lists each group with 10 names at most, as text', async () => {
    const { modal, button } = await open(null, { options: { hints } });
    const groups = modal.contentEl.querySelectorAll('.steem-plugin__links');
    expect(groups).toHaveLength(2);
    expect(groups[0].querySelector('li')?.textContent).toBe('<b>Draft</b>');
    expect(groups[0].querySelector('b')).toBeNull();
    expect(groups[1].querySelectorAll('li')).toHaveLength(10);
    expect(groups[1].textContent).toContain('and 2 more');
    expect(button().textContent).toBe('Publish');
  });

  it('shows nothing when there is nothing to say', async () => {
    const empty = { notPublished: [], notFound: [], headings: [], embeds: [], files: [] };
    const { modal } = await open(null, { options: { hints: empty } });
    expect(modal.contentEl.querySelector('.steem-plugin__links')).toBeNull();
  });
});
