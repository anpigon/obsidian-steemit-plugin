import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, hexToBytes } from '@noble/hashes/utils.js';

import {
  Beneficiary,
  describeSplit,
  formatPercent,
  parsePercentage,
  readBeneficiaries,
  readRows,
} from '../helpers/beneficiaries';
import { signTransaction, Transaction, transactionDigest } from '../helpers/steem-crypto';

const route = (account: string, weight: number) => ({ account, weight });
const options = (extensions: unknown[], percent_steem_dollars = 10000): Transaction => ({
  ref_block_num: 1,
  ref_block_prefix: 2,
  expiration: '2026-01-01T00:00:00',
  operations: [
    [
      'comment_options',
      {
        author: 'writer-example',
        permlink: 'my-post',
        max_accepted_payout: '1000000.000 SBD',
        percent_steem_dollars,
        allow_votes: true,
        allow_curation_rewards: true,
        extensions,
      },
    ],
  ],
  extensions: [],
});
const withRoutes = (beneficiaries: unknown) => options([[0, { beneficiaries }]]);
/** The digest of a transaction whose serialized bytes are these. */
const digestOf = (hex: string) => sha256(concatBytes(new Uint8Array(32), hexToBytes(hex)));

// Reference block 1 and 2, the expiration, one operation. Then the operation up to its extensions.
const HEAD = '01000200000000b9556901';
const OPTIONS =
  '130e7772697465722d6578616d706c65076d792d706f737400ca9a3b000000000353424400000000102701' + '01';
const EIGHT = ['aaa', 'abc.def', 'bbb', 'c0-d', 'ddd', 'eee-fff', 'zz9', 'zzzzzzzzzzzzzzzz'].map(
  name => route(name, 1250),
);

describe('signing beneficiaries', () => {
  // The worked example of docs/specs/beneficiaries.md.
  const EXAMPLE =
    '130e7772697465722d6578616d706c65076d792d706f737400ca9a3b000000000353424400000000102701010100020b626f622d6578616d706c65e8030d6361726f6c2d6578616d706c65f609';

  it('gives the bytes of the worked example', () => {
    const tx = withRoutes([route('bob-example', 1000), route('carol-example', 2550)]);
    expect(transactionDigest(tx)).toEqual(digestOf(`${HEAD}${EXAMPLE}00`));
  });

  // As serialized by dsteem 0.11.3, and by steem-js 0.7.11 when given the routes in reverse.
  it.each<[string, Beneficiary[], string]>([
    ['one route', [route('bob', 1)], '01000103626f62010000'],
    ['all of it', [route('bob', 10000)], '01000103626f62102700'],
    [
      'eight routes',
      EIGHT,
      '01000803616161e204076162632e646566e20403626262e2040463302d64e20403646464e204076565652d666666e204037a7a39e204107a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7ae20400',
    ],
    [
      'a name that begins another one',
      [route('abc', 1), route('abc-d', 2), route('abcd', 3)],
      '010003036162630100056162632d6402000461626364030000',
    ],
    [
      'dots and weights of two bytes',
      [route('abc', 127), route('abc.def', 128), route('abcd', 256)],
      '010003036162637f00076162632e64656680000461626364000100',
    ],
  ])('gives the bytes for %s', (_case, routes, extensions) => {
    expect(transactionDigest(withRoutes(routes))).toEqual(
      digestOf(`${HEAD}${OPTIONS}${extensions}`),
    );
  });

  it('gives the same bytes as before without beneficiaries', () => {
    expect(transactionDigest(options([], 0))).toEqual(
      digestOf(
        `${HEAD}130e7772697465722d6578616d706c65076d792d706f737400ca9a3b000000000353424400000000000001010000`,
      ),
    );
  });

  const nine = ['aaa', 'bbb', 'ccc', 'ddd', 'eee', 'fff', 'ggg', 'hhh', 'iii'];
  const bob = route('bob', 100);
  it.each<[string, unknown[]]>([
    ['no routes', [[0, { beneficiaries: [] }]]],
    ['9 routes', [[0, { beneficiaries: nine.map(name => route(name, 1)) }]]],
    [
      'two extensions',
      [
        [0, { beneficiaries: [bob] }],
        [0, { beneficiaries: [bob] }],
      ],
    ],
    ['another variant', [[1, { beneficiaries: [bob] }]]],
    ['the variant as text', [['0', { beneficiaries: [bob] }]]],
    ['an entry that is no pair', [{ beneficiaries: [bob] }]],
    ['an entry with more', [[0, { beneficiaries: [bob] }, 1]]],
    ['no beneficiaries key', [[0, {}]]],
    ['another key', [[0, { beneficiaries: [bob], other: 1 }]]],
    ['routes that are no list', [[0, { beneficiaries: bob }]]],
  ])('refuses %s', (_case, extensions) => {
    expect(() => signTransaction(options(extensions), sha256(new Uint8Array(1)))).toThrow(
      'Unsupported extensions.',
    );
  });

  it.each<[string, unknown[]]>([
    ['a short name', [route('ab', 1)]],
    ['a long name', [route('abcdefghijklmnopq', 1)]],
    ['a short part', [route('abc.de', 1)]],
    ['an upper case name', [route('Bob', 1)]],
    ['a name with @', [route('@bob', 1)]],
    ['a name that is no text', [{ account: 1, weight: 1 }]],
    ['the weight 0', [route('bob', 0)]],
    ['a negative weight', [route('bob', -1)]],
    ['a fraction', [route('bob', 1.5)]],
    ['a weight above 10000', [route('bob', 10001)]],
    ['a weight as text', [{ account: 'bob', weight: '1' }]],
    ['a total above 10000', [route('bob', 5000), route('carol', 5001)]],
    ['names in another order', [route('carol', 1), route('bob', 1)]],
    ['a longer name first', [route('abcd', 1), route('abc', 1)]],
    ['a name twice', [route('bob', 1), route('bob', 1)]],
    ['a route with another key', [{ ...bob, other: 1 }]],
    ['a route without a weight', [{ account: 'bob' }]],
    ['no route', [null]],
  ])('refuses %s', (_case, routes) => {
    expect(() => signTransaction(withRoutes(routes), sha256(new Uint8Array(1)))).toThrow(
      'Unsupported extensions.',
    );
  });
});

describe('percentages', () => {
  it.each<[string, number]>([
    ['12.5', 1250],
    ['0.01', 1],
    ['0.1', 10],
    ['100', 10000],
    ['100.00', 10000],
    ['33.33', 3333],
    [' 7 ', 700],
    ['0.29', 29],
    ['57.3', 5730],
  ])('reads "%s"', (text, weight) => {
    expect(parsePercentage(text)).toBe(weight);
  });

  it.each([
    '0',
    '0.00',
    '0.001',
    '1e2',
    '12,5',
    '',
    ' ',
    '-1',
    '+1',
    '100.01',
    '101',
    '.5',
    '5.',
    '5%',
    '0x10',
  ])('refuses "%s"', text => expect(parsePercentage(text)).toBeNull());

  it.each<[number, string]>([
    [1, '0.01%'],
    [10, '0.1%'],
    [1250, '12.5%'],
    [2905, '29.05%'],
    [10000, '100%'],
    [0, '0%'],
  ])('writes %i as %s', (weight, text) => {
    expect(formatPercent(weight)).toBe(text);
  });
});

describe('the rows of the publish window', () => {
  const row = (account: string, percent = '1') => ({ account, percent });
  const read = (...rows: ReturnType<typeof row>[]) => readRows(rows, 'me-author');
  const error = (...rows: ReturnType<typeof row>[]) => (read(...rows) as { error: string }).error;

  it('drops spaces and a leading @, and sorts byte by byte', () => {
    expect(read(row(' @abcd '), row('abc-d'), row('@ abc'))).toEqual({
      beneficiaries: [route('abc', 100), route('abc-d', 100), route('abcd', 100)],
    });
  });

  it.each<[string, ReturnType<typeof row>[], string]>([
    ['a missing account', [row(' ')], 'enter an account name'],
    ['a malformed account', [row('a b')], '"a b" is not an account name'],
    ['another case', [row('Bob')], '"Bob" is not an account name'],
    ['the author', [row('@me-author')], 'is the author'],
    ['the same account twice', [row('bob'), row('@bob')], 'listed twice'],
    ['a zero', [row('bob', '0')], 'enter a percentage'],
    ['a total just above 100%', [row('bob', '50'), row('carol', '50.01')], 'add up to 100.01%'],
    ['9 rows', Array.from({ length: 9 }, (_, i) => row(`abc${i}`)), 'at most 8'],
  ])('refuses %s', (_case, rows, message) => {
    expect(error(...rows)).toContain(message);
  });

  it('allows a total of exactly 100%, without rounding errors', () => {
    const rows = [row('aaa', '33.33'), row('bbb', '33.33'), row('ccc', '33.34')];
    const result = read(...rows) as { beneficiaries: Beneficiary[] };
    expect(describeSplit('me-author', result.beneficiaries)).toBe(
      '@me-author 0% · @aaa 33.33% · @bbb 33.33% · @ccc 33.34%',
    );
  });

  it('shows a split that adds up to 100%', () => {
    expect(describeSplit('you', [route('bob', 1000), route('carol', 2550)])).toBe(
      '@you 64.5% · @bob 10% · @carol 25.5%',
    );
  });

  it('reads the beneficiaries of a post only when they are complete', () => {
    expect(readBeneficiaries([route('bob', 1)])).toEqual([route('bob', 1)]);
    expect(readBeneficiaries([])).toEqual([]);
    for (const value of [undefined, null, {}, [null], [{ account: 'bob' }], [route('bob', 0.5)]]) {
      expect(readBeneficiaries(value)).toBeNull();
    }
  });
});
