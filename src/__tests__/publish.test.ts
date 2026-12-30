import type { TFile } from 'obsidian';
import { pngOf } from './helpers/images';
import { Publisher } from '../helpers/publisher';
import { SteemitClient } from '../helpers/steemit-client';
import type SteemitPlugin from '../main';

const mockNotice = vi.fn();

vi.mock('obsidian', () => ({
  Notice: class {
    constructor(message: string) {
      mockNotice(message);
    }
  },
  getLinkpath: (path: string) => path,
  request: vi.fn(),
}));

function generate(note: string) {
  const plugin = {
    app: {
      vault: { read: async () => note, getMarkdownFiles: () => [] },
      metadataCache: { getFileCache: () => null },
    },
  };
  return new Publisher(plugin as unknown as SteemitPlugin).generate({ basename: 'note' } as TFile);
}

describe('Publisher.generate', () => {
  beforeEach(() => mockNotice.mockClear());

  it('publishes neither the properties nor the comments of a CRLF note', async () => {
    const result = await generate('---\r\nsecret: 1\r\n---\r\nHello %%secret%% world');
    expect(result.body).toBe('Hello  world');
    expect(mockNotice).not.toHaveBeenCalled();
  });

  it('tells the user when an unclosed comment hides the rest of the note', async () => {
    const result = await generate('Hello\n%%\nsecret');
    expect(result.body).toBe('Hello\n');
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('%%'));
  });
});

describe('Publisher.generate with Dataview and links', () => {
  const dataviewWindow = window as unknown as { DataviewAPI?: object };
  const price = "$$5 $& $1 $` $'";

  beforeEach(() => mockNotice.mockClear());
  afterEach(() => delete dataviewWindow.DataviewAPI);

  function dataview(markdown: string) {
    stubDataview({ type: 'list', values: [markdown] });
  }

  function stubDataview(result: { type: string; headers?: string[]; values: unknown }) {
    const api = {
      tryQuery: vi.fn(async (_query: string, _path: string) => result),
      markdownList: vi.fn((values: unknown[]) => values.join('\n')),
      markdownTable: vi.fn((headers: string[], values: unknown[][]) =>
        [headers, ...values].map(row => row.join(' | ')).join('\n'),
      ),
      markdownTaskList: vi.fn((values: unknown) => 'tasks'),
    };
    dataviewWindow.DataviewAPI = api;
    return api;
  }

  const query = '```dataview\nLIST\n```';

  function generateLinked(note: string, linkedFrontMatter?: object | null, extension = 'md') {
    const linked = linkedFrontMatter === null ? null : { extension };
    const plugin = {
      app: {
        vault: { read: async () => note, getMarkdownFiles: () => [] },
        metadataCache: {
          getFileCache: (file: object) =>
            file === linked ? { frontmatter: linkedFrontMatter } : null,
          getFirstLinkpathDest: () => linked,
        },
      },
      settings: { username: ' tester ', accounts: [{ name: 'second' }] },
    };
    return new Publisher(plugin as unknown as SteemitPlugin).generate({ basename: 'n' } as TFile);
  }

  it.each([
    ['an unknown note', null, 'a|b', '`a|b`'],
    ['a note without permlink', {}, 'a|b', '`a|b`'],
    ['a published note', { permlink: 'p' }, '[a|b](/@tester/p)', '[`a|b`](/@tester/p)'],
    ['a note with a url', { permlink: 'p', url: '/u' }, '[a|b](/u)', '[`a|b`](/u)'],
    ['a note with a title', { permlink: 'p', title: 'T' }, '[T](/@tester/p)', '[T](/@tester/p)'],
    [
      'a note with a url and a title',
      { permlink: 'p', url: '/u', title: 'T' },
      '[T](/u)',
      '[T](/u)',
    ],
  ])('keeps a pipe in the display text of a link to %s', async (_case, frontmatter, ...shown) => {
    const result = await generateLinked('[[Note|a|b]]\n[[Note|`a|b`]]', frontmatter);
    expect(result.body).toBe(shown.join('\n'));
  });

  it('leaves a link to a file that is not a note as it is', async () => {
    const result = await generateLinked('[[file.pdf|a|b]]', {}, 'pdf');
    expect(result.body).toBe('[[file.pdf|a|b]]');
  });

  it.each([
    ['an empty display text', '[[Note|]]', 'Note'],
    ['a link in a table', '| [[Note\\|label]] |', '| label |'],
    ['an escaped pipe in a table', '| [[Note\\|a\\|b]] |', '| a\\|b |'],
  ])('reads %s', async (_case, note, expected) => {
    const result = await generateLinked(note, null);
    expect(result.body).toBe(expected);
  });

  it('inserts a query result as it is', async () => {
    dataview(price);
    const result = await generate('```dataview\nLIST\n```');
    expect(result.body).toBe(price);
  });

  it.each([
    ['CRLF line endings', '```dataview\r\nLIST\r\n```', '\r\nLIST\r\n'],
    ['spaces after the language', '```dataview  \nLIST\n```', '  \nLIST\n'],
  ])('runs a dataview block with %s', async (_case, block, expected) => {
    const api = stubDataview({ type: 'list', values: ['result'] });
    const result = await generate(`${block}\nand\n${block}`);
    expect(result.body).toBe('result\nand\nresult');
    expect(api.tryQuery.mock.calls).toEqual([
      [expected, undefined],
      [expected, undefined],
    ]);
  });

  it.each([
    ['dataviewjs', '```dataviewjs\ndv.list([1]) // %%x%%\n```'],
    ['dataviewjs with CRLF', '```dataviewjs\r\ndv.list([1])\r\n```'],
    ['dataviewjs around a query', '```dataviewjs\ndv.span("```dataview\\n LIST```")\n```'],
    ['dataview-other', '```dataview-other\nLIST\n```'],
  ])('leaves a %s block as it is, next to a dataview block', async (_case, block) => {
    const api = stubDataview({ type: 'list', values: ['shown %%private%%'] });
    const result = await generate(`${block}\n${query}\n${block}\nafter %%memo%%`);
    expect(result.body).toBe(`${block}\nshown \n${block}\nafter `);
    expect(api.tryQuery).toHaveBeenCalledTimes(1);
    expect(mockNotice).not.toHaveBeenCalled();
  });

  it('publishes no comments that a query result pulls in', async () => {
    dataview('shown %%private%% text');
    const result = await generate('```dataview\nLIST\n```\nafter');
    expect(result.body).toBe('shown  text\nafter');
  });

  it('does not pair a stray marker with a memo in another cell of the row', async () => {
    stubDataview({
      type: 'table',
      headers: ['status', 'note%%h%%'],
      values: [
        ['draft%%', 'shown %%MEMO%% rest'],
        ['%%unclosed', 'kept'],
      ],
    });
    const result = await generate(`${query}\nafter`);
    expect(result.body).toBe('status | note\ndraft | shown  rest\n | kept\nafter');
  });

  it('keeps later items when an item has a stray or unclosed marker', async () => {
    stubDataview({ type: 'list', values: ['a%%', '%%\nb', '    d%%', 'c'] });
    const result = await generate(query);
    expect(result.body).toBe('a\n\n    d\nc');
  });

  it('cleans nested arrays and grouped tasks without changing the source', async () => {
    const values = [
      {
        key: 'group %%g%%',
        rows: [{ text: 'task %%t%%', visual: 'v%%', children: [{ text: '%%c%%child' }] }],
      },
      [['deep %%d%%', 1, null]],
    ];
    const before = JSON.parse(JSON.stringify(values)) as unknown;
    const api = stubDataview({ type: 'task', values });
    await generate(query);

    expect(api.markdownTaskList).toHaveBeenCalledWith([
      { key: 'group ', rows: [{ text: 'task ', visual: 'v', children: [{ text: 'child' }] }] },
      [['deep ', 1, null]],
    ]);
    expect(values).toEqual(before);
  });

  it('copies list pairs, passes other objects through and survives shared values', async () => {
    class ListPair {
      readonly $widget = 'dataview:list-pair';
      constructor(
        public key: unknown,
        public value: unknown,
      ) {}
      markdown() {
        return `${this.key}: ${this.value}`;
      }
    }
    const date = new Date(0);
    const pair = new ListPair('k %%x%%', ['v %%y%%']);
    const cycle: unknown[] = ['%%z%%c'];
    cycle.push(cycle);
    const api = stubDataview({ type: 'list', values: [pair, pair, date, cycle] });
    await generate(query);

    const [copy, again, sameDate, copiedCycle] = api.markdownList.mock.calls[0][0] as [
      ListPair,
      ListPair,
      Date,
      unknown[],
    ];
    expect(copy).toBeInstanceOf(ListPair);
    expect(copy).not.toBe(pair);
    expect([copy.key, copy.value]).toEqual(['k ', ['v ']]);
    expect(again).toBe(copy);
    expect(sameDate).toBe(date);
    expect(copiedCycle[0]).toBe('c');
    expect(copiedCycle[1]).toBe(copiedCycle);
    expect([pair.key, pair.value, cycle[0]]).toEqual(['k %%x%%', ['v %%y%%'], '%%z%%c']);
  });

  it('leaves a calendar block as it is and tells the user', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    stubDataview({ type: 'calendar', values: [] });
    const result = await generate(query);
    expect(result.body).toBe(query);
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('dataview'));
    log.mockRestore();
  });

  it.each([
    ['a missing note', null, price],
    ['an unpublished note', {}, price],
    ['a note with a url', { permlink: 'p', url: 'https://x/$$' }, `[${price}](https://x/$$)`],
    ['a note with a permlink', { permlink: 'p$$' }, `[${price}](/@tester/p$$)`],
    [
      'a note of another account',
      { permlink: 'p$$', 'steemit-record': 'second/p#0123456789abcdef' },
      `[${price}](/@second/p$$)`,
    ],
    [
      'a note of an account that is not listed',
      { permlink: 'p', 'steemit-record': 'former/p#0123456789abcdef' },
      `[${price}](/@former/p)`,
    ],
    [
      'a note of another account with a url',
      { permlink: 'p', url: 'https://x/$$', 'steemit-record': 'second/p#0123456789abcdef' },
      `[${price}](https://x/$$)`,
    ],
  ])('inserts the name of a link to %s as it is', async (_kind, frontMatter, expected) => {
    const result = await generateLinked(`[[note|${price}]]`, frontMatter);
    expect(result.body).toBe(expected);
  });

  const url = 'https://x/y';

  it.each([
    '```bash\nif [[ -f notes.txt ]]; then\n```',
    '~~~\n[[n]]\n~~~',
    '- item\n\n  ```\n  [[n]]\n  ```',
    '> ```\r\n> [[n]]\r\n> ```',
    'text\n\n    [[n]]\n',
    '`[[n]]`',
    '``a ` [[n|b]]``',
    '`one\n[[n]] two`',
    // Brackets of which one pair is in code.
    '`[[` n]]',
    '[[n `]]`',
    '[[n `x]]` y]]',
  ])('leaves the brackets in the code of %j as they are', async code => {
    const result = await generateLinked(`[[n]]\n\n${code}\n\n[[n]] and [[n]]`, {
      permlink: 'p',
      url,
    });
    const link = `[n](${url})`;
    expect(result.body).toBe(`${link}\n\n${code}\n\n${link} and ${link}`);
  });

  it.each([
    ['`[[` and [[n]]', `\`[[\` and [n](${url})`],
    ['[[n `x]]` and [[n]]', `[[n \`x]]\` and [n](${url})`],
    ['[[n|`x`]]', `[\`x\`](${url})`],
    ['\\[[n]]', `\\[n](${url})`],
  ])('changes only the link in %j', async (text, expected) => {
    expect((await generateLinked(text, { permlink: 'p', url })).body).toBe(expected);
  });

  it('does not change a title that looks like a link', async () => {
    const result = await generateLinked('[[a]] [[b]]', { permlink: 'p', url, title: '[[b]]' });
    expect(result.body).toBe(`[[[b]]](${url}) [[[b]]](${url})`);
  });
});

describe('tags', () => {
  it.each([
    ['a, b', ['a', 'b']],
    ['a,b', ['a', 'b']],
    [' a  b, ', ['a', 'b']],
    ['', []],
  ])('splits %j without empty tags', (tags, expected) => {
    const post = { category: '', permlink: 'p', title: 't', body: 'b', tags };
    expect(new SteemitClient().createTags(post)).toEqual(expected);
  });
});

describe('Publisher.generate with callouts and highlights', () => {
  const dataviewWindow = window as unknown as { DataviewAPI?: object };
  afterEach(() => delete dataviewWindow.DataviewAPI);

  function publish(note: string) {
    const files: Record<string, { path: string; extension: string }> = {
      'a.png': { path: 'a.png', extension: 'png' },
      other: { path: 'other.md', extension: 'md' },
    };
    const plugin = {
      app: {
        vault: {
          read: async () => note,
          getMarkdownFiles: () => [],
          readBinary: async () => pngOf('a').buffer,
        },
        metadataCache: {
          getFirstLinkpathDest: (path: string) => files[path] ?? null,
          getFileCache: (file: { path?: string }) =>
            file.path === 'other.md'
              ? { frontmatter: { permlink: 'x', url: 'https://steemit.com/x' } }
              : null,
        },
      },
      imageUrls: new Map(),
      settings: {},
    };
    const publisher = new Publisher(plugin as unknown as SteemitPlugin);
    return publisher
      .generate({ basename: 'note', path: 'note.md' } as TFile)
      .then(post => ({ publisher, post }));
  }

  it('links a note inside a highlight and a callout title, after emoji and with CRLF', async () => {
    const { post } = await publish('> [!note] 😀 [[other]]\r\n> ==😀 [[other|b]]==\r\n');
    expect(post.body).toBe(
      '> <b>😀 [other](https://steemit.com/x)</b>\r\n>\r\n> <b>😀 [b](https://steemit.com/x)</b>\r\n',
    );
  });

  it('leaves images and links in code alone, and splits the images from the same text', async () => {
    const { publisher, post } = await publish(
      '==😀😀==\n> [!tip]\n> `![[a.png]] ==x== [[other]]`\n\n==[[other]]== ![[a.png]] `![[a.png]]`',
    );
    expect(post.body).toBe(
      '<b>😀😀</b>\n> <b>Tip</b>\n>\n> `![[a.png]] ==x== [[other]]`\n\n<b>[other](https://steemit.com/x)</b> ![[a.png]] `![[a.png]]`',
    );
    const parts = publisher.images.parts.map(part =>
      typeof part === 'string' ? part : '![[a.png]]',
    );
    expect(parts.join('')).toBe(post.body);
    expect(publisher.images.listed).toHaveLength(1);
  });

  it('converts a Dataview result inside a callout, and nothing that a comment hides', async () => {
    dataviewWindow.DataviewAPI = {
      tryQuery: async () => ({ type: 'list', values: [] }),
      markdownList: () => '- ==one==\n- two %%==hidden==%%',
    };
    const { post } = await publish(
      '> [!note] T\n> ```dataview\n> LIST\n> ```\n%%\n> [!note] secret\n%%',
    );
    expect(post.body).toBe('> <b>T</b>\n>\n> - <b>one</b>\n> - two \n');
  });
});
