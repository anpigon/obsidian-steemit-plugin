import {
  applyPostFrontMatter,
  parseSteemitUrl,
  postUrl,
  saveUrl,
  steemitPostUrl,
  removeObsidianComments,
  stripFrontmatter,
  publishesCodeComment,
} from '../helpers/utils';
import { findEmbeds } from '../helpers/images';

describe('applyPostFrontMatter', () => {
  it('sets category, title, permlink and tags from the post', () => {
    const frontMatter: Record<string, unknown> = { draft: false, author: 'anpigon' };

    applyPostFrontMatter(frontMatter, {
      category: 'hive-101145',
      title: 'My title',
      permlink: 'my-permlink',
      tags: 'steemit, hive',
    });

    expect(frontMatter).toEqual({
      draft: false,
      author: 'anpigon',
      category: 'hive-101145',
      title: 'My title',
      permlink: 'my-permlink',
      tags: 'steemit, hive',
    });
  });

  it('deletes the managed keys when the post value is empty', () => {
    const frontMatter: Record<string, unknown> = {
      category: 'old-category',
      title: 'Old title',
      permlink: 'old-permlink',
      tags: 'old, tags',
      draft: false,
      other: 0,
    };

    applyPostFrontMatter(frontMatter, {
      category: '',
      title: '',
      permlink: '',
      tags: '',
    });

    expect(frontMatter).toEqual({ draft: false, other: 0 });
  });

  it('preserves unrelated keys, including falsy ones, when only some values are set', () => {
    const frontMatter: Record<string, unknown> = {
      category: 'old-category',
      title: 'Old title',
      permlink: 'old-permlink',
      tags: 'old, tags',
      draft: false,
      count: 0,
      note: '',
    };

    applyPostFrontMatter(frontMatter, {
      category: 'hive-101145',
      title: '',
      permlink: 'new-permlink',
      tags: '',
    });

    expect(frontMatter).toEqual({
      category: 'hive-101145',
      permlink: 'new-permlink',
      draft: false,
      count: 0,
      note: '',
    });
  });
});

describe('applyPostFrontMatter with list properties', () => {
  it('keeps tags as a list when the note stores them as a list', () => {
    const frontMatter: Record<string, unknown> = { tags: ['a', 'b'] };

    applyPostFrontMatter(frontMatter, { category: '', title: '', permlink: '', tags: 'a,b, c' });

    expect(frontMatter).toEqual({ tags: ['a', 'b', 'c'] });
  });
});

describe('stripFrontmatter', () => {
  it('removes the frontmatter block', () => {
    expect(stripFrontmatter('---\ntitle: Hello\n---\nBody text')).toBe('Body text');
  });

  it('leaves content without frontmatter unchanged', () => {
    expect(stripFrontmatter('Hello\nWorld')).toBe('Hello\nWorld');
  });
});

describe('stripFrontmatter with indented first lines', () => {
  it.each([
    ['    [[a]] ![[b.png]]', '    [[a]] ![[b.png]]'],
    ['\t[[a]]\nnext', '\t[[a]]\nnext'],
    ['\n\n    [[a]]', '    [[a]]'],
    [' \r\n\t\r\n  \t[[a]]', '  \t[[a]]'],
    ['\uFEFF    [[a]]', '    [[a]]'],
    ['\n  text', '  text'],
    ['\uFEFF\n\u00a0\ntext', 'text'],
    ['\u00a0    text', 'text'],
  ])('keeps only the indent of the first line with text: %j', (note, body) => {
    expect(stripFrontmatter(note)).toBe(body);
  });

  it.each([
    '---\ntitle: a\n---\nBody',
    '\n\n  ---\ntitle: a\n---\nBody',
    '\uFEFF\t---\r\ntitle: a\r\n---\r\nBody',
  ])('still removes the properties: %j', note => {
    expect(stripFrontmatter(note)).toBe('Body');
  });

  it.each([
    '    ![[a.png]] %% secret %%\ntext',
    '    %% secret %%\ntext',
    '\ttext %% secret %% more',
    '    > %% secret %%',
    '    code %% secret\n\ntext',
    '    code\n    %% secret\ntext',
    '    %% a %% %% secret %%\ntext',
    '\uFEFF\r\n    %% secret %%\r\ntext',
  ])('keeps code with a %%%% comment as code, and says so: %j', note => {
    const body = stripFrontmatter(note);

    expect(body).toBe(note.replace(/^\uFEFF\r\n/, ''));
    expect(removeObsidianComments(body)).toContain('secret');
    expect(publishesCodeComment(note)).toBe(true);
  });

  it.each([
    ' %% secret %%\ntext',
    '   %% secret %%\ntext',
    ' \ttext %% secret %%',
    '  \ttext %% secret %%',
    '   \ttext %% secret %%',
  ])('removes a comment after an indent that is not code: %j', note => {
    expect(removeObsidianComments(stripFrontmatter(note))).not.toContain('secret');
    expect(publishesCodeComment(note)).toBe(false);
  });

  it.each([' \t%% secret %%\ntext', '  \ttext %% secret %%'])(
    'does not publish the indent of spaces and a tab before a comment: %j',
    note => {
      expect(stripFrontmatter(note)).toBe(note.trimStart());
    },
  );

  it.each([
    'text %% secret %%',
    '    code\n\n%% secret %%',
    '    code\ntext',
    '---\ntitle: a\n---\n    %% secret %%',
    '---\ntitle: a\n---\n\n    %% secret %%\ntext',
    '    %% secret %%',
  ])('does not say so where nothing changes: %j', note => {
    expect(publishesCodeComment(note)).toBe(false);
  });

  it.each([
    '    ',
    '\t',
    '  \t ',
    '\n\n    ',
    '\r\n \r\n\t',
    '\uFEFF  ',
    '  %% secret %%',
    '    %% secret %%',
    '\t%%\nsecret\n%%',
    '   %% never closed',
  ])('leaves nothing of a note with nothing to publish: %j', note => {
    expect(removeObsidianComments(stripFrontmatter(note))).toBe('');
  });

  it('finds no image in an indented first line', () => {
    expect(findEmbeds(stripFrontmatter('    ![[a.png]] ![b](b.png)'))).toEqual([]);
    expect(findEmbeds(stripFrontmatter('\n![[a.png]]'))).toHaveLength(1);
  });
});

describe('removeObsidianComments', () => {
  it('removes a %% comment block', () => {
    const result = removeObsidianComments('Visible\n%%\nHidden\n%%\nVisible again');
    expect(result).not.toContain('Hidden');
    expect(result).toContain('Visible');
    expect(result).toContain('Visible again');
  });

  it('leaves text without comments unchanged', () => {
    expect(removeObsidianComments('Hello world')).toBe('Hello world');
  });
});

describe('stripFrontmatter with CRLF line endings', () => {
  it('removes the frontmatter block', () => {
    expect(stripFrontmatter('---\r\ntitle: Hello\r\n---\r\nBody\r\ntext')).toBe('Body\r\ntext');
  });

  it('removes an empty frontmatter block and keeps a later horizontal rule', () => {
    expect(stripFrontmatter('---\r\n---\r\nBody\r\n---\r\nmore')).toBe('Body\r\n---\r\nmore');
  });
});

describe('parseSteemitUrl', () => {
  it.each([
    'https://steemit.com/kr/@author/my-post',
    'https://steemit.com/@author/my-post',
    'https://steemit.com/@author/my-post/',
    'https://steemit.com/kr/@author/my-post?sort=new#comments',
    ' https://steemit.com/@author/my-post ',
  ])('reads the author and permlink from %j', url => {
    expect(parseSteemitUrl(url)).toEqual({ author: 'author', permlink: 'my-post' });
  });

  it.each([
    '',
    'not a url',
    'https://steemit.com/@author',
    'https://steemit.com/kr/author/my-post',
    'https://steemit.com/@/my-post',
    'https://steemit.com/a/b/@author/my-post',
    'https://steemit.com/@author/my-post/extra',
  ])('rejects %j', url => {
    expect(parseSteemitUrl(url)).toBeNull();
  });
});

describe('postUrl', () => {
  it('returns the address of a post', () => {
    expect(postUrl('some.author-1', 'my-post-1')).toBe(
      'https://steemit.com/@some.author-1/my-post-1',
    );
  });

  it.each([
    ['', 'p'],
    ['author', ''],
    ['author', '..'],
    ['author', 'a/b'],
    ['author', 'a?b'],
    ['Author', 'p'],
    ['author/x', 'p'],
    ['author', 'a b'],
  ])('refuses %j and %j', (author, permlink) => {
    expect(postUrl(author, permlink)).toBeNull();
  });
});

describe('steemitPostUrl', () => {
  it.each([
    'https://steemit.com/@author/my-post',
    ' http://www.steemit.com/kr/@author/my-post#comments ',
    'https://STEEMIT.com/hive-1/@author/my-post?x=1',
  ])('reads %j', url => {
    expect(steemitPostUrl(url)).toBe('https://steemit.com/@author/my-post');
  });

  it.each([
    'https://example.com/@author/my-post',
    'https://steemit.com.example.com/@author/my-post',
    'https://steemit.com@example.com/@author/my-post',
    'https://example.com/https://steemit.com/@author/my-post',
    'javascript:alert(1)//steemit.com/@author/my-post',
    'https://steemit.com/@author',
    'https://steemit.com/@author/%2e%2e',
    'steemit.com/@author/my-post',
    '',
    undefined,
    null,
    1,
    ['https://steemit.com/@author/my-post'],
  ])('refuses %j', url => {
    expect(steemitPostUrl(url)).toBeNull();
  });
});

describe('saveUrl', () => {
  const url = 'https://steemit.com/@author/my-post';

  it.each([[{}], [{ url: '' }], [{ url: ' ' }], [{ url: null }], [{ url: [] }]])(
    'fills in %j',
    frontMatter => {
      expect(saveUrl(frontMatter, url, null)).toBe(url);
      expect(frontMatter).toEqual({ url });
    },
  );

  const previous = 'https://steemit.com/@author/old';

  it.each([
    previous,
    'https://steemit.com/kr/@author/old',
    ' http://www.steemit.com/@author/old#x ',
  ])('replaces %j, which points to the previous post', current => {
    const frontMatter = { url: current };
    expect(saveUrl(frontMatter, url, previous)).toBe(url);
    expect(frontMatter).toEqual({ url });
  });

  it.each([
    ['another site', 'https://example.com/@author/old', previous],
    ['another post', 'https://steemit.com/@author/other', previous],
    ['a permlink that starts like the previous one', 'https://steemit.com/@author/old-2', previous],
    ['a permlink that the previous one starts with', 'https://steemit.com/@author/ol', previous],
    ['another account', 'https://steemit.com/@someone/old', previous],
    ['a list', [previous], previous],
    ['a number', 5, previous],
    ['a post when no previous one is known', previous, null],
    ['another form of the same address', 'https://steemit.com/kr/@author/my-post', url],
  ])('keeps %s', (_case, current, previousUrl) => {
    const frontMatter = { url: current };
    expect(saveUrl(frontMatter, url, previousUrl)).toBe(current);
    expect(frontMatter).toEqual({ url: current });
  });
});
