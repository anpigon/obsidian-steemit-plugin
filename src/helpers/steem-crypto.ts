/*!
Parts of this plugin are derived from dsteem: in this file, the transaction
serialization, the key formats and the signing of transactions, and in
steemit-client.ts, the building of transactions and the reading of errors.
dsteem has this license:


Copyright (c) 2017 Johan Nordberg. All Rights Reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

 1. Redistribution of source code must retain the above copyright notice, this
    list of conditions and the following disclaimer.

 2. Redistribution in binary form must reproduce the above copyright notice,
    this list of conditions and the following disclaimer in the documentation
    and/or other materials provided with the distribution.

 3. Neither the name of the copyright holder nor the names of its contributors
    may be used to endorse or promote products derived from this software without
    specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.
IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT,
INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE
OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED
OF THE POSSIBILITY OF SUCH DAMAGE.

You acknowledge that this software is not designed, licensed or intended for use
in the design, construction, operation or maintenance of any military facility.
*/
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes } from '@noble/hashes/utils.js';
import { base58 } from '@scure/base';

import { isValidName } from './accounts';
import { Beneficiary, FULL_WEIGHT, MAX_BENEFICIARIES } from './beneficiaries';

export interface CommentOperation {
  parent_author: string;
  parent_permlink: string;
  author: string;
  permlink: string;
  title: string;
  body: string;
  json_metadata: string;
}

export interface CommentOptionsOperation {
  author: string;
  permlink: string;
  max_accepted_payout: string;
  percent_steem_dollars: number;
  allow_votes: boolean;
  allow_curation_rewards: boolean;
  extensions: unknown[];
}

export type Operation =
  ['comment', CommentOperation] | ['comment_options', CommentOptionsOperation];

export interface Transaction {
  ref_block_num: number;
  ref_block_prefix: number;
  /** UTC without a time zone, such as `2026-01-01T00:00:00`. */
  expiration: string;
  operations: Operation[];
  extensions: unknown[];
}

export type SignedTransaction = Transaction & { signatures: string[] };

const WIF_NETWORK_BYTE = 0x80;
const CHAIN_ID = new Uint8Array(32);

const checksumMatches = (bytes: Uint8Array) => {
  const expected = sha256(sha256(bytes.slice(0, -4)));
  return bytes.slice(-4).every((byte, i) => byte === expected[i]);
};

export function parsePrivateKey(wif: string): Uint8Array {
  try {
    const bytes = base58.decode(wif);
    const key = bytes.slice(1, -4);
    if (
      bytes.length === 37 &&
      bytes[0] === WIF_NETWORK_BYTE &&
      checksumMatches(bytes) &&
      secp256k1.utils.isValidSecretKey(key)
    ) {
      return key;
    }
    throw new Error();
  } catch {
    // Nothing of the input or of a library's error goes into this one: both can carry the key.
    throw new Error('The posting key is invalid.');
  }
}

export function publicKeyFrom(privateKey: Uint8Array): string {
  const publicKey = secp256k1.getPublicKey(privateKey, true);
  return `STM${base58.encode(concatBytes(publicKey, ripemd160(publicKey).slice(0, 4)))}`;
}

/** Little-endian unsigned integer. */
function uint(value: number, size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = value % 256;
    value = Math.floor(value / 256);
  }
  return bytes;
}

function varint(value: number): Uint8Array {
  const bytes: number[] = [];
  while (value > 127) {
    bytes.push((value & 127) | 128);
    value >>>= 7;
  }
  bytes.push(value);
  return Uint8Array.from(bytes);
}

function string(value: string): Uint8Array {
  const bytes = new TextEncoder().encode(value);
  return concatBytes(varint(bytes.length), bytes);
}

/** Only SBD amounts, which is all that `comment_options` takes. */
function sbdAsset(value: string): Uint8Array {
  const match = /^(\d+)\.(\d{3}) SBD$/.exec(value);
  const amount = match ? Number(match[1] + match[2]) : NaN;
  if (!Number.isSafeInteger(amount)) throw new Error('Unsupported asset format.');
  const symbol = new Uint8Array(7);
  symbol.set(new TextEncoder().encode('SBD'));
  return concatBytes(uint(amount, 8), uint(3, 1), symbol);
}

function noExtensions(extensions: unknown[]): Uint8Array {
  if (extensions.length > 0) throw new Error('Extensions are not supported.');
  return varint(0);
}

/** Whether it is an object with these keys only. Any other key would be sent without being signed. */
const hasKeys = (value: unknown, keys: string[]) =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).sort().join() === keys.join();

/** The only extension of `comment_options`: nothing, or the beneficiaries. It never sorts them. */
function optionExtensions(extensions: unknown[]): Uint8Array {
  if (extensions.length === 0) return varint(0);
  const fail = () => {
    throw new Error('Unsupported extensions.');
  };
  const entry = extensions[0];
  if (extensions.length !== 1 || !Array.isArray(entry) || entry.length !== 2) fail();
  const [variant, data] = entry as [unknown, unknown];
  if (variant !== 0 || !hasKeys(data, ['beneficiaries'])) fail();
  const routes = (data as { beneficiaries: unknown }).beneficiaries;
  if (!Array.isArray(routes) || routes.length < 1 || routes.length > MAX_BENEFICIARIES) fail();

  let previous = '';
  let total = 0;
  const bytes = (routes as unknown[]).map(route => {
    if (!hasKeys(route, ['account', 'weight'])) fail();
    const { account, weight } = route as Beneficiary;
    if (typeof account !== 'string' || !isValidName(account) || account <= previous) fail();
    if (!Number.isInteger(weight) || weight < 1 || weight > FULL_WEIGHT) fail();
    previous = account;
    total += weight;
    return concatBytes(string(account), uint(weight, 2));
  });
  if (total > FULL_WEIGHT) fail();
  return concatBytes(varint(1), varint(0), varint(bytes.length), ...bytes);
}

function operation([name, data]: Operation): Uint8Array {
  if (name === 'comment') {
    return concatBytes(
      varint(1),
      string(data.parent_author),
      string(data.parent_permlink),
      string(data.author),
      string(data.permlink),
      string(data.title),
      string(data.body),
      string(data.json_metadata),
    );
  }
  if (name === 'comment_options') {
    return concatBytes(
      varint(19),
      string(data.author),
      string(data.permlink),
      sbdAsset(data.max_accepted_payout),
      uint(data.percent_steem_dollars, 2),
      uint(Number(data.allow_votes), 1),
      uint(Number(data.allow_curation_rewards), 1),
      optionExtensions(data.extensions),
    );
  }
  throw new Error('Unsupported operation.');
}

/** The hash that a signature of the transaction signs. */
export function transactionDigest(tx: Transaction): Uint8Array {
  return sha256(
    concatBytes(
      CHAIN_ID,
      uint(tx.ref_block_num, 2),
      uint(tx.ref_block_prefix, 4),
      uint(Date.parse(`${tx.expiration}Z`) / 1000, 4),
      varint(tx.operations.length),
      ...tx.operations.map(operation),
      noExtensions(tx.extensions),
    ),
  );
}

/** Steem only accepts signatures whose `r` and `s` are both exactly 32 bytes in DER. */
const isCanonical = (rs: Uint8Array) =>
  [0, 32].every(at => !(rs[at] & 0x80) && !(rs[at] === 0 && !(rs[at + 1] & 0x80)));

/** The signature of a SHA-256 digest in hex, with the header byte that Steem uses. */
export function signDigest(digest: Uint8Array, privateKey: Uint8Array): string {
  // Signing is deterministic, so each attempt mixes in its own number.
  for (let attempt = 1; ; attempt++) {
    const signature = secp256k1.sign(digest, privateKey, {
      prehash: false,
      lowS: true,
      format: 'recovered',
      extraEntropy: sha256(concatBytes(digest, Uint8Array.of(attempt))),
    });
    const rs = signature.slice(1);
    if (isCanonical(rs)) {
      return bytesToHex(concatBytes(Uint8Array.of(signature[0] + 31), rs));
    }
  }
}

export function signTransaction(tx: Transaction, privateKey: Uint8Array): SignedTransaction {
  return { ...tx, signatures: [signDigest(transactionDigest(tx), privateKey)] };
}
