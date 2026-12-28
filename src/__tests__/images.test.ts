import { CODE, ESCAPED, maskCode } from '../helpers/comments';
import { bodyWithImages, findEmbeds, namesFile } from '../helpers/images';

const found = (text: string) => findEmbeds(text).map(({ path, alt }) => [path, alt]);

describe('finding embeds', () => {
  it.each([
    ['![[photo.png]]', 'photo.png', ''],
    ['![[photo.png|300]]', 'photo.png', ''],
    ['![[photo.png|300x200]]', 'photo.png', ''],
    ['![[photo.png|My cat]]', 'photo.png', 'My cat'],
    ['![[photo.png|My cat|300]]', 'photo.png', 'My cat'],
    ['![[photo.png|a|b]]', 'photo.png', 'a|b'],
    ['![[photo.png|a [b\\c]]', 'photo.png', 'a \\[b\\\\c'],
    ['![[photo.png#center|My cat]]', 'photo.png', 'My cat'],
    ['![[some folder/내 사진.png|고양이]]', 'some folder/내 사진.png', '고양이'],
    ['| ![[photo.png\\|300]] | x |', 'photo.png', ''],
    ['| ![[photo.png\\|My cat\\|300]] | x |', 'photo.png', 'My cat'],
    ['| ![[photo.png\\|a\\|b]] | x |', 'photo.png', 'a\\|b'],
    ['| ![[photo.png\\\\|My cat]] | x |', 'photo.png', 'My cat'],
    ['| ![[photo.png\\\\|My cat\\\\|300]] | x |', 'photo.png', 'My cat'],
    ['![](photo.png)', 'photo.png', ''],
    ['![300](photo.png)', 'photo.png', ''],
    ['![My cat](path/in/vault.png)', 'path/in/vault.png', 'My cat'],
    ['![My cat|300](photo.png)', 'photo.png', 'My cat'],
    ['![My cat](photo.png "A title")', 'photo.png', 'My cat'],
    ['![a [b] \\] c](photo.png)', 'photo.png', 'a [b] \\] c'],
    ['![a `]` b](photo.png)', 'photo.png', 'a `]` b'],
    ['![x](my%20photo%20%28%EA%B0%80%29.png)', 'my photo (가).png', 'x'],
    ['![x](<my folder/my photo.png>)', 'my folder/my photo.png', 'x'],
    ['![x](photo(1).png)', 'photo(1).png', 'x'],
    ['![x](photo\\(1.png)', 'photo(1.png', 'x'],
    ['![x](100%.png)', '100%.png', 'x'],
    ['[![[photo.png]]](https://example.com)', 'photo.png', ''],
    ['> ![[photo.png]]', 'photo.png', ''],
    ['- a\n\n    ![[photo.png]]', 'photo.png', ''],
    ['- a\n\t- b\n\n\t\t![[photo.png]]', 'photo.png', ''],
    ['[^1]: a\n\n    ![[photo.png]]', 'photo.png', ''],
    ['text\n    ![[photo.png]]', 'photo.png', ''],
    ['a ` b\n\n![[photo.png]] ` c', 'photo.png', ''],
    ['| ` |\n| ![[photo.png]] |\n| ` |', 'photo.png', ''],
    ['`code` ![[photo.png]] `code`', 'photo.png', ''],
    ['```\ncode\n```\n![[photo.png]]', 'photo.png', ''],
    ['- a\n  ```\n  code\n\n![[photo.png]]', 'photo.png', ''],
    ['- a\n  ```\n  code\n- ![[photo.png]]', 'photo.png', ''],
    ['> - a\n>   ```\n>   code\n\n![[photo.png]]', 'photo.png', ''],
  ])('reads %j', (text, path, alt) => {
    expect(found(text)).toEqual([[path, alt]]);
  });

  it.each([
    '![x](https://example.com/a.png)',
    '![x](HTTP://example.com/a.png)',
    '![x](//example.com/a.png)',
    '![x](data:image/png;base64,AAAA)',
    '[[photo.png]]',
    '[x](photo.png)',
    '\\![[photo.png]]',
    '!\\[x](photo.png)',
    '`![[photo.png]]`',
    '``a ` ![x](photo.png)``',
    'a `b\n![[photo.png]]\nc` d',
    '![a `](photo.png)` b',
    '```\n![[photo.png]]\n```',
    '~~~md\n![x](photo.png)\n~~~',
    '> ```\n> ![[photo.png]]\n> ```',
    '- a\n  ```\n  ![[photo.png]]\n  ```',
    '```\n![[photo.png]]',
    'a\n\n    ![[photo.png]]\n\n    ![[photo.png]]',
    'a\n\n\t![[photo.png]]',
    '# a\n    ![[photo.png]]',
    '- a\n  ```\n  ![[photo.png]]',
    '- a\n  ```\n\n  ![[photo.png]]\n    ![[photo.png]]\n',
    '- ```\n  ![[photo.png]]',
    '1. a\n   ~~~\n   ![[photo.png]]',
    '  ```\n  ![[photo.png]]\n![[photo.png]]',
    '    ```\n    ![[photo.png]]',
    '> - a\n>   ```\n>   ![[photo.png]]',
    'a `b\n  ```\n  ![[photo.png]]',
    '- a\n\n      ![[photo.png]]\n      ![[photo.png]]',
    '>     ![[photo.png]]',
  ])('leaves %j alone', text => {
    expect(found(text)).toEqual([]);
  });

  it('gives the place of each embed, also of the same image', () => {
    const text = '가 ![[a.png]]\r\n`x` ![b](a.png) ![[a.png|c]] end';
    expect(findEmbeds(text).map(({ start, end }) => text.slice(start, end))).toEqual([
      '![[a.png]]',
      '![b](a.png)',
      '![[a.png|c]]',
    ]);
  });

  it('keeps every position of the text in the mask', () => {
    const text = 'a `b`\r\n\\* 😀 `c\r\n d` e\r\n\r\n    code\r\n';
    const mask = maskCode(text);
    const [c, e] = [CODE, ESCAPED];
    expect(mask).toHaveLength(text.length);
    expect(mask).toBe(
      `a ${c.repeat(3)}\r\n${e.repeat(2)} 😀 ${c.repeat(2)}\r\n${c.repeat(3)} e\r\n\r\n${c.repeat(8)}\r\n`,
    );
  });

  it.each([
    ['photo.png', 'folder/photo.png', true],
    ['photo', 'folder/photo.png', true],
    ['PHOTO.PNG', 'folder/Photo.png', true],
    ['folder/photo.png', 'folder/photo.png', true],
    ['photo.png > center', 'folder/photo.png', true],
    ['my\\_photo.v2', 'my_photo.v2.png', true],
    ['가'.normalize('NFD'), '가.png', true],
    ['My photo', 'folder/photo.png', false],
    ['photo of a cat', 'folder/photo.png', false],
    ['photo.jpg', 'folder/photo.png', false],
    ['folder', 'folder/photo.png', false],
    ['', 'folder/photo.png', false],
  ])('knows whether %j only names %s', (alt, path, expected) => {
    expect(namesFile(alt, path)).toBe(expected);
  });

  it('puts the addresses in the text', () => {
    const image = { path: 'a.png', type: 'png' as const, hash: 'h', url: 'https://x/i.png' };
    const parts = ['a ', { alt: 'A cat', image }, ' b ', { alt: '', image }];
    expect(bodyWithImages(parts)).toBe('a ![A cat](https://x/i.png) b ![](https://x/i.png)');
  });
});

// Each expectation is what Obsidian shows. It is not always what CommonMark says.
describe('code next to quotes', () => {
  const isCode = (text: string) =>
    [...text.matchAll(/\[\[N\]\]/g)].map(({ index }) => maskCode(text)[index] === CODE);

  it.each([
    ['indented code right after a quote', '> quote\n    [[N]]'],
    ['indented code that leaves an inner quote', '> > quote\n>     [[N]]'],
    ['indented code in a quote after a list', '- item\n\n>     [[N]]'],
    ['indented code in a quote inside a list item', '- item\n\n  >     [[N]]'],
    ['a tab after a quote mark', '>\t[[N]]'],
    ['a tab after a quote mark with a space', '> > quote\n> \t[[N]]'],
    ['a tab after an inner quote mark', '>>\t[[N]]'],
    ['a quote mark after the tab', '>\t> [[N]]'],
    ['indented code after a lazy line of a quote', '> quote\nlazy\n    [[N]]'],
    ['indented code after a quoted list', '> - item\n    [[N]]'],
    ['a list marker that is indented after a quote', '> quote\n    - [[N]]'],
    ['indented code after an embedded image in a quote', '> quote\n    ![[N]]'],
    ['code after a quoted list has ended', '> - item\n>\n> > quote\n>     [[N]]'],
  ])('finds %s', (_case, text) => {
    expect(isCode(text)).toEqual([true]);
  });

  it.each([
    ['an indented lazy line of a paragraph in a quote', '> quote\n>     [[N]]'],
    ['an indented line after a paragraph', 'text\n    [[N]]'],
    ['an indented line after a blank line ends a quote', '> quote\n\ntext\n    [[N]]'],
    ['an indented quote mark after a quote', '> quote\n    > [[N]]'],
    ['a tab after a quote mark inside a paragraph', '> quote\n>\t[[N]]'],
    ['a paragraph of a quoted list item', '> - item\n>\n>     [[N]]'],
    ['a paragraph of a quoted list item after a tab', '> - item\n>\n>\t[[N]]'],
    ['a quoted list item that goes on after an inner quote', '> - item\n> > quote\n>     [[N]]'],
    ['a list item that goes on after a quote', '- item\n> quote\n    [[N]]'],
    ['a list item that goes on after a quote in it', '- item\n\n  >     code\n\n    [[N]]'],
    ['an indented line after a heading that ends a quote', '> quote\n# title\ntext\n    [[N]]'],
    ['an indented line after a rule that ends a quote', '> quote\n---\ntext\n    [[N]]'],
    ['an indented line after a fence that ends a quote', '> q\n```\na\n```\ntext\n    [[N]]'],
    ['a list item that goes on after an empty quote line', '- item\n>\ntext\n    [[N]]'],
    ['a list item that goes on after a quote with an empty line', '- item\n> \n> quote\n    [[N]]'],
    ['a lazy line of a quote that starts after a list marker', '- > quote\n>     [[N]]'],
    ['a tab after a quote mark under such a quote', '- > quote\n> \t[[N]]'],
    ['a tab after a quote mark under a table row', '> quote\n| a |\n>\t[[N]]'],
    ['a space before a tab after a quote', '> quote\n \t[[N]]'],
    ['a space before a tab after code that ends a quote', '> quote\n    code\n \t[[N]]'],
  ])('keeps %s as text', (_case, text) => {
    expect(isCode(text)).toEqual([false]);
  });
});

// Each expectation is what Obsidian shows.
describe('code in a quote after a quoted list has ended', () => {
  const endings = [
    ['a heading', '# title'],
    ['a rule', '---'],
    ['a rule of stars', '***'],
    ['a spaced rule', '- - -'],
    ['a fence', '```\nx\n```'],
    ['a list item', '- b'],
    ['a numbered list', '1. b'],
    ['a number after a rule', '---\n10. b'],
    ['an HTML comment', '<!-- c -->'],
  ];
  const ended = [
    ...endings.map(([name, line]) => [name, `> - item\n${line}\n>     `]),
    ['a heading in the quote', '> - item\n> # title\n>     '],
    ['a fence in the quote', '> - item\n> ```\n> x\n> ```\n>     '],
    ['a heading before an inner quote', '> > - item\n# title\n> >     '],
    ['a heading in an outer quote', '> > - item\n> # title\n> >     '],
    ['a list item in an outer quote', '> > - item\n> - b\n> >     '],
    ['a heading in an inner quote', '> > - item\n> > # title\n> >     '],
    ['a heading that leaves two quoted lists', '> - a\n> > - item\n> # title\n>     '],
  ];
  const goingOn = [
    ['a definition', '> - item\n[a]: b\n>     '],
    ['a number that cannot break into the text', '> - item\n10. b\n>     '],
    ['such a number before a tab', '> - item\n10. b\n>\t'],
    ['such a number after code in an inner quote', '> - item\n> >     x\n 10. b\n>\t'],
    ['a footnote', '> > - item\n> [^1]: a\n> >     '],
    ['a table row', '> - item\n| a |\n>     '],
    ['text', '> - item\ntext\n>     '],
    ['an indented heading in the quote', '> - item\n>   # title\n>     '],
    ['a comment in the quote', '> - item\n> <!-- c -->\n>     '],
  ];
  const isCode = (text: string) => maskCode(text)[text.indexOf('[[')] === CODE;

  it.each(ended)('finds a link and an image after %s', (_case, before) => {
    expect(isCode(`${before}[[N]]`)).toBe(true);
    expect(found(`${before}![[photo.png]]`)).toEqual([]);
  });

  it.each(goingOn)('keeps the list after %s', (_case, before) => {
    expect(isCode(`${before}[[N]]`)).toBe(false);
    expect(found(`${before}![[photo.png]]`)).toEqual([['photo.png', '']]);
  });
});

// Each expectation is what Obsidian shows.
describe('rare shapes of code next to a quote', () => {
  const isCode = (before: string) => maskCode(`${before}[[N]]`)[before.length] === CODE;
  const code: [string, string][] = [
    ['after code that leaves a quoted footnote', '>[^1]:\n    |\n> \t'],
    ['after code that leaves a footnote in two quotes', '>>[^1]:\n    d\n>>     '],
    ['after an empty quote on the line of a list marker', '>- >\n>>     '],
    ['after an empty quote on a list marker outside a quote', '- >\n>     '],
    ['after a heading that ends a list outside a quote', '-\n>\n#\n\t'],
    ['after a quote mark that is left of the text of a list', '[^1]:\n\n >#\n\t'],
    ['after indented code that starts with a marker', '    -\n>a\n>\n    [^1]:\n    '],
    ['after a blank line under a quoted list with an indented marker', '>    - \n>\n>     '],
    ['after a blank line under such a list with text', '>    - x\n>\n>     '],
  ];
  const text: [string, string][] = [
    ['in a footnote that an empty quote takes in', '>\n[^1]:\n>\t'],
    ['in a footnote that a quote takes in, after an empty line in it', '>\n[^1]:\n>\n>     '],
    ['under a quoted list with a marker at the margin', '>- x\n>\n>     '],
  ];

  it.each(code)('finds a link and an image in code %s', (_case, before) => {
    expect(isCode(before)).toBe(true);
    expect(found(`${before}![[photo.png]]`)).toEqual([]);
  });

  it.each(text)('keeps a link and an image as text %s', (_case, before) => {
    expect(isCode(before)).toBe(false);
    expect(found(`${before}![[photo.png]]`)).toEqual([['photo.png', '']]);
  });
});
