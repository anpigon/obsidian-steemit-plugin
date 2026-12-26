import { accountOf, noteAccount } from '../helpers/note-account';

vi.mock('obsidian', () => ({ request: vi.fn() }));

const settings = {
  username: 'tester',
  password: '',
  accounts: [{ name: 'tester' }, { name: 'second' }],
};
const record = (author: string, permlink = 'p') => `${author}/${permlink}#0123456789abcdef`;
const url = (author: string, permlink = 'p') => `https://steemit.com/@${author}/${permlink}`;

describe('the account of a note', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['the record', { 'steemit-record': record('second') }, 'second'],
    ['a record of an account that is not listed', { 'steemit-record': record('former') }, 'former'],
    [
      'the record after the permlink was edited',
      { 'steemit-record': record('second'), permlink: 'new' },
      'second',
    ],
    [
      'the record, not a url of another account',
      { 'steemit-record': record('second'), url: url('tester'), permlink: 'p' },
      'second',
    ],
    ['the url', { url: url('second'), permlink: 'p' }, 'second'],
    ['a url with a category', { url: 'https://steemit.com/kr/@second/p', permlink: 'p' }, 'second'],
    ['a permlink that is a number', { url: url('second', '2026'), permlink: 2026 }, 'second'],
    [
      'the url when the record is broken',
      { 'steemit-record': 'former/p', url: url('second'), permlink: 'p' },
      'second',
    ],
  ])('comes from %s', (_case, frontMatter, expected) => {
    expect(noteAccount(frontMatter, settings)).toBe(expected);
    expect(accountOf(frontMatter, settings)).toBe(expected);
  });

  it.each<[string, Record<string, unknown> | null | undefined]>([
    ['without properties', undefined],
    ['with empty properties', { 'steemit-record': null, url: null, permlink: null }],
    ['with the url of a stranger', { url: url('stranger'), permlink: 'p' }],
    ['with the url of another post', { url: url('second', 'q'), permlink: 'p' }],
    ['with a url but no permlink', { url: url('second') }],
    ['with a url of another site', { url: 'https://example.com/@second/p', permlink: 'p' }],
    ['with a url that is a list', { url: [url('second')], permlink: 'p' }],
    ['with a record without a hash', { 'steemit-record': 'second/p' }],
    ['with a record that is a list', { 'steemit-record': [record('second')] }],
    ['with a record that is an object', { 'steemit-record': { second: 'p' } }],
    ['with a record of an impossible name', { 'steemit-record': record('a..b') }],
    ['with a record of a name in capitals', { 'steemit-record': record('Second') }],
    ['with markup in the record', { 'steemit-record': record('<b>second') }],
  ])('is unknown %s', (_case, frontMatter) => {
    expect(noteAccount(frontMatter, settings)).toBeNull();
    expect(accountOf(frontMatter, settings)).toBe('tester');
  });

  it('is unknown without settings', () => {
    expect(noteAccount({ url: url('second'), permlink: 'p' }, undefined)).toBeNull();
    expect(accountOf({}, undefined)).toBe('');
  });
});
