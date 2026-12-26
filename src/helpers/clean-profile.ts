import { utf8ToBytes } from '@noble/hashes/utils.js';

import { check, hasText, join, slice, uint, uintBytes } from './bytes';

// Copies only the colours of an ICC profile (version 2 or 4). Its texts can hold the name of a
// person or a computer. Bytes that the format reserves become zero.

export const PROFILE_PROBLEM = 'its colour profile is not supported';
const MAX_SIZE = 8 * 1024 * 1024;

const COLOUR_TAGS = /^(?:wtpt|chad|cicp|[rgb]XYZ|[rgbk]TRC|A2B[012]|B2A[012])$/;
const SPACES = /^(?:scnr|mntr|prtr|spac)(?:RGB |GRAY|CMYK)(?:XYZ |Lab )$/;

const text = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...slice(bytes, start, length));

/** The length that the content of a tag asks for. What follows it is left out. */
function tagLength(data: Uint8Array) {
  const count = (at: number, size = 4) => uint(data, at, size);
  switch (text(data, 0, 4)) {
    case 'XYZ ':
      return 20;
    case 'sf32': // The matrix of `chad`
      return 44;
    case 'cicp':
      return 12;
    case 'curv':
      return 12 + 2 * count(8);
    case 'para':
      return 12 + 4 * ([1, 3, 4, 5, 7][count(8, 2)] ?? NaN);
    case 'mft1':
    case 'mft2': {
      const [inputs, outputs, points] = slice(data, 8, 3);
      const table = points ** inputs * outputs;
      return data[3] === 0x31
        ? 48 + 256 * inputs + table + 256 * outputs
        : 52 + 2 * (count(48, 2) * inputs + table + count(50, 2) * outputs);
    }
  }
  // Also the tables of version 4, `mAB ` and `mBA `, which can have gaps with other data.
  return NaN;
}

function cleanTag(data: Uint8Array) {
  const copy = slice(data, 0, tagLength(data)).slice().fill(0, 4, 8);
  const type = text(copy, 0, 4);
  if (type === 'para') copy.fill(0, 10, 12);
  if (type.startsWith('mft')) copy[11] = 0;
  return copy;
}

/** A text that says nothing, for the description and the copyright that a profile must have. */
function neutralText(name: string, version: number) {
  const start = (type: string) => [utf8ToBytes(type), new Uint8Array(4)];
  if (version === 4) {
    const numbers = [uintBytes(1, 4), uintBytes(12, 4), utf8ToBytes('enUS')];
    const place = [uintBytes(6, 4), uintBytes(28, 4)];
    return join([...start('mluc'), ...numbers, ...place, utf8ToBytes('\0I\0C\0C')]);
  }
  return name === 'cprt'
    ? join([...start('text'), utf8ToBytes('ICC\0')])
    : join([...start('desc'), uintBytes(4, 4), utf8ToBytes('ICC\0'), new Uint8Array(78)]);
}

function copyColours(file: Uint8Array) {
  const profile = slice(file, 0, uint(file, 0, 4));
  const version = uint(profile, 8, 1);
  check(hasText(profile, 36, 'acsp') && (version === 2 || version === 4));
  check(SPACES.test(text(profile, 12, 12)) && uint(profile, 64, 4) <= 3);

  const table = slice(profile, 132, uint(profile, 128, 4) * 12);
  /** By the place in the old profile, because tags can share their data. */
  const contents = new Map<number, Uint8Array>();
  const tags = new Map<string, number>();
  ['desc', 'cprt'].forEach((name, i) => {
    tags.set(name, -1 - i);
    contents.set(-1 - i, neutralText(name, version));
  });
  for (let at = 0; at < table.length; at += 12) {
    const name = text(table, at, 4);
    const start = uint(table, at + 4, 4);
    const data = slice(profile, start, uint(table, at + 8, 4));
    if (!COLOUR_TAGS.test(name)) continue;
    check(start >= 132 + table.length && !tags.has(name));
    tags.set(name, start);
    contents.set(start, cleanTag(data));
  }
  const needed = text(profile, 16, 4) === 'GRAY' ? 'kTRC' : 'rXYZ gXYZ bXYZ rTRC gTRC bTRC';
  check(tags.has('A2B0') || needed.split(' ').every(name => tags.has(name)));

  const parts: Uint8Array[] = [];
  const places = new Map<number, Uint8Array>();
  let position = 132 + tags.size * 12;
  for (const [start, data] of contents) {
    places.set(start, join([uintBytes(position, 4), uintBytes(data.length, 4)]));
    parts.push(data, new Uint8Array(-data.length & 3));
    position += data.length + (-data.length & 3);
  }
  const entries = Array.from(tags, ([name, start]) =>
    join([utf8ToBytes(name), places.get(start) as Uint8Array]),
  );

  // Without the date, the maker, the model, the creator and the hash of the old profile.
  const header = new Uint8Array(128);
  header.set(uintBytes(position, 4));
  // The version, what the profile is for, the signature, and the intent with the white point.
  for (const [from, to] of [
    [8, 10],
    [12, 24],
    [36, 40],
    [64, 80],
  ]) {
    header.set(profile.subarray(from, to), from);
  }
  return join([header, uintBytes(tags.size, 4), ...entries, ...parts]);
}

/** Fails with `PROFILE_PROBLEM` when the profile is not understood. */
export function cleanProfile(file: Uint8Array) {
  try {
    return copyColours(file);
  } catch (cause) {
    throw new Error(PROFILE_PROBLEM, { cause });
  }
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const writer = stream.writable.getWriter();
  // A failure to write also fails the reading.
  writer.write(new Uint8Array(bytes)).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = (stream.readable as ReadableStream<Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return join(parts);
    parts.push(value);
    length += value.length;
    if (length > MAX_SIZE) {
      await reader.cancel();
      throw new Error('The profile is too large.');
    }
  }
}

export const deflate = (bytes: Uint8Array) => pipe(bytes, new CompressionStream('deflate'));

export async function inflate(bytes: Uint8Array) {
  try {
    return await pipe(bytes, new DecompressionStream('deflate'));
  } catch (cause) {
    throw new Error(PROFILE_PROBLEM, { cause });
  }
}
