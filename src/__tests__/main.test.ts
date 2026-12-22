import type { MarkdownView, TFile } from 'obsidian';
import { SteemitClient } from '../helpers/steemit-client';
import SteemitPlugin from '../main';

const mockNotice = jest.fn();

// The obsidian package ships types only, so the runtime parts are stubbed here.
jest.mock(
  'obsidian',
  () => ({
    Plugin: class {
      manifest = { id: 'obsidian-steemit', version: 'test' };
    },
    PluginSettingTab: class {},
    Modal: class {},
    Setting: class {},
    MarkdownView: class {},
    Notice: class {
      constructor(message: string) {
        mockNotice(message);
      }
    },
    stringifyYaml: (value: unknown) => `${JSON.stringify(value)}\n`,
    getLinkpath: (path: string) => path,
    request: jest.fn(),
  }),
  { virtual: true },
);

const post = {
  author: 'author',
  category: 'kr',
  title: 'Title',
  permlink: 'my-post',
  body: 'Imported body',
  json_metadata: '{"tags":["kr"]}',
};
const missingPost = {
  author: '',
  category: '',
  title: '',
  permlink: '',
  body: '',
  json_metadata: '',
};

async function importFrom(url: string, response: typeof post) {
  const getPost = jest.spyOn(SteemitClient.prototype, 'getPost').mockResolvedValue(response);
  const original = `---\nurl: ${url}\n---\nMy note`;
  const setValue = jest.fn();
  const view = {
    file: {} as TFile,
    getMode: () => 'source',
    editor: { getValue: () => original, setValue },
  };
  const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
  Object.assign(plugin, {
    app: { metadataCache: { getFileCache: () => ({ frontmatter: { url } }) } },
  });
  await plugin.scrapSteemit(view as unknown as MarkdownView, view.file);
  return { getPost, setValue };
}

describe('Import from URL', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockNotice.mockClear();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each(['https://steemit.com/kr/@author/my-post', 'https://steemit.com/@author/my-post'])(
    'imports %s',
    async url => {
      const { getPost, setValue } = await importFrom(url, post);
      expect(getPost).toHaveBeenCalledWith('author', 'my-post');
      expect(setValue).toHaveBeenCalledWith(expect.stringContaining('Imported body'));
    },
  );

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
