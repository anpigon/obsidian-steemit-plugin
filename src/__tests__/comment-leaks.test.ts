import type { TFile } from 'obsidian';
import { findCommentLeaks, parseCommentData } from '../helpers/comment-leaks';
import { stripObsidianComments } from '../helpers/comments';
import { Publisher } from '../helpers/publisher';
import type SteemitPlugin from '../main';

vi.mock('obsidian', () => ({ Notice: class {}, getLinkpath: (path: string) => path }));

const fields = (content: string) => [...parseCommentData('n', content).fields];

function leaks(content: string, query: string, markdown = '') {
  return findCommentLeaks([{ query, markdown }], [parseCommentData('diary', content)]);
}

const message = (subject: string) => [`${subject} is written inside a %% comment in "diary".`];

describe('text inside comments', () => {
  it.each([
    ['a %%b%% c', ['b']],
    ['%%\nb\n%%\nc', ['\n', 'b\n', '']],
    ['a %%b\nc\nd', ['b\n', 'c\n', 'd']],
    ['```\n%%b%%\n```', []],
  ])('is returned for %j', (content, hidden) => {
    expect(stripObsidianComments(content).hidden).toEqual(hidden);
  });
});

describe('fields inside comments', () => {
  it.each([
    ['%%\nmood:: x\n%%', ['mood']],
    ['%% mood:: x %%', ['mood']],
    ['text %%[a:: 1] and (b:: 2)%% text', ['a', 'b']],
    ['%%\n**My Key**:: x\n%%', ['my-key']],
    ['%%\n- [ ] 기분:: x\n%%', ['기분']],
    ['> %%\n> quoted:: x\n> %%', ['quoted']],
    ['- %%\n  item:: x\n  %%', ['item']],
    ['text %%tail:: x', ['tail']],
    ['- [ ] job %%📅 2026-01-01%%', ['due']],
    ['%%\ndate:: 2026-01-01\n%%', ['date', 'day']],
  ])('are found in %j', (content, expected) => {
    expect(fields(content)).toEqual(expect.arrayContaining(expected));
  });

  it.each([
    'mood:: x',
    '```\n%%\nmood:: x\n%%\n```',
    '---\nnote: 100%%\n---\nmood:: x',
    '%%no field%%\nmood:: x',
  ])('are not reported for %j', content => {
    expect(fields(content)).toEqual([]);
  });
});

describe('findCommentLeaks', () => {
  const mood = '%%\nmood:: x\n%%';

  it.each([
    'TABLE mood',
    'TABLE Mood AS "m"',
    'LIST WHERE mood = 1',
    'LIST row["mood"]',
    'LIST rows.mood GROUP BY file.folder',
    'LIST 1-mood',
  ])('reports a field that is used in %s', query => {
    expect(leaks(mood, query)).toEqual(message('"mood"'));
  });

  it('finds a name with spaces by either form', () => {
    const note = '%%\nMy Key:: x\n%%';
    expect(leaks(note, 'TABLE my-key')).toEqual(message('"my-key"'));
    expect(leaks(note, 'TABLE row["My Key"]')).toEqual(message('"my-key"'));
  });

  it.each(['- file: x\n- mood: x', '| <ul><li><b>mood</b>: x</li></ul> |'])(
    'reports a field of an object that is written out as %j',
    markdown => {
      expect(leaks(mood, 'LIST rows GROUP BY 1', markdown)).toEqual(message('"mood"'));
    },
  );

  it.each(['LIST', 'TABLE my-mood, moody', 'LIST file.name'])('stays silent for %s', query => {
    expect(leaks(mood, query, '- [[mood]]')).toEqual([]);
  });

  it('reports tags and links only when they are in the result', () => {
    const note = '%%#Private and [[folder/Someone|x]]%%';
    expect(leaks(note, 'LIST file.tags', '- #private')).toEqual(message('A tag'));
    expect(leaks(note, 'LIST file.tags', '- #privateer')).toEqual([]);
    expect(leaks(note, 'LIST file.outlinks', '- [[Someone]]')).toEqual(message('A link'));
    expect(leaks(note, 'LIST file.outlinks', '- [[Other]]')).toEqual([]);
    expect(leaks(note, 'LIST FROM outgoing([[diary]])', '- [[Someone]]')).toEqual(
      message('A link'),
    );
    expect(leaks(note, 'LIST', '- [[Someone]]')).toEqual([]);
  });

  it('shortens a long list of notes', () => {
    const notes = ['e', 'd', 'c', 'b', 'a'].map(name => parseCommentData(name, mood));
    expect(findCommentLeaks([{ query: 'TABLE mood', markdown: '' }], notes)).toEqual([
      '"mood" is written inside a %% comment in "a", "b", "c" and 2 more.',
    ]);
  });
});

describe('Publisher.warnings', () => {
  const dataviewWindow = window as unknown as { DataviewAPI?: object };
  const getMarkdownFiles = vi.fn(() => [{ basename: 'diary' }, { basename: 'broken' }]);

  beforeEach(() => {
    getMarkdownFiles.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    dataviewWindow.DataviewAPI = {
      tryQuery: async () => ({ type: 'list', values: ['SECRET'] }),
      markdownList: (values: string[]) => values.join('\n'),
    };
  });
  afterEach(() => delete dataviewWindow.DataviewAPI);

  async function publish(note: string) {
    const plugin = {
      app: {
        vault: {
          read: async () => note,
          getMarkdownFiles,
          cachedRead: async (file: TFile) => {
            if (file.basename === 'broken') throw new Error('unreadable');
            return '%%\nmood:: SECRET\n%%';
          },
        },
        metadataCache: { getFileCache: () => null },
      },
    };
    const publisher = new Publisher(plugin as unknown as SteemitPlugin);
    const post = await publisher.generate({ basename: 'post', path: 'post.md' } as TFile);
    return { post, warnings: publisher.warnings };
  }

  it('names the field and unreadable notes, without the value and outside the post', async () => {
    const { post, warnings } = await publish('```dataview\nLIST mood\n```');
    expect(warnings).toEqual([
      ...message('"mood"'),
      '"broken" could not be checked for private text.',
    ]);
    expect(warnings.join()).not.toContain('SECRET');
    expect(Object.keys(post).sort()).toEqual(['body', 'category', 'permlink', 'tags', 'title']);
  });

  it('adds the query warnings to the one for code at the start', async () => {
    const { warnings } = await publish('    %% x %%\n\n```dataview\nLIST mood\n```');
    expect(warnings).toEqual([
      'A %% comment inside code at the start of the note will be public.',
      ...message('"mood"'),
      '"broken" could not be checked for private text.',
    ]);
  });

  it('still reads a comment in code at the start of a note as hidden', () => {
    expect([...parseCommentData('n', '    %% mood:: SECRET %%\ntext').fields]).toEqual(['mood']);
  });

  it('does not read other notes for a post without a query', async () => {
    const { warnings } = await publish('mood');
    expect(warnings).toEqual([]);
    expect(getMarkdownFiles).not.toHaveBeenCalled();
  });
});

it('reads a comment in a line indented with spaces and a tab', () => {
  expect(fields('text\n\n \t%% mood:: low %%')).toEqual(['mood']);
});

it('still reads the comments that follow such a list', () => {
  expect(fields('text\n\n \t- %%\n1. %% mood:: low %%')).toContain('mood');
});
