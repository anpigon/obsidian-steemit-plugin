import type { TFile } from 'obsidian';
import { Publisher } from '../helpers/publisher';
import type SteemitPlugin from '../main';

vi.mock('obsidian', () => ({
  Notice: class {},
  getLinkpath: (path: string) => path.split('#')[0],
  request: vi.fn(),
}));

/** The files of the vault by the names that links use, and the properties of the notes. */
const files: Record<string, { path: string; extension: string; frontmatter?: object }> = {
  Draft: { path: 'Draft.md', extension: 'md' },
  Other: { path: 'sub/Other.md', extension: 'md', frontmatter: {} },
  Out: { path: 'Out.md', extension: 'md', frontmatter: { permlink: 'out', title: 'T' } },
  Empty: { path: 'Empty.md', extension: 'md', frontmatter: { permlink: null } },
  Blank: { path: 'Blank.md', extension: 'md', frontmatter: { permlink: '' } },
  Zero: { path: 'Zero.md', extension: 'md', frontmatter: { permlink: 0 } },
  Linked: { path: 'Linked.md', extension: 'md', frontmatter: { permlink: '', url: '/u' } },
  Address: { path: 'Address.md', extension: 'md', frontmatter: { url: '/u' } },
  'paper.pdf': { path: 'paper.pdf', extension: 'pdf' },
  'song.mp3': { path: 'music/song.mp3', extension: 'mp3' },
  'map.canvas': { path: 'map.canvas', extension: 'canvas' },
  'pic.png': { path: 'pic.png', extension: 'png' },
};

async function generate(note: string, dataview?: string) {
  const self = { path: 'Note.md', extension: 'md', basename: 'Note', frontmatter: {} };
  const found = new Map(Object.entries(files));
  if (dataview !== undefined) {
    Object.assign(window, {
      DataviewAPI: {
        tryQuery: async () => ({ type: 'list', values: [dataview] }),
        markdownList: (values: unknown[]) => values.join('\n'),
      },
    });
  }
  const plugin = {
    app: {
      vault: { read: async () => note, getMarkdownFiles: () => [], readBinary: async () => null },
      metadataCache: {
        getFileCache: (file: { frontmatter?: object }) => ({ frontmatter: file.frontmatter }),
        // As Obsidian does, an empty path is the note itself.
        getFirstLinkpathDest: (path: string) => (path ? (found.get(path) ?? null) : self),
      },
    },
    settings: { username: 'tester', accounts: [{ name: 'tester' }] },
    imageUrls: new Map(),
  };
  const publisher = new Publisher(plugin as unknown as SteemitPlugin);
  const post = await publisher.generate(self as unknown as TFile);
  return { body: post.body, hints: publisher.hints };
}

const none = { notPublished: [], notFound: [], headings: [], embeds: [], files: [] };
const query = '```dataview\nLIST\n```';

describe('hints about links that are lost', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => {
    delete (window as { DataviewAPI?: object }).DataviewAPI;
    vi.restoreAllMocks();
  });

  it('says nothing about a note without such links', async () => {
    const { hints } = await generate('Hello [[Out]] [[Out#Part|x]] ![[pic.png]] [a](b.md)');
    expect(hints).toEqual(none);
  });

  it('names the links that become plain text, once per note', async () => {
    const note =
      '[[Draft]] [[Draft|alias]] [[Draft#Part]] [[Other]] [[Gone]] [[Gone#x|y]] [[no.pdf]]';
    const { body, hints } = await generate(note);
    expect(body).toBe('Draft alias Draft#Part Other Gone y no.pdf');
    expect(hints).toEqual({
      ...none,
      notPublished: ['Draft', 'sub/Other'],
      notFound: ['Gone', 'no.pdf'],
    });
  });

  it('keeps links to headings of the note apart', async () => {
    const { body, hints } = await generate('[[#One]] [[#One|first]] [[#Two]]');
    expect(body).toBe('#One first #Two');
    expect(hints).toEqual({ ...none, headings: ['#One', '#Two'] });
  });

  it('names embedded notes, published or not', async () => {
    const { body, hints } = await generate('![[Draft]] ![[Out]] ![[Gone|x]] ![[#One]]');
    expect(body).toBe('!Draft ![T](/@tester/out) !x !#One');
    expect(hints).toEqual({ ...none, embeds: ['Draft', 'Out', 'Gone (not found)', '#One'] });
  });

  it('takes an escaped exclamation mark for a link', async () => {
    const { hints } = await generate('\\![[Draft]]');
    expect(hints).toEqual({ ...none, notPublished: ['Draft'] });
  });

  it('names links to and embeds of files that Steemit cannot show', async () => {
    const note = '[[paper.pdf]] ![[paper.pdf]] ![[song.mp3]] [[map.canvas|Map]]';
    const { body, hints } = await generate(note);
    expect(body).toBe(note);
    expect(hints).toEqual({ ...none, files: ['paper.pdf', 'music/song.mp3', 'map.canvas'] });
  });

  it('leaves embedded images to the list of images, also those that are not found', async () => {
    const { hints } = await generate('![[pic.png]] ![[gone.png]] ![x](gone.jpg)');
    expect(hints).toEqual(none);
  });

  it('names links to images, which stay as written or become plain text', async () => {
    const { body, hints } = await generate('[[pic.png]] [[pic.png|x]] [[gone.png]] ![[pic.png]]');
    expect(body).toBe('[[pic.png]] [[pic.png|x]] gone.png ![[pic.png]]');
    expect(hints).toEqual({ ...none, files: ['pic.png'], notFound: ['gone.png'] });
  });

  it('reports nothing in code or comments', async () => {
    const note = [
      '`[[Draft]]` ``![[paper.pdf]]``',
      '```',
      '[[Gone]]',
      '```',
      '%% [[Draft]] %%',
      '<!-- [[Draft]]',
      '![[Gone]] -->',
      '',
      '    [[Gone]]',
    ].join('\n');
    const { hints } = await generate(note);
    expect(hints).toEqual(none);
  });

  it('finds links in callouts and highlights', async () => {
    const { hints } = await generate('> [!note] [[Draft]]\n> ![[paper.pdf]]\n\n==[[Gone]]==');
    expect(hints).toEqual({
      ...none,
      notPublished: ['Draft'],
      files: ['paper.pdf'],
      notFound: ['Gone'],
    });
  });

  it('reports the links of a Dataview result, once each', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `[[n${i}]]`);
    const { hints } = await generate(query, [...names, ...names, '[[Draft\\|d]]'].join('\n'));
    expect(hints.notFound).toHaveLength(13);
    expect(hints.notFound.at(-1)).toBe('Draft');
  });

  it('does not collect twice around images', async () => {
    const { hints } = await generate('[[Draft]] ![[pic.png]] [[Draft]]');
    expect(hints).toEqual({ ...none, notPublished: ['Draft'] });
  });

  it('takes a note with an empty permlink and no url for one that is not published', async () => {
    const { body, hints } = await generate('[[Empty]] [[Blank|b]] ![[Empty]]');
    expect(body).toBe('Empty b !Empty');
    expect(hints).toEqual({ ...none, notPublished: ['Empty', 'Blank'], embeds: ['Empty'] });
  });

  it('keeps the other links to notes as they were', async () => {
    const { body, hints } = await generate('[[Zero]] [[Linked]] [[Address]]');
    expect(body).toBe('[Zero](/@tester/0) [Linked](/u) Address');
    expect(hints).toEqual({ ...none, notPublished: ['Address'] });
  });

  it.each([
    ['an escaped opening, which starts no comment', '\\<!-- [[Draft]] -->', ['Draft']],
    ['an opening after an escaped backslash', '\\\\<!-- [[Draft]] -->', []],
    ['a closing that looks like code', '<!-- `a --> b` [[Draft]]', ['Draft']],
    ['a closing between two backticks', '<!-- ` --> ` [[Draft]]', ['Draft']],
    ['an opening that is only an example', '`<!--` [[Draft]]', ['Draft']],
    ['a comment that closes itself', '<!--> [[Draft]]', ['Draft']],
    ['a second comment', '<!-- a --> <!-- [[Draft]] --> [[Gone]]', []],
  ])('follows HTML comments: %s', async (_case, note, notPublished) => {
    const { hints } = await generate(note);
    expect(hints.notPublished).toEqual(notPublished);
  });
});
