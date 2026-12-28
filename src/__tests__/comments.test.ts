import { parseCommentData } from '../helpers/comment-leaks';
import { removeObsidianComments, stripObsidianComments } from '../helpers/utils';

const strip = removeObsidianComments;

describe('inline comments', () => {
  it.each([
    ['text %% secret %% more', 'text  more'],
    ['text %% secret %%', 'text '],
    ['- item %% secret %%', '- item '],
    ['  %% secret %%', '  '],
    ['# Title %%secret%%', '# Title '],
    ['%%secret%% _italic_', ' _italic_'],
    ['a %%one%% b %%two%% c', 'a  b  c'],
  ])('removes the comment in %j', (input, expected) => {
    expect(strip(input)).toBe(expected);
  });
});

describe('block comments', () => {
  it('removes a multi-line comment', () => {
    expect(strip('a\n%%\nsecret\n\n## secret heading\n%%\nb')).toBe('a\n\nb');
  });

  it('keeps the text between two comments', () => {
    expect(strip('%% a %% more\nkeep me\n%% b %%')).toBe(' more\nkeep me\n');
  });

  it('removes comments from CRLF notes', () => {
    expect(strip('a\r\n%% secret %%\r\nb %%secret%% c\r\n')).toBe('a\r\n\r\nb  c\r\n');
  });
});

describe('unclosed comments', () => {
  it.each([
    ['visible\n%%\nsecret\nmore secret', 'visible\n'],
    ['visible %% secret\nmore secret', 'visible '],
    ['%%a%% visible %% secret', ' visible '],
  ])('hides everything after the marker in %j', (input, expected) => {
    expect(stripObsidianComments(input)).toMatchObject({ content: expected, unclosed: true });
  });

  // A stray marker must not turn a later comment inside out.
  it.each([
    ['100%% done\n\n%%\nsecret\n%%\nend', '100'],
    ['a %% b\nc %%secret%% d', 'a '],
    ['- %% secret\nmore %%\nend', '- '],
  ])('does not reopen the note after a stray marker in %j', (input, expected) => {
    expect(stripObsidianComments(input)).toMatchObject({ content: expected, unclosed: true });
  });

  it.each([
    ['  %% secret\nmore %%\nend', '  \nend'],
    ['> %% secret\n> more %%\nend', '> \nend'],
  ])('reads %j as a block comment', (input, expected) => {
    expect(stripObsidianComments(input)).toMatchObject({ content: expected, unclosed: false });
  });

  it('reports closed comments as closed', () => {
    expect(stripObsidianComments('a %%b%% c').unclosed).toBe(false);
  });
});

describe('%% inside code', () => {
  it.each([
    'use `%%` as a marker',
    'a `` x ` %%y%% `` b',
    '```\n%% code %%\n```',
    '```js\nconst a = "%%";\n```\ntext',
    '~~~\n%%\n~~~',
    '````\n```\n%% code %%\n```\n````',
    '> ```\n> %% code %%\n> ```',
    '- item\n\n    ```\n    %% code %%\n    ```',
    '```\nunclosed fence %% code %%',
    'text\n\n    %% indented code %%\n\ntext',
    'escaped \\%%not a comment\\%%',
    '```\r\n%% code %%\r\n```\r\n',
  ])('keeps %j', input => {
    expect(strip(input)).toBe(input);
  });

  it('removes a comment that follows a code block', () => {
    expect(strip('```\n%%\n```\n%% secret %%\nend')).toBe('```\n%%\n```\n\nend');
  });
});

describe('text that only looks like code', () => {
  it.each([
    ['a ` b %%secret%% c', 'a ` b  c'],
    ['a ` b\n%% secret %%\nc ` d', 'a ` b\n\nc ` d'],
    ['``` inline ``` %%secret%%', '``` inline ``` '],
    ['\\` %%secret%% `', '\\`  `'],
    ['- item\n\n    %% secret %%', '- item\n\n    '],
    ['text\n    %% secret %%', 'text\n    '],
    ['    ```\n\ntext %%secret%%', '    ```\n\ntext '],
    ['> ```\n> code\n\n%% secret %%', '> ```\n> code\n\n'],
    ['```\ncode\n    ```\n%% code %%\n```\n%% secret %%', '```\ncode\n    ```\n%% code %%\n```\n'],
    ['- item\n\n  ```\n  code\n\n%% secret %%', '- item\n\n  ```\n  code\n\n'],
  ])('removes the comment in %j', (input, expected) => {
    expect(strip(input)).toBe(expected);
  });

  it.each(['- item\n\n  ```\n  code\n\n', '    ```\ncode\n\n'])(
    'does not pair the unclosed fence in %j with a later block',
    start => {
      const later = '\n\n```\nlater %% code %%\n```';
      expect(strip(`${start}%% secret %%${later}`)).toBe(`${start}${later}`);
    },
  );

  it('knows that a list item can start with a code fence', () => {
    const start = '- ```\n  code\n  ```\n\n    ';
    expect(strip(`${start}%% secret %%`)).toBe(start);
  });

  it('keeps an indented top-level fence with unindented code', () => {
    const note = ' ```\n%% code %%\n ```';
    expect(strip(note)).toBe(note);
  });

  it('lets a comment hide a code fence', () => {
    expect(strip('a\n%%\n```\nsecret\n```\n%%\nb')).toBe('a\n\nb');
  });
});

// Obsidian does not take a line indented with one to three spaces and a tab for code.
describe('lines indented with spaces and a tab', () => {
  it.each([
    ['text\n\n \t%% secret %%\n', 'text\n\n \t\n'],
    ['text\n\n  \t%% secret %%\n', 'text\n\n  \t\n'],
    ['text\r\n\r\n   \t%% secret %%\r\n', 'text\r\n\r\n   \t\r\n'],
    ['text\n\n \tword %% secret %% end\n', 'text\n\n \tword  end\n'],
    ['text\n\n    code\n \t%% secret %%\n    more\n', 'text\n\n    code\n \t\n    more\n'],
    ['text\n\n\tcode\n\tmore\n \t%% secret %%\n', 'text\n\n\tcode\n\tmore\n \t\n'],
    // The lines after it belong to the same paragraph.
    ['text\n\n \t%% secret %%\n    %% secret %%\n', 'text\n\n \t\n    \n'],
    ['text\n\n    code\n \tword\n\t%% secret %%\n', 'text\n\n    code\n \tword\n\t\n'],
    // Obsidian shows a comment that is not closed here, but what follows it can be hidden.
    ['text\n\n \t%% a\n    %% secret %%\n', 'text\n\n \t%% a\n    \n'],
    ['text\n\n \t%% secret %% shown %% b\nc\n', 'text\n\n \t shown %% b\nc\n'],
    ['text\n\n \t%% a\nb\n%%\nsecret\n', 'text\n\n \t%% a\nb\n'],
    // A list or a quote can start in such a line, and its comment hides what follows.
    ['text\n\n \t- %% secret\nsecret\n%%\nsecret\n', 'text\n\n \t- '],
    ['text\n\n \t> %% secret %%\n', 'text\n\n \t> \n'],
    ['text\n\n \t> %% secret\n> secret\n%%\nsecret\n', 'text\n\n \t> '],
  ])('removes the comments of %j', (note, expected) => {
    expect(strip(note)).toBe(expected);
  });

  it.each([
    'text\n\n \t%% shown\nmore\n\nlast\n',
    'text\n\n \t`%% code %%`\n',
    'text\n\n \ttext\n\n    %% code %%\n',
    'text\n\n \t%% a\n\n\t%% code %%\n',
    'text\n\n    %% code %%\n',
    'text\n\n\t%% code %%\n',
  ])('keeps %j', note => {
    expect(strip(note)).toBe(note);
  });
});

// What Obsidian hides was checked in 1.16.2.
describe('a %% where Obsidian starts a new comment', () => {
  const HIDDEN = 'hidden in Obsidian';

  it.each([
    'Some text.\n \t%% private\nmore\n%%\n',
    'Some text.\n    %% private\n%%\n',
    '# Title\n\t%% private\n%%\n',
    'Some text.\n    %% private\n%% more %%\n',
    'Some text.\n    %% private\n- %%\n',
    '> %% private\n\n- %%\n',
    '> %% private\n- %% more\n',
    'Some text.\n    %% private\n- [ ] %%\n',
    'Some text.\n    %% private\n    %% more %%\n',
    'Some text.\n    %% private\nmore %% more %%\n',
    '> %% private\n\t- item\n> %%\n> ',
    '> %% private\n%%\n',
    '> %% private\n\n%%\n',
    '> %% private\n%%\n\n',
    '> %% private\nmore\n\n> %%\n',
    '> %% private\n# Title\n> %%\n',
    '> %% private\n- item\n> %%\n',
    '> %% private\n---\n> %%\n',
    '> %% private\n %% more\n',
    '> > %% private\n> %%\n> ',
    '- item\n  %% private\n%%\n',
    '- item\n\n  %% private\n\n%%\n',
    '- item\n  %% private\n- %%\n',
    '- item\n\t%% private\n%%\n',
    '1. item\n   %% private\n  %%\n',
    '- item\n  - item\n    %% private\n  %%\n',
    '> - item\n>   %% private\n> %%\n> ',
  ])('hides everything after %j', note => {
    for (const text of [note, note.replace(/\n/g, '\r\n')]) {
      const result = stripObsidianComments(`${text}${HIDDEN}\n%% x %%\nlast`);
      expect(result.content).not.toMatch(/private|more|hidden|last/);
      expect(result.unclosed).toBe(true);
    }
  });

  it.each([
    '> %% private\nlazy\n> %%\n> shown',
    '> %% private\n>\n> %%\nshown',
    '> %% private\n    %%\nshown',
    '> %% private\nlazy %% shown',
    '> > %% private\n> lazy\n> > %%\nshown',
    '- item\n  %% private\nlazy\n  %%\nshown',
    '- item\n  %% private\n\n  more\n\n  %%\nshown',
    '- item\n    %% private\n  %%\nshown',
    '- item\n  - item\n    %% private\n    %%\nshown',
    '  %% private\n\nmore\n%%\nshown',
    'Some text.\n   %% private\n\nmore\n%%\nshown',
    'Some text.\n    %% private\n    %%\nshown',
    'Some text.\n    %% private %%\nshown',
  ])('ends the comment in %j', note => {
    const result = stripObsidianComments(note);
    expect(result.content).toContain('shown');
    expect(result.content).not.toContain('private');
    expect(result.unclosed).toBe(false);
  });

  it('keeps the fields of the left out text', () => {
    const note = '> %% private\n%%\nmood:: SECRET\n\n%% diet:: SECRET %%\n';
    expect([...parseCommentData('n', note).fields]).toEqual(['mood', 'diet']);
  });
});
