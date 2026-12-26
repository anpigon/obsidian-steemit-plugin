import { utf8ToBytes } from '@noble/hashes/utils.js';

import { check, hasText, join, slice, uint, uintBytes } from './bytes';
import { cleanProfile, deflate, inflate, PROFILE_PROBLEM } from './clean-profile';

// Copies only what is needed to show an image, so that a location or other hidden data cannot be
// left in a place that nobody thought of. The compressed picture is copied as it is.
// Whatever is not understood stops the copy: the original is never used instead.

export type ImageType = 'png' | 'jpg' | 'gif' | 'webp';

export interface CleanImage {
  type: ImageType;
  bytes: Uint8Array;
}

const ORIENTATION = 0x0112;

/** The orientation in EXIF data, or 1 (upright) when there is none that can be read. */
function readOrientation(tiff: Uint8Array): number {
  try {
    const little = hasText(tiff, 0, 'II');
    check((little || hasText(tiff, 0, 'MM')) && uint(tiff, 2, 2, little) === 42);
    const directory = uint(tiff, 4, 4, little);
    const count = uint(tiff, directory, 2, little);
    for (let i = 0; i < count; i++) {
      const entry = slice(tiff, directory + 2 + i * 12, 12);
      if (uint(entry, 0, 2, little) !== ORIENTATION) continue;
      const value = uint(entry, 8, 2, little);
      const isShort = uint(entry, 2, 2, little) === 3 && uint(entry, 4, 4, little) === 1;
      return isShort && value >= 1 && value <= 8 ? value : 1;
    }
  } catch {
    // A program that shows the image cannot read it either.
  }
  return 1;
}

/** EXIF data that holds only the orientation. */
const orientationExif = (orientation: number) =>
  join([
    utf8ToBytes('MM'),
    uintBytes(42, 2),
    uintBytes(8, 4),
    uintBytes(1, 2),
    uintBytes(ORIENTATION, 2),
    uintBytes(3, 2),
    uintBytes(1, 4),
    uintBytes(orientation, 2),
    uintBytes(0, 2),
    uintBytes(0, 4),
  ]);

const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/** The chunks to keep, with the lengths that they can have. */
const PNG_CHUNKS: Record<string, (length: number) => boolean> = {
  IHDR: length => length === 13,
  PLTE: length => length > 0 && length <= 768 && length % 3 === 0,
  IDAT: () => true,
  IEND: length => length === 0,
  tRNS: length => length <= 256,
  bKGD: length => length <= 6,
  sBIT: length => length <= 4,
  pHYs: length => length === 9,
  // Colours
  gAMA: length => length === 4,
  cHRM: length => length === 32,
  sRGB: length => length === 1,
  cICP: length => length === 4,
  mDCV: length => length === 24,
  cLLI: length => length === 8,
  // Animation
  acTL: length => length === 8,
  fcTL: length => length === 26,
  fdAT: length => length >= 4,
};

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(name: string, data: Uint8Array) {
  const content = join([utf8ToBytes(name), data]);
  return join([uintBytes(data.length, 4), content, uintBytes(crc32(content), 4)]);
}

async function cleanPng(file: Uint8Array) {
  const kept: Uint8Array[] = [PNG_SIGNATURE];
  const seen = new Set<string>();
  let position = PNG_SIGNATURE.length;

  while (!seen.has('IEND')) {
    const length = uint(file, position, 4);
    const chunk = slice(file, position, length + 12);
    position += chunk.length;
    const data = chunk.subarray(8, length + 8);
    const name = String.fromCharCode(...chunk.subarray(4, 8));
    check(/^[A-Za-z]{4}$/.test(name));
    check(crc32(chunk.subarray(4, length + 8)) === uint(chunk, length + 8, 4));
    check(seen.size > 0 || name === 'IHDR');

    if (Object.hasOwn(PNG_CHUNKS, name)) {
      check(PNG_CHUNKS[name](length) && !(name === 'IHDR' && seen.has(name)));
      kept.push(chunk);
    } else if (name === 'iCCP') {
      // A free name, a zero, the number of the only compression method, and the profile.
      const nameLength = data.indexOf(0);
      check(nameLength > 0 && nameLength < 80 && data[nameLength + 1] === 0 && !seen.has(name));
      const profile = cleanProfile(await inflate(data.slice(nameLength + 2)));
      kept.push(pngChunk(name, join([utf8ToBytes('ICC\0\0'), await deflate(profile)])));
    } else if (name === 'eXIf') {
      const orientation = seen.has(name) ? 1 : readOrientation(data);
      if (orientation > 1) kept.push(pngChunk(name, orientationExif(orientation)));
    } else {
      // An upper case letter means that the image cannot be shown without this chunk.
      check(name[0] !== name[0].toUpperCase());
    }
    seen.add(name);
  }
  check(seen.has('IDAT'));
  return join(kept);
}

const jpegSegment = (marker: number, ...data: Uint8Array[]) => {
  const content = join(data);
  return join([Uint8Array.of(0xff, marker), uintBytes(content.length + 2, 2), content]);
};

/** Whether the tables fill the segment, so that nothing else is in it. */
function hasOnlyTables(data: Uint8Array, lengthAt: (position: number) => number) {
  let position = 0;
  while (position < data.length) position += lengthAt(position);
  return position === data.length && position > 0;
}

/** Whether a segment that is needed to decode a JPEG has the length that its content asks for. */
function isJpegSegment(marker: number, data: Uint8Array) {
  switch (marker) {
    case 0xc4: // Huffman tables
      return hasOnlyTables(data, at =>
        slice(data, at + 1, 16).reduce((length, count) => length + count, 17),
      );
    case 0xcc: // Arithmetic coding
      return data.length > 0 && data.length % 2 === 0;
    case 0xda: // Start of scan
      return data.length === 4 + 2 * uint(data, 0, 1);
    case 0xdb: // Quantization tables
      return hasOnlyTables(data, at => (uint(data, at, 1) >> 4 ? 129 : 65));
    case 0xdc: // Number of lines
    case 0xdd: // Restart interval
      return data.length === 2;
  }
  // Start of frame
  return data.length === 6 + 3 * uint(data, 5, 1);
}

const isFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/** Where the compressed data of a scan ends, which is at the next marker. */
function findScanEnd(file: Uint8Array, position: number) {
  for (;;) {
    const start = file.indexOf(0xff, position);
    check(start >= 0);
    position = start + 1;
    // A marker can have more than one 0xff before it.
    while (file[position] === 0xff) position++;
    const marker = uint(file, position, 1);
    // An escaped byte or a restart marker belongs to the scan.
    if (marker !== 0 && !(marker >= 0xd0 && marker <= 0xd7)) return start;
    position++;
  }
}

const ICC_NAME = utf8ToBytes('ICC_PROFILE\0');
const ICC_PART = 0xffff - 2 - ICC_NAME.length - 2;

/** The segments of a colour profile. Each one has its number and how many there are. */
function cleanJpegProfile(segments: Uint8Array[]) {
  if (!segments.length) return [];
  const parts: Uint8Array[] = [];
  for (const data of segments) {
    const number = uint(data, ICC_NAME.length, 1);
    check(uint(data, ICC_NAME.length + 1, 1) === segments.length);
    check(number >= 1 && number <= segments.length && !parts[number - 1]);
    parts[number - 1] = data.subarray(ICC_NAME.length + 2);
  }
  const profile = cleanProfile(join(parts));
  const total = Math.ceil(profile.length / ICC_PART);
  return Array.from({ length: total }, (_, i) =>
    jpegSegment(
      0xe2,
      ICC_NAME,
      Uint8Array.of(i + 1, total),
      profile.subarray(i * ICC_PART, (i + 1) * ICC_PART),
    ),
  );
}

function cleanJpeg(file: Uint8Array) {
  const kept: Uint8Array[] = [];
  let jfif: Uint8Array | undefined;
  let exif: Uint8Array | undefined;
  const profile: Uint8Array[] = [];
  let hasFrame = false;
  let hasScan = false;
  let position = 2;

  for (;;) {
    check(uint(file, position, 1) === 0xff);
    const marker = uint(file, position + 1, 1);
    if (marker === 0xff) {
      position++;
      continue;
    }
    if (marker === 0xd9) break;
    const length = uint(file, position + 2, 2);
    check(length >= 2);
    const segment = slice(file, position, length + 2);
    const data = segment.subarray(4);
    position += segment.length;

    if (marker === 0xe0 && hasText(data, 0, 'JFIF\0') && data.length >= 14) {
      // Without its thumbnail.
      jfif ??= jpegSegment(marker, data.subarray(0, 12), Uint8Array.of(0, 0));
    } else if (marker === 0xe1 && hasText(data, 0, 'Exif\0') && !hasScan) {
      exif ??= data.subarray(6);
    } else if (marker === 0xe2 && hasText(data, 0, 'ICC_PROFILE\0') && !hasScan) {
      profile.push(data);
    } else if (marker === 0xee && hasText(data, 0, 'Adobe') && data.length >= 12) {
      kept.push(jpegSegment(marker, data.subarray(0, 12)));
    } else if (marker >= 0xe0) {
      // Other data of an app, or a comment.
      check(marker <= 0xef || marker === 0xfe);
    } else {
      check(isFrame(marker) || [0xc4, 0xcc, 0xda, 0xdb, 0xdc, 0xdd].includes(marker));
      check(isJpegSegment(marker, data));
      kept.push(segment);
      if (isFrame(marker)) {
        check(!hasFrame);
        hasFrame = true;
      }
      if (marker === 0xda) {
        check(hasFrame);
        hasScan = true;
        const end = findScanEnd(file, position);
        kept.push(file.subarray(position, end));
        position = end;
      }
    }
  }
  check(hasScan);

  const orientation = exif ? readOrientation(exif) : 1;
  return join([
    Uint8Array.of(0xff, 0xd8),
    ...(jfif ? [jfif] : []),
    ...(orientation > 1
      ? [jpegSegment(0xe1, utf8ToBytes('Exif\0\0'), orientationExif(orientation))]
      : []),
    ...cleanJpegProfile(profile),
    join(kept),
    Uint8Array.of(0xff, 0xd9),
  ]);
}

const colorTableLength = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

function cleanGif(file: Uint8Array) {
  let position = 13 + colorTableLength(uint(file, 10, 1));
  const kept = [slice(file, 0, position)];
  let control: Uint8Array | undefined;
  let hasImage = false;

  /** Goes past a row of data blocks, which ends with an empty one. */
  const skipBlocks = () => {
    for (;;) {
      const length = uint(file, position, 1);
      slice(file, position, length + 1);
      position += length + 1;
      if (!length) return;
    }
  };

  for (;;) {
    const start = position;
    const kind = uint(file, start, 1);
    if (kind === 0x3b) break;
    if (kind === 0x2c) {
      position += 11 + colorTableLength(uint(file, start + 9, 1));
      skipBlocks();
      if (control) kept.push(control);
      kept.push(file.subarray(start, position));
      control = undefined;
      hasImage = true;
      continue;
    }
    check(kind === 0x21);
    const label = uint(file, start + 1, 1);
    position += 2;
    skipBlocks();
    const block = file.subarray(start, position);
    if (label === 0xf9) {
      check(block.length === 8 && block[2] === 4);
      // It belongs to the next image, and is copied with it.
      control = block;
    } else if (label === 0x01) {
      // Text that is drawn as a picture. No browser shows it. It uses up the block before it.
      control = undefined;
    } else if (
      label === 0xff &&
      (hasText(block, 2, '\x0bNETSCAPE2.0') || hasText(block, 2, '\x0bANIMEXTS1.0')) &&
      block[14] === 3 &&
      block[15] === 1
    ) {
      // How often the animation is repeated.
      kept.push(block.subarray(0, 18), Uint8Array.of(0));
    }
  }
  check(hasImage);
  return join([join(kept), Uint8Array.of(0x3b)]);
}

interface WebpChunk {
  name: string;
  data: Uint8Array;
}

function webpChunks(bytes: Uint8Array): WebpChunk[] {
  const chunks: WebpChunk[] = [];
  let position = 0;
  while (position < bytes.length) {
    const name = String.fromCharCode(...slice(bytes, position, 4));
    const length = uint(bytes, position + 4, 4, true);
    chunks.push({ name, data: slice(bytes, position + 8, length) });
    position += 8 + length + (length % 2);
  }
  return chunks;
}

const webpChunk = ({ name, data }: WebpChunk) =>
  join([utf8ToBytes(name), uintBytes(data.length, 4, true), data, new Uint8Array(data.length % 2)]);

/** The picture and its transparency, without anything else that is between them. */
function webpPicture(chunks: WebpChunk[]) {
  const pictures = chunks.filter(({ name }) => name === 'VP8 ' || name === 'VP8L');
  check(pictures.length === 1);
  const [{ name, data }] = pictures;
  // The header has a signature and the size of the picture.
  check(
    name === 'VP8L'
      ? data.length >= 5 && data[0] === 0x2f
      : data.length >= 10 && hasText(data, 3, '\x9d\x01\x2a'),
  );
  const alpha = name === 'VP8 ' ? chunks.filter(chunk => chunk.name === 'ALPH').slice(0, 1) : [];
  return [...alpha, ...pictures];
}

const WEBP_ICC = 0x20;
const WEBP_ALPHA = 0x10;
const WEBP_EXIF = 0x08;
const WEBP_ANIMATION = 0x02;

function cleanWebp(file: Uint8Array) {
  const size = uint(file, 4, 4, true);
  check(size >= 4);
  const chunks = webpChunks(slice(file, 12, size - 4));
  const find = (name: string) => chunks.find(chunk => chunk.name === name)?.data;
  const kept: WebpChunk[] = [];

  if (chunks[0]?.name !== 'VP8X') {
    kept.push(...webpPicture(chunks.slice(0, 1)));
  } else {
    const header = chunks[0].data;
    check(header.length === 10);
    const isAnimated = !!(header[0] & WEBP_ANIMATION);
    let flags = header[0] & (WEBP_ALPHA | WEBP_ANIMATION);

    // Without the flag, a profile is not used.
    const profile = header[0] & WEBP_ICC ? find('ICCP') : undefined;
    if (profile) {
      flags |= WEBP_ICC;
      kept.push({ name: 'ICCP', data: cleanProfile(profile) });
    }
    if (isAnimated) {
      const animation = find('ANIM');
      const frames = chunks.filter(({ name }) => name === 'ANMF');
      check(animation?.length === 6 && frames.length > 0);
      kept.push({ name: 'ANIM', data: animation });
      for (const { data } of frames) {
        const picture = webpPicture(webpChunks(slice(data, 16, data.length - 16)));
        kept.push({ name: 'ANMF', data: join([data.subarray(0, 16), ...picture.map(webpChunk)]) });
      }
    } else {
      kept.push(...webpPicture(chunks));
    }
    const exif = find('EXIF');
    const orientation = exif
      ? readOrientation(hasText(exif, 0, 'Exif\0\0') ? exif.subarray(6) : exif)
      : 1;
    if (orientation > 1) {
      flags |= WEBP_EXIF;
      kept.push({ name: 'EXIF', data: orientationExif(orientation) });
    }
    // Three reserved bytes, then the size of the canvas.
    const canvas = [Uint8Array.of(flags, 0, 0, 0), header.subarray(4)];
    kept.unshift({ name: 'VP8X', data: join(canvas) });
  }

  const content = join(kept.map(webpChunk));
  return join([
    utf8ToBytes('RIFF'),
    uintBytes(content.length + 4, 4, true),
    utf8ToBytes('WEBP'),
    content,
  ]);
}

function typeOf(file: Uint8Array): ImageType | null {
  if (PNG_SIGNATURE.every((byte, i) => file[i] === byte)) return 'png';
  if (file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) return 'jpg';
  if (hasText(file, 0, 'GIF87a') || hasText(file, 0, 'GIF89a')) return 'gif';
  return hasText(file, 0, 'RIFF') && hasText(file, 8, 'WEBP') ? 'webp' : null;
}

const CLEANERS = { png: cleanPng, jpg: cleanJpeg, gif: cleanGif, webp: cleanWebp };

/**
 * A copy of an image without location and other metadata. Fails with a reason for the user when
 * the file is not understood completely.
 */
export async function cleanImage(file: Uint8Array): Promise<CleanImage> {
  const type = typeOf(file);
  if (!type) throw new Error('this type is not supported');
  try {
    return { type, bytes: await CLEANERS[type](file) };
  } catch (cause) {
    const isProfile = (cause as Error).message === PROFILE_PROBLEM;
    const problem = isProfile ? PROFILE_PROBLEM : 'damaged or incomplete';
    throw new Error(`${problem}, so hidden data cannot be removed`, { cause });
  }
}
