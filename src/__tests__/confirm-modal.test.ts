import { postRecord, SteemitClient, SteemitContent } from '../helpers/steemit-client';
import type SteemitPlugin from '../main';
import { RewardType, SteemitPost } from '../types';
import { SubmitConfirmModal } from '../ui/submit_confirm_modal';
import { addObsidianDom } from './helpers/dom';

const mockNotice = vi.hoisted(() => vi.fn());

// The obsidian package ships types only, so the runtime parts are stubbed here.
vi.mock('obsidian', () => {
  class Text {
    inputEl = document.createElement('input');
    setValue(value: string) {
      this.inputEl.value = value;
      return this;
    }
    setPlaceholder() {
      return this;
    }
    setDisabled(disabled: boolean) {
      this.inputEl.disabled = disabled;
      return this;
    }
    onChange(listener: (value: string) => void) {
      this.inputEl.addEventListener('input', () => listener(this.inputEl.value));
      return this;
    }
  }
  class Dropdown {
    selectEl = document.createElement('select');
    addOption(value: string, text: string) {
      this.selectEl.add(new Option(text, value));
      return this;
    }
    addOptions(options: Record<string, string>) {
      for (const [value, text] of Object.entries(options)) this.addOption(value, text);
      return this;
    }
    setValue(value: string) {
      this.selectEl.value = value;
      return this;
    }
    setDisabled(disabled: boolean) {
      this.selectEl.disabled = disabled;
      return this;
    }
    onChange(listener: (value: string) => void) {
      this.selectEl.addEventListener('change', () => listener(this.selectEl.value));
      return this;
    }
  }
  class Button {
    buttonEl = document.createElement('button');
    setButtonText(text: string) {
      this.buttonEl.textContent = text;
      return this;
    }
    setDisabled(disabled: boolean) {
      this.buttonEl.disabled = disabled;
      return this;
    }
    setCta() {
      this.buttonEl.classList.add('mod-cta');
      return this;
    }
    onClick(listener: () => void) {
      this.buttonEl.addEventListener('click', listener);
      return this;
    }
  }
  class Setting {
    el = document.createElement('div');
    descEl = document.createElement('p');
    components: { setDisabled?: (disabled: boolean) => unknown }[] = [];
    constructor(parent: HTMLElement) {
      parent.append(this.el);
      this.el.append(this.descEl);
    }
    setName(name: string) {
      this.el.dataset.name = name;
      return this;
    }
    setDesc(text: string) {
      this.descEl.textContent = text;
      return this;
    }
    setClass() {
      return this;
    }
    setDisabled(disabled: boolean) {
      for (const component of this.components) component.setDisabled?.(disabled);
      return this;
    }
    addText(build: (text: Text) => void) {
      const text = new Text();
      this.el.append(text.inputEl);
      build(text);
      return this;
    }
    addDropdown(build: (dropdown: Dropdown) => void) {
      const dropdown = new Dropdown();
      this.components.push(dropdown);
      this.el.append(dropdown.selectEl);
      build(dropdown);
      return this;
    }
    addButton(build: (button: Button) => void) {
      const button = new Button();
      this.el.append(button.buttonEl);
      build(button);
      return this;
    }
  }
  return {
    Modal: class {
      titleEl = document.createElement('div');
      contentEl = document.createElement('div');
      onClose() {}
      close() {
        this.onClose();
      }
    },
    Setting,
    Notice: class {
      constructor(message: string) {
        mockNotice(message);
      }
    },
    request: vi.fn(),
  };
});

addObsidianDom();

const subscribed = [{ name: 'hive-1', title: 'Subscribed', role: 'guest', context: '' }];
const note: SteemitPost = { category: 'kr', permlink: 'p', title: 't', body: 'b', tags: 'a' };

function categories(category: string, getMyCommunities: () => Promise<unknown>) {
  const client = { getMyCommunities } as unknown as SteemitClient;
  const post = { ...note, category };
  const modal = new SubmitConfirmModal({} as SteemitPlugin, client, post, vi.fn());
  return modal.getCommunityCategories(category);
}

const loaded = async () => subscribed;
const failing = async () => {
  throw new Error('offline');
};

beforeEach(() => {
  mockNotice.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('community options', () => {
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
    expect(await categories(category, loaded)).toEqual({
      '': 'My blog',
      'hive-1': 'Subscribed',
      [category]: label,
    });
  });

  it('offers only the blog and the communities without a category', async () => {
    expect(await categories('', loaded)).toEqual({ '': 'My blog', 'hive-1': 'Subscribed' });
    expect(await categories('', failing)).toEqual({ '': 'My blog' });
  });
});

describe('new post or update', () => {
  type Answer = SteemitContent | null | Error;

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

  async function open(
    answer: Answer | ((permlink: string) => Promise<Answer>),
    { warnings = [] as string[], record = undefined as unknown, post = {} } = {},
  ) {
    let current = answer;
    const client = new SteemitClient('tester');
    vi.spyOn(client, 'getMyCommunities').mockResolvedValue(subscribed);
    const findPost = vi.spyOn(client, 'findPost').mockImplementation(async permlink => {
      const result = typeof current === 'function' ? await current(permlink) : current;
      if (result instanceof Error) throw result;
      return result;
    });
    const callback = vi.fn();
    const modal = new SubmitConfirmModal(
      { settings: { rewardType: RewardType.SP } } as SteemitPlugin,
      client,
      { ...note, ...post },
      callback,
      warnings,
      record,
    );
    await modal.onOpen();
    await settle();
    const find = <T extends HTMLElement>(selector: string) =>
      modal.contentEl.querySelector(selector) as T;
    return {
      modal,
      callback,
      findPost,
      answer: (next: Answer) => (current = next),
      button: () => find<HTMLButtonElement>('.mod-cta'),
      status: () => find('.steem-plugin__status'),
      select: (name: string) => find<HTMLSelectElement>(`[data-name="${name}"] select`),
      type: (value: string) => {
        const input = find<HTMLInputElement>('[data-name="Permlink"] input');
        input.value = value;
        input.dispatchEvent(new Event('input'));
      },
    };
  }

  const settle = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('publishes a new post with the chosen category and rewards', async () => {
    const { button, status, select, callback, modal } = await open(null);
    expect(modal.titleEl.textContent).toBe('Publish to Steemit');
    expect(button().textContent).toBe('Publish');
    expect(status().textContent).toContain('new post');
    expect(select('Rewards').disabled).toBe(false);

    button().click();
    await settle();
    expect(callback.mock.calls).toEqual([[note, { rewardType: RewardType.SP }]]);
  });

  it('presents an update, with a link and without the choices that cannot change', async () => {
    const existing = onSteemit();
    const { button, status, select, callback, modal } = await open(existing);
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
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(
      { ...note, category: 'hive-9' },
      { rewardType: RewardType.SP },
      existing,
    );
  });

  it('lets the user decide when the lookup fails', async () => {
    const { button, status, callback } = await open(new Error('offline'));
    expect(button().textContent).toBe('Publish anyway');
    expect(status().textContent).toContain('Could not check');
    button().click();
    await settle();
    expect(callback).toHaveBeenCalledTimes(1);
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
    const { button, modal } = await open(answer, { warnings: ['secret in "n"'] });
    expect(button().textContent).toBe(label);
    expect(modal.contentEl.textContent).toContain('may include private text');
    expect(modal.contentEl.textContent).toContain('secret in "n"');
  });

  it('does not publish over a comment', async () => {
    const { button, status, modal, callback } = await open(onSteemit({ parent_author: 'other' }));
    expect(status().textContent).toContain('comment');
    expect(button().disabled).toBe(true);
    await modal.handleSubmit();
    expect(callback).not.toHaveBeenCalled();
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
      const { button, callback, answer } = await open(before);
      answer(after);
      button().click();
      await settle();
      expect(callback).not.toHaveBeenCalled();
      expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Nothing was sent'));
      expect(button().textContent).toBe(label);

      button().click();
      await settle();
      expect(callback).toHaveBeenCalledTimes(1);
    },
  );

  describe('inputs', () => {
    type Window = Awaited<ReturnType<typeof open>>;
    const inputs = ['Community', 'Permlink', 'Title', 'Tags', 'Rewards'];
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
      ['a new post with a fixed community', null, {}, ['Community']],
      ['an update', onSteemit(), { category: '' }, ['Community', 'Rewards']],
      ['a failed check', new Error('offline'), { category: '' }, []],
    ])('are locked during the last check only: %s', async (_case, after, post, expected) => {
      const { answers, lookUp } = slow();
      const window = await open(lookUp, { post });
      const before = post.category === '' ? [] : ['Community'];
      expect(locked(window)).toEqual(before);
      // Not the state after the last check, so that nothing is sent.
      answers[0](onSteemit({ body: 'Before' }));
      await settle();

      window.button().click();
      expect(locked(window)).toEqual(inputs);
      answers[1](after);
      await settle();
      expect(window.callback).not.toHaveBeenCalled();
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
      window.callback.mockImplementationOnce(() => {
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
    const { modal, callback } = await open(null);
    await Promise.all([modal.handleSubmit(), modal.handleSubmit()]);
    await modal.handleSubmit();
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the window is closed or the permlink edited during the last check', async () => {
    const closed = await open(null);
    const submitted = closed.modal.handleSubmit();
    closed.modal.close();
    await submitted;
    expect(closed.callback).not.toHaveBeenCalled();

    const edited = await open(null);
    edited.button().click();
    edited.type('q');
    await vi.advanceTimersByTimeAsync(400);
    expect(edited.callback).not.toHaveBeenCalled();
    expect(edited.button().textContent).toBe('Publish');
  });

  describe('compared with the last published version', () => {
    const record = postRecord(onSteemit());

    it('says nothing when it is unchanged', async () => {
      const { button, status } = await open(onSteemit({ body: 'Old body\n' }), { record });
      expect(status().textContent).not.toContain('differs');
      expect(button().textContent).toBe('Update');
    });

    it('warns after an edit on Steemit', async () => {
      const { button, status } = await open(onSteemit({ body: 'Edited' }), { record });
      expect(status().textContent).toContain('differs');
      expect(button().textContent).toBe('Update anyway');
    });

    it.each([
      ['is missing', undefined],
      ['belongs to another post', record.replace('/p#', '/other#')],
      ['is not text', { a: 1 }],
    ])('says nothing when the record %s', async (_case, other) => {
      const { status } = await open(onSteemit({ body: 'Edited' }), { record: other });
      expect(status().textContent).not.toContain('differs');
    });

    it('says nothing when Steemit already has the text of the note', async () => {
      const sent = new SteemitClient('tester').createCommentOperation(note, onSteemit());
      const { status } = await open(onSteemit(sent), { record });
      expect(status().textContent).not.toContain('differs');
    });

    it('takes care when a published post is not found, and sends the chosen rewards', async () => {
      const { button, status, select, callback } = await open(null, { record });
      expect(status().textContent).toContain('published only moments ago');
      expect(status().textContent).toContain('may replace it');
      expect(status().classList.contains('steem-plugin__warning')).toBe(true);
      expect(button().textContent).toBe('Publish anyway');
      expect(select('Rewards').disabled).toBe(false);

      button().click();
      await settle();
      expect(callback.mock.calls).toEqual([[note, { rewardType: RewardType.SP }]]);
    });

    it('asks again when a post that was not found turns up', async () => {
      const { button, callback, answer } = await open(null, { record });
      answer(onSteemit());
      button().click();
      await settle();
      expect(callback).not.toHaveBeenCalled();
      expect(button().textContent).toBe('Update');
    });
  });
});
