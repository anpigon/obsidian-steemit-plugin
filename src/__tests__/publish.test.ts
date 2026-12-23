import type { TFile } from 'obsidian';
import { Publisher } from '../helpers/publisher';
import { SteemitClient } from '../helpers/steemit-client';
import type SteemitPlugin from '../main';

const mockNotice = jest.fn();

jest.mock(
  'obsidian',
  () => ({
    Notice: class {
      constructor(message: string) {
        mockNotice(message);
      }
    },
    getLinkpath: (path: string) => path,
    request: jest.fn(),
  }),
  { virtual: true },
);

function generate(note: string) {
  const plugin = {
    app: {
      vault: { read: async () => note },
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

  afterEach(() => delete dataviewWindow.DataviewAPI);

  function dataview(markdown: string) {
    dataviewWindow.DataviewAPI = { tryQueryMarkdown: async () => markdown };
  }

  function generateLinked(note: string, linkedFrontMatter?: object | null) {
    const linked = linkedFrontMatter === null ? null : { extension: 'md' };
    const plugin = {
      app: {
        vault: { read: async () => note },
        metadataCache: {
          getFileCache: (file: object) =>
            file === linked ? { frontmatter: linkedFrontMatter } : null,
          getFirstLinkpathDest: () => linked,
        },
      },
      settings: { username: 'tester' },
    };
    return new Publisher(plugin as unknown as SteemitPlugin).generate({ basename: 'n' } as TFile);
  }

  it('inserts a query result as it is', async () => {
    dataview(price);
    const result = await generate('```dataview\nLIST\n```');
    expect(result.body).toBe(price);
  });

  it('publishes no comments that a query result pulls in', async () => {
    dataview('shown %%private%% text');
    const result = await generate('```dataview\nLIST\n```\nafter');
    expect(result.body).toBe('shown  text\nafter');
  });

  it.each([
    ['a missing note', null, price],
    ['an unpublished note', {}, price],
    ['a note with a url', { permlink: 'p', url: 'https://x/$$' }, `[${price}](https://x/$$)`],
    ['a note with a permlink', { permlink: 'p$$' }, `[${price}](/@tester/p$$)`],
  ])('inserts the name of a link to %s as it is', async (_kind, frontMatter, expected) => {
    const result = await generateLinked(`[[note|${price}]]`, frontMatter);
    expect(result.body).toBe(expected);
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
