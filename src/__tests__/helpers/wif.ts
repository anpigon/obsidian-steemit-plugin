import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { base58 } from '@scure/base';
import { randomBytes } from 'crypto';

/** WIF text of any bytes, so that tests can also build invalid keys. No key is ever committed. */
export function toWif(key: Uint8Array, network = 0x80): string {
  const body = concatBytes(Uint8Array.of(network), Uint8Array.from(key));
  return base58.encode(concatBytes(body, sha256(sha256(body)).slice(0, 4)));
}

/** A key that belongs to no account. */
export const randomWif = () => toWif(randomBytes(32));
