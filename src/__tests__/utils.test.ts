import { applyPostFrontMatter, removeObsidianComments, stripFrontmatter } from '../helpers/utils';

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
