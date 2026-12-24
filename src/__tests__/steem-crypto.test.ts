import { sha256 } from '@noble/hashes/sha2.js';
import { base58 } from '@scure/base';

import {
  parsePrivateKey,
  publicKeyFrom,
  signTransaction,
  Transaction,
} from '../helpers/steem-crypto';
import { toWif } from './helpers/wif';

const key = sha256(new TextEncoder().encode('obsidian-steemit test key'));
// The order of secp256k1.
const N = Uint8Array.from(
  'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141'.match(/../g) ?? [],
  byte => parseInt(byte, 16),
);

describe('parsePrivateKey', () => {
  const wif = toWif(key);
  const wrongChecksum = base58.decode(wif);
  wrongChecksum[36] ^= 1;

  it('reads a WIF', () => {
    expect(parsePrivateKey(wif)).toEqual(key);
    expect(publicKeyFrom(parsePrivateKey(wif))).toMatch(/^STM/);
  });

  it.each([
    ['a character outside base58', `${wif.slice(0, -1)}0`],
    ['a wrong checksum', base58.encode(wrongChecksum)],
    ['a wrong network byte', toWif(key, 0x81)],
    ['too few bytes', toWif(key.slice(1))],
    ['too many bytes', toWif(Uint8Array.from([...key, 1]))],
    ['the scalar zero', toWif(new Uint8Array(32))],
    ['the scalar n', toWif(N)],
    ['nothing', ''],
  ])('rejects %s without repeating it', (_kind, input) => {
    let error: Error | undefined;
    try {
      parsePrivateKey(input);
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message).toBe('The posting key is invalid.');
    expect(error && 'cause' in error).toBe(false);
  });
});

describe('signTransaction', () => {
  const options = {
    author: 'tester',
    permlink: 'p',
    max_accepted_payout: '1000000.000 SBD',
    percent_steem_dollars: 0,
    allow_votes: true,
    allow_curation_rewards: true,
    extensions: [] as unknown[],
  };
  const transaction = (part: Partial<Transaction>): Transaction => ({
    ref_block_num: 1,
    ref_block_prefix: 2,
    expiration: '2026-01-01T00:00:00',
    operations: [['comment_options', options]],
    extensions: [],
    ...part,
  });

  it.each<[string, Partial<Transaction>]>([
    ['another operation', { operations: [['vote', {}] as never] }],
    ['transaction extensions', { extensions: [1] }],
    ['option extensions', { operations: [['comment_options', { ...options, extensions: [1] }]] }],
    ...['1 SBD', '1.00 SBD', '1.000 STEEM', '-1.000 SBD', ''].map<[string, Partial<Transaction>]>(
      amount => [
        `the amount "${amount}"`,
        { operations: [['comment_options', { ...options, max_accepted_payout: amount }]] },
      ],
    ),
  ])('refuses %s', (_kind, part) => {
    expect(() => signTransaction(transaction(part), key)).toThrow();
  });

  it('signs', () => {
    expect(signTransaction(transaction({}), key).signatures[0]).toMatch(/^[0-9a-f]{130}$/);
  });
});
