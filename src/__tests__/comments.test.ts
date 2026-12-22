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
    expect(stripObsidianComments(input)).toEqual({ content: expected, unclosed: true });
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

  it('lets a comment hide a code fence', () => {
    expect(strip('a\n%%\n```\nsecret\n```\n%%\nb')).toBe('a\n\nb');
  });
});
