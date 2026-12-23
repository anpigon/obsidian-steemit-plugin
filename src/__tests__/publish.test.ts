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
