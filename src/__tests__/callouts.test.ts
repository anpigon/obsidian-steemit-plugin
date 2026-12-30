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

describe('a list marker before indented code', () => {
  it.each([
    '-     ==a==',
    '1.      ==a==',
    '10)     ==a==',
    '- \t==a==',
    '-\t\t==a==',
    '- [ ]     ==a==',
    '> -     ==a==',
    '-     - ==a==',
    '-     > ==a==',
    '-     ==a==\n      ==b==',
    '- a\n\n-     ==a==\n\n      ==b==',
  ])('leaves %j as it is', text => {
    expect(convert(text)).toBe(text);
  });

  it.each([
    ['-    ==a==', '-    <b>a</b>'],
    ['-\t==a==', '-\t<b>a</b>'],
    ['1.    ==a==', '1.    <b>a</b>'],
    ['-     x\n  ==a==', '-     x\n  <b>a</b>'],
  ])('writes %j in bold', (text, expected) => {
    expect(convert(text)).toBe(expected);
  });
});

describe('indented text after a list', () => {
  it('is code where it leaves the list', () => {
    expect(convert('1.    ==a==\n\n    ==b==\n    ==c==')).toBe(
      '1.    <b>a</b>\n\n    ==b==\n    ==c==',
    );
    expect(convert('10)  x\n\n    ==b==\n\n==c==')).toBe('10)  x\n\n    ==b==\n\n<b>c</b>');
  });

  it('is code after a list item whose further lines are indented less', () => {
    for (const text of ['*   x\n  y\n\n      ==c==', '10)  x\n    a\n\n        ==c==']) {
      expect(convert(text)).toBe(text);
    }
  });

  it('is code outside the list also after a line that is indented less', () => {
    const text = '1.   x\r\n  y\r\n\r\n    ==c==';
    expect(convert(text)).toBe(text);
  });

  it('stays in a list that a line without indent goes on with', () => {
    expect(convert('10)   x\ny\n\n      ==c==')).toBe('10)   x\ny\n\n      <b>c</b>');
  });

  it('leaves code after a list that an indented paragraph ended', () => {
    const text = '1.       x\n\n  y\n\n    ==c==';
    expect(convert(text)).toBe(text);
  });

  it('is text where it stays in the list', () => {
    expect(convert('-   x\n\n    ==b==')).toBe('-   x\n\n    <b>b</b>');
    expect(convert('1.    x\n\n     ==b==')).toBe('1.    x\n\n     <b>b</b>');
  });
});

describe('a line that starts with $$ and is not closed', () => {
  it.each(['$$ x\n==a==', '> [!note] T\n$$ ==a==\n', '> $$ x\n> ==a=='])(
    'starts a formula in %j where a line follows',
    text => {
      expect(convert(text).replace('<b>T</b>\n', '[!note] T')).not.toContain('<b>');
    },
  );

  it('starts a formula where the list goes on after an empty line', () => {
    for (const text of ['- > x\n$$ ==a==\n\n- y', '- x\n$$ ==a==\n\n  y']) {
      expect(convert(text)).toBe(text);
    }
  });

  it('is text at the end of a list', () => {
    expect(convert('- > x\n$$ ==a==\n')).toBe('- > x\n$$ <b>a</b>\n');
    expect(convert('- > x\n$$ ==a==\n\ny')).toBe('- > x\n$$ <b>a</b>\n\ny');
    expect(convert('- > x\n$$ ==a==\n- y')).toBe('- > x\n$$ <b>a</b>\n- y');
  });

  it('is text', () => {
    expect(convert('> $$ ==a==\n')).toBe('> $$ <b>a</b>\n');
    expect(convert('> [!note] T\n$$ ==a==')).toBe('> <b>T</b>\n>\n> $$ <b>a</b>');
    expect(convert('$$x$$ ==a==')).toBe('$$x$$ <b>a</b>');
  });
});

describe('text after a fence in a quote or a list', () => {
  it.each([
    ['> ```\n> code\n> ```\n> ==h==', '> ```\n> code\n> ```\n> <b>h</b>'],
    ['> ```\n> code\n> ```\n>\n> ==h==', '> ```\n> code\n> ```\n>\n> <b>h</b>'],
    [
      '> [!note] T\n> ```\n> c\n> ```\n> > [!tip] in\n> > b',
      '> <b>T</b>\n>\n> ```\n> c\n> ```\n> > <b>in</b>\n> >\n> > b',
    ],
    ['- ```\n  c\n  ```\n  ==h==', '- ```\n  c\n  ```\n  <b>h</b>'],
    ['- a\n  ```\n  c\n  ```\n  ==h==', '- a\n  ```\n  c\n  ```\n  <b>h</b>'],
    ['> ````\n> ```\n> ==x==\n> ````\n> ==h==', '> ````\n> ```\n> ==x==\n> ````\n> <b>h</b>'],
    ['> ~~~\n> ```\n> ~~~\n> ==h==', '> ~~~\n> ```\n> ~~~\n> <b>h</b>'],
    ['> ```\n> ``` x\n> ==x==\n> ```\n> ==h==', '> ```\n> ``` x\n> ==x==\n> ```\n> <b>h</b>'],
    ['- ```\n  c\n\n  ==x==\n  ```\n  ==h==', '- ```\n  c\n\n  ==x==\n  ```\n  <b>h</b>'],
    ['> ```\n> c\n\n==h==', '> ```\n> c\n\n<b>h</b>'],
    ['> ```\n> c\n- ==h==', '> ```\n> c\n- <b>h</b>'],
    ['- ```\n  c\n\n==h==', '- ```\n  c\n\n<b>h</b>'],
    ['> ```a```\n> ==h==', '> ```a```\n> <b>h</b>'],
    ['- a\n  ```\n3. ==h==', '- a\n  ```\n3. <b>h</b>'],
  ])('converts %j', (text, expected) => {
    expect(convert(text)).toBe(expected);
  });

  it.each([
    '> ```\n> code\n```\n==h==',
    '> ```\n> code\n```\n> ==h==',
    '> ```\n> c\n> > ==x==',
    '> > ```\n> > c\n> ==x==',
    '- ```\n  c\n==x==',
    '> ```\n>     ```\n> ==x==',
  ])('keeps the code of %j', text => {
    expect(convert(text)).toBe(text);
  });
});

describe('what follows a callout title', () => {
  it.each(['<div>\noutside\n</div>', '<!-- c -->', '<pre>\ny\n</pre>', '<?x?>', '<details>'])(
    'leaves %j outside the quote',
    after => {
      expect(convert(`> [!note] T\n${after}`)).toBe(`> <b>T</b>\n${after}`);
    },
  );

  it('keeps a formula block outside the quote, also on Steemit', () => {
    expect(convert('> [!note] T\n$$\nx\n$$')).toBe('> <b>T</b>\n\n$$\nx\n$$');
    expect(convert('> [!note] T\r\n$$x\r\ny$$')).toBe('> <b>T</b>\r\n\r\n$$x\r\ny$$');
  });

  it('takes a line with four spaces into a callout in a list', () => {
    expect(convert('- > [!note] T\n    ==a==')).toBe('- > <b>T</b>\n  >\n  > <b>a</b>');
    expect(convert('- > [!note] T\n      ==a==')).toBe('- > <b>T</b>\n      ==a==');
  });

  it('leaves a numbered list after a callout in a list outside it', () => {
    expect(convert('- > [!note] T\n2. y')).toBe('- > <b>T</b>\n2. y');
  });

  it.each([
    ['| a |\n|---|\n| 1 |', '> | a |\n> |---|\n> | 1 |'],
    ['a | b\n--|--\n1 | 2\n\nz', '> a | b\n> --|--\n> 1 | 2\n\nz'],
    ['2. y\n3. z', '> 2. y\n> 3. z'],
    ['<span>s</span>', '> <span>s</span>'],
    ['$$ x', '> $$ x'],
    ['$$x$$ y', '> $$x$$ y'],
  ])('takes %j into the quote', (after, written) => {
    expect(convert(`> [!note] T\n${after}`)).toBe(`> <b>T</b>\n>\n${written}`);
  });
});

describe('long texts of unclosed marks', () => {
  it.each(['![', '![[', '[', '<!--', '[[', '](', '<a ', '$', '==a ', '- ', '> ', '```\n'])(
    'takes little time for %j',
    unit => {
      const text = unit.repeat(Math.ceil(60000 / unit.length));
      const mask = maskCode(text);
      const start = Date.now();
      convertCalloutsAndHighlights(text, mask);
      expect(Date.now() - start).toBeLessThan(200);
    },
  );
});

describe('shapes that the second comparison found', () => {
  it.each([
    '> 1.   x\n>\n>     ==a==',
    '>  <div>\n> ==a==',
    '> ``.==x==`',
    'a ``b ==c==` d',
    '- ```\n  c\n> ---\n==x==',
  ])('leaves %j as it is', text => {
    expect(convert(text)).toBe(text);
  });
});

describe('a number that does not start a list', () => {
  it('leaves the deeply indented text after it as code', () => {
    expect(convert('x\n10)  ==a==\n\n        ==b==')).toBe('x\n10)  <b>a</b>\n\n        ==b==');
  });
});

describe('further paragraphs of a footnote', () => {
  it('are text', () => {
    expect(convert('a[^1]\n\n[^1]: b\n\n    ==c==')).toBe('a[^1]\n\n[^1]: b\n\n    <b>c</b>');
  });
});

describe('many empty lines in a fence of a list', () => {
  it('takes little time', () => {
    const text = `- \`\`\`\n${'\n'.repeat(60000)}  a`;
    const mask = maskCode(text);
    const start = Date.now();
    convertCalloutsAndHighlights(text, mask);
    expect(Date.now() - start).toBeLessThan(200);
  });
});

describe('many lines of indented code', () => {
  it.each(['      x\n\n', '>     x\n>\n'])('are read in linear time: %j', unit => {
    const text = unit.repeat(8000);
    const mask = maskCode(text);
    const start = Date.now();
    convertCalloutsAndHighlights(text, mask);
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('a link address with brackets', () => {
  it.each([
    '[x](https://e.com/(a(b)==c==d))',
    '[x](u(a(b(c)))==d==)',
    '![x](https://e.com/(a(b)==c==d))',
    '[x](u(a(b)) "t ==a==")',
    '[x](\nu==a==)',
    '[x](u "(==a==")',
  ])('leaves %j as it is', text => {
    expect(convert(text)).toBe(text);
  });

  it.each([
    ['[x](a(b(c))) ==e==', '[x](a(b(c))) <b>e</b>'],
    ['[x]((==a==)', '[x]((<b>a</b>)'],
  ])('writes %j in bold where there is no link', (text, expected) => {
    expect(convert(text)).toBe(expected);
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

describe('the end of a block on an indented line', () => {
  it.each([
    '<pre>\n\n    </pre>\n\n',
    '<!--\n\n    -->\n\n',
    '$$\n\n    $$\n\n',
    '> <pre>\n>\n>     </pre>\n>\n> ',
    '- <pre>\n\n      </pre>\n\n',
    '- x\n\n  $$\n\n      $$\n\n  ',
    '<pre>\n\n-      </pre>\n\n',
    '> <pre>\n\n',
    '> <div>\n\n',
    '> $$\n\n',
    '> > <pre>\n>\n> ',
  ])('is found: %j', block => {
    expect(convert(`${block}==h==`)).toBe(`${block}<b>h</b>`);
  });

  it.each([
    '> <pre>\n>\n==h==',
    '> <!--\n\n==h==',
    '<pre>\n\n    ==h==\n</pre>',
    '> <script>\n\n==h==',
    '> <iframe>\n\n==h==',
    '> <pre>\n<!--\n\n==h==',
  ])('is not taken too early in %j', text => {
    expect(convert(text)).toBe(text);
  });
});

describe('a link over two lines', () => {
  it.each([
    '[x](foo==bar==\n)',
    '[x](foo==bar==\n"t")',
    '[x](\nfoo==bar==\n)',
    '> [x](foo==bar==\n> )',
    '> [x](foo==bar==\n)',
    '[x](foo==bar==  \n  "t"  \n  )',
    '[x](a==b==\r\n)',
    '- [x](a==b==\n  )',
    '[x](u "t ==a==\n==b==")',
    "[x](u\n'==t=='\n)",
    '[x](u\n(==t==)\n)',
    '[x](u (t\n==s==))',
    '> [x](\na==b==\n> "t ==s==")',
    '> - [x](foo==bar==\n"t\n>   ==s==")',
    '[a]:\nfoo==bar==',
    '> [a]:\n> ==u==',
    '[a]:\nu "==t=="',
    '[a]: u "t\n==x=="',
  ])('leaves %j as it is', text => {
    expect(convert(text)).toBe(text);
  });

  it('keeps the address of an image', () => {
    expect(convert('![x](a==b==\n) ==h==')).toBe('![x](a==b==\n) <b>h</b>');
  });

  it.each([
    '[x](foo ==h==\n\n)',
    '[x](foo ==h==\n)',
    '[x](foo==h==\n\n)',
    '[x](\n\nfoo==h==)',
    '[x](foo==h==\nb)',
    '[x](\n==h== b)',
    '- [x](foo==h==\n- )',
    '[x](foo==h==\n# )',
    '[x](foo==h==\n> )',
    '[x](foo==h==\n---\n)',
    '[x](u "t\n\n==h==")',
    '[x](u "t\n- ==h==")',
    '[a]:\n==h== w',
  ])('is none in %j', text => {
    expect(convert(text)).toContain('<b>h</b>');
  });
});

describe('long input for a pattern', () => {
  const runs = (length: number) => {
    let text = '';
    for (let n = 1; text.length < length; n++) text += `${'`'.repeat(n)} `;
    return text;
  };
  it.each([
    ['list markers in one line', `${'- '.repeat(32000)}x`],
    ['a run of backticks', `a ${'`'.repeat(64000)} ==h==`],
    ['runs of backticks', `a ${runs(64000)} ==h==`],
    ['quote marks after a title', `> [!a]\n${'> '.repeat(32)}x`],
    ['spaces in a table delimiter', `a|\n-- ${'\t'.repeat(64000)}x`],
    ['backslashes in a title', `> [!a] ${'\\'.repeat(64000)}x`],
    ['footnote marks', '[^'.repeat(32000)],
    ['a tag name in a highlight', `==<${'a'.repeat(64000)}==`],
    ['link addresses that go on', `[x](${'\n'.repeat(1)}${'a'.repeat(64000)}\n)`],
    ['titles that go on', '[x](u "'.repeat(9000)],
  ])('takes linear time with %s', (_, text) => {
    const mask = maskCode(text);
    const start = Date.now();
    convertCalloutsAndHighlights(text, mask);
    expect(Date.now() - start).toBeLessThan(500);
  });
});
