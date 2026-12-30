import { convertCalloutsAndHighlights } from '../helpers/callouts';
import { CODE, maskCode } from '../helpers/comments';

const convert = (text: string) => convertCalloutsAndHighlights(text).text;

describe('callouts', () => {
  it('writes the title in bold on a line of its own', () => {
    expect(convert('> [!note] Bread list\n> flour')).toBe('> <b>Bread list</b>\n>\n> flour');
  });

  it.each([
    ['warning', 'Warning'],
    ['NOTE', 'Note'],
    ['my-type', 'My type'],
    ['MY_type Two', 'My_type two'],
    ['TL;DR', 'Tl;dr'],
    ['  note  ', 'Note'],
    ['über-cool', 'Über cool'],
  ])('names a callout without a title after its type %s', (type, title) => {
    expect(convert(`> [!${type}]`)).toBe(`> <b>${title}</b>`);
  });

  it('leaves out the fold sign and the metadata', () => {
    expect(convert('> [!tip]- Folded\n> a')).toBe('> <b>Folded</b>\n>\n> a');
    expect(convert('> [!tip|wide]+\n> a')).toBe('> <b>Tip</b>\n>\n> a');
  });

  it('adds no empty line when nothing follows', () => {
    expect(convert('> [!note] T\n\ntext')).toBe('> <b>T</b>\n\ntext');
    expect(convert('> [!note] T\n>\n> a')).toBe('> <b>T</b>\n>\n> a');
    expect(convert('> [!note] T\n---\n')).toBe('> <b>T</b>\n---\n');
  });

  it('keeps a line without the quote mark in the quote', () => {
    expect(convert('> [!note] T\nlazy\nmore')).toBe('> <b>T</b>\n>\n> lazy\nmore');
  });

  it('handles nested callouts and callouts in lists', () => {
    expect(convert('> [!note] A\n> > [!tip] B\n> > y')).toBe(
      '> <b>A</b>\n>\n> > <b>B</b>\n> >\n> > y',
    );
    expect(convert('- > [!note] T\n  > x')).toBe('- > <b>T</b>\n  >\n  > x');
    expect(convert('1. a\n   > [!warning]\n   > x')).toBe(
      '1. a\n   > <b>Warning</b>\n   >\n   > x',
    );
  });

  it('keeps CRLF line ends', () => {
    expect(convert('> [!note] 😀\r\n> a\r\n')).toBe('> <b>😀</b>\r\n>\r\n> a\r\n');
  });

  it.each([
    '[!note] T',
    '> a\n> [!note] T',
    '> \n> [!note] T',
    '>  [!note] T',
    '>\t[!note] T',
    '\\> [!note] T',
    '> \\[!note] T',
    '> [!] T',
    '> [!note]T',
    '> [!note](x) T',
    '> [!note]: T',
    '> # [!note] T',
    '> - [!note] T',
    '    > [!note] T',
    '```\n> [!note] T\n```',
    '> ```\n> [!note] T\n> ```',
    '$$\n> [!note] T\n$$',
    '<!--\n> [!note] T\n-->',
    '<div>\n> [!note] T\n</div>',
    '> [!note] `a\n> b`',
  ])('leaves %j as it is', text => {
    expect(convert(text)).toBe(text);
  });
});

describe('highlights', () => {
  it.each([
    ['a ==b== c', 'a <b>b</b> c'],
    ['a==b==c', 'a<b>b</b>c'],
    ['**==a==**', '**<b>a</b>**'],
    ['==**a**==', '<b>**a**</b>'],
    ['한==글==입니다', '한<b>글</b>입니다'],
    ['😀==😀==😀', '😀<b>😀</b>😀'],
    ['===a===', '<b>=a</b>='],
    ['==a== ==b==', '<b>a</b> <b>b</b>'],
    ['==a\r\nb==', '<b>a\r\nb</b>'],
    ['> ==a\n> b==', '> <b>a\n> b</b>'],
    ['==`a`==', '<b>`a`</b>'],
    ['==[[x]]==', '<b>[[x]]</b>'],
    ['==![[a.png]]==', '<b>![[a.png]]</b>'],
    ['[==a==](u==v==)', '[<b>a</b>](u==v==)'],
    ['# ==h==\n==i==\n===', '# <b>h</b>\n<b>i</b>\n==='],
    ['| ==a== | ==b\\|c== |\n|---|---|', '| <b>a</b> | <b>b\\|c</b> |\n|---|---|'],
    ['> [!note] ==a== b', '> <b><b>a</b> b</b>'],
    ['==http://e.com==', '<b>http://e.com</b>'],
  ])('writes %j in bold', (text, expected) => {
    expect(convert(text)).toBe(expected);
  });

  it.each([
    'a == b == c',
    '====',
    '== a==',
    '==a ==',
    '==a\n\nb==',
    '==a',
    'a ==b\n> c==',
    '\\==a==',
    '==a\\==',
    '`==a==`',
    '    ==a==',
    '```\n==a==\n```',
    '==a `==` b==',
    '[[a==b==c]]',
    '![[a==b]]',
    '==![[a==b.png]]==',
    '[[x|==a==]]',
    '![==a==](u.png)',
    '[t](a==b==c)',
    'http://x.com/?a==b==',
    'http://e.com/==a==',
    '<a title="==x==">t</a>',
    '<div>\n==a==\n</div>',
    '<span>\n==a==',
    '<!-- ==a== -->',
    '$a==b==$',
    '$$\n==a==\n$$',
    '$$a==b==$$',
    'T\n===',
    '==a\n- b==',
    '==a\n===',
    '**a ==b** c==',
    '[x ==y](u) z==',
    '==<span>==',
    '| ==a | b== |\n|---|---|',
    '[==a==]\n\n[==a==]: u',
  ])('leaves %j as it is', text => {
    expect(convert(text)).toBe(text);
  });
});

describe('shapes where Obsidian differs from a plain reading', () => {
  it('takes a line of "=" without a paragraph above it for text', () => {
    expect(convert('> ===\n> a==')).toBe('> <b>=\n> a</b>');
  });

  it.each([
    'see http://e.com/?q==a==. ==x',
    '\\http://e.com/?q==a== b',
    '> ```\n  ==a==',
    '- \n\t~~~\n  ==a==',
    '> \n<i>a</i> |\n\t==a==',
    '> `\n==a== \n`',
    '</div>\n- > \n>==a==',
  ])('leaves %j as it is, or its highlight', text => {
    expect(convert(text)).toBe(text);
  });

  it('keeps indented code after a title as code', () => {
    expect(convert('> [!note]\n\t==a==')).toBe('> <b>Note</b>\n\t==a==');
    expect(convert('> [!note]\n>     ==a==')).toBe('> <b>Note</b>\n>\n>     ==a==');
  });

  it('keeps a long paragraph of unclosed marks fast', () => {
    const text = '==a '.repeat(50000);
    const start = Date.now();
    expect(convert(text)).toBe(text);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe('the mask', () => {
  it('moves with the text, counted in UTF-16 units', () => {
    for (const eol of ['\n', '\r\n']) {
      const text = ['> [!note] 😀 ==😀==', '> `![[😀.png]]`', '😀 ==`![[b.png]]`== end'].join(eol);
      const result = convertCalloutsAndHighlights(text);
      expect(result.mask).toHaveLength(result.text.length);
      expect(result.mask).toBe(maskCode(result.text));
      expect(result.mask.split(CODE).length).toBe(maskCode(text).split(CODE).length);
    }
  });
});
