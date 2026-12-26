import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

/** Images made in code. They have the structure of real ones, but show no picture. */

export type Part = Uint8Array | string | number[];

/** Text is written byte by byte, so that `\xff` is one byte. */
export const bytes = (...parts: Part[]) =>
  concatBytes(
    ...parts.map(part =>
      typeof part === 'string'
        ? Uint8Array.from(part, char => char.charCodeAt(0))
        : Uint8Array.from(part),
    ),
  );

export const big = (value: number, size: number) =>
  Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** (size - 1 - i)) & 0xff);
export const little = (value: number, size: number) => big(value, size).reverse();

/** A made-up place, in the middle of the sea. */
export const LEAK = 'LEAK 12.3456N 65.4321W';
/** The same place as in EXIF: degrees, minutes and seconds as fractions. */
export const GPS = Buffer.from(bytes(...[12, 1, 20, 1, 4416, 100].map(value => big(value, 4))));

/** EXIF data with an orientation, a place, a text and a preview, in either byte order. */
export function exif(orientation: number, order: 'MM' | 'II' = 'MM') {
  const n = order === 'MM' ? big : little;
  const entry = (tag: number, type: number, count: number, value: number[]) =>
    bytes(n(tag, 2), n(type, 2), n(count, 4), value);
  return bytes(
    order,
    n(42, 2),
    n(8, 4),
    n(3, 2),
    entry(0x010e, 2, LEAK.length, n(200, 4)),
    entry(0x0112, 3, 1, [...n(orientation, 2), 0, 0]),
    entry(0x8825, 4, 1, n(50, 4)),
    n(0, 4),
    n(1, 2),
    entry(2, 5, 3, n(68, 4)),
    n(0, 4),
    GPS,
    LEAK,
    '\xff\xd8\xff',
    LEAK,
  );
}

/** All that is left of EXIF data. */
export const onlyOrientation = (orientation: number) =>
  bytes('MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0', [orientation], '\0\0\0\0\0\0');

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export const PNG = '\x89PNG\r\n\x1a\n';
export function pngChunk(name: string, ...data: Part[]) {
  const content = bytes(name, ...data);
  return bytes(big(content.length - 4, 4), content, big(crc32(content), 4));
}
export const IHDR = pngChunk('IHDR', big(1, 4), big(1, 4), [8, 6, 0, 0, 0]);
export const png = (...chunks: Part[]) => bytes(PNG, IHDR, ...chunks, pngChunk('IEND'));

/** A PNG file that is told apart by the text in place of its compressed data. */
export const pngOf = (text: string) => png(pngChunk('IDAT', utf8ToBytes(text)));

export const segment = (marker: number, ...data: Part[]) => {
  const content = bytes(...data);
  return bytes([0xff, marker], big(content.length + 2, 2), content);
};

export const block = (...data: Part[]) => {
  const content = bytes(...data);
  return bytes([content.length], content);
};

export const chunk = (name: string, ...data: Part[]) => {
  const content = bytes(...data);
  return bytes(name, little(content.length, 4), content, content.length % 2 ? [0] : []);
};
export const webp = (...chunks: Part[]) => {
  const content = bytes('WEBP', ...chunks);
  return bytes('RIFF', little(content.length, 4), content);
};

const JFIF = 'JFIF\0\x01\x02\x01\0\x48\0\x48';
const XMP = 'http://ns.adobe.com/xap/1.0/\0';
const jpegIcc = [
  segment(0xe2, 'ICC_PROFILE\0\x01\x02', 'profile, '),
  segment(0xe2, 'ICC_PROFILE\0\x02\x02', 'second part'),
];
const adobe = 'Adobe\0\x64\0\0\0\0\x01';
const tables = [
  segment(0xdb, [0], Array(64).fill(1), [0x11], Array(128).fill(2)),
  segment(0xc2, [8, 0, 16, 0, 16, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
  segment(0xc4, [0, 2, 1], Array(14).fill(0), [5, 6, 7]),
  segment(0xdd, [0, 2]),
];
const scans = [
  bytes(segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0, 0]), 'one\xff\0\xff\xd0two\xff\xd1three'),
  bytes(segment(0xc4, [0x10, 1], Array(15).fill(0), [9])),
  bytes(segment(0xda, [1, 1, 0, 1, 63, 0]), 'four\xff\xd0\xff\0\xff\xd7five'),
];

const pngColours = [
  pngChunk('gAMA', big(45455, 4)),
  pngChunk('cHRM', Array(32).fill(3)),
  pngChunk('sRGB', [0]),
];
const pngFrames = [
  pngChunk('acTL', big(2, 4), big(7, 4)),
  pngChunk('fcTL', Array(26).fill(4)),
  pngChunk('IDAT', 'first'),
  pngChunk('IDAT', ' picture'),
  pngChunk('fcTL', Array(26).fill(5)),
  pngChunk('fdAT', big(1, 4), 'second picture'),
];

const gifStart = bytes('GIF89a', [2, 0, 2, 0, 0x80, 0, 0], Array(6).fill(8));
const loop = bytes('\x21\xff\x0bNETSCAPE2.0\x03\x01\x05\0\0');
const control = (delay: number) => bytes([0x21, 0xf9, 4, 9, delay, 0, 1, 0]);
const gifImage = (text: string, table = false) =>
  bytes(
    [0x2c, 0, 0, 0, 0, 2, 0, 2, 0, table ? 0x80 : 0],
    table ? Array(6).fill(9) : [],
    [2],
    block(text),
    block('more'),
    [0],
  );

export const VP8 = bytes([0x10, 0, 0], '\x9d\x01\x2a', [1, 0, 1, 0], 'lossy');
export const VP8L = bytes('\x2f', 'lossless');
const canvas = [15, 0, 0, 15, 0, 0];
const frame = Array.from({ length: 16 }, (_, i) => i);

/** Each type with the place in every part that can hold it, and what has to be left of it. */
export const located: Record<
  'png' | 'jpg' | 'gif' | 'webp',
  { file: Uint8Array; clean: Uint8Array }
> = {
  jpg: {
    file: bytes(
      '\xff\xd8',
      segment(0xe0, JFIF, [4, 2], LEAK, '  '),
      segment(0xe0, 'JFXX\0\x10\xff\xd8\xff', LEAK),
      segment(0xe1, 'Exif\0\0', exif(6)),
      segment(0xe1, XMP, `<x exif:GPSLatitude="${LEAK}"/>`),
      segment(0xe1, 'http://ns.adobe.com/xmp/extension/\0', Array(40).fill(65), LEAK),
      segment(0xe2, 'MPF\0MM\0*', LEAK),
      ...jpegIcc,
      segment(0xe2, 'urn:iso:std:iso:ts:21496:-1\0', LEAK),
      segment(0xed, 'Photoshop 3.0\x008BIM\x04\x04\0\0\0\0\0\x20\x1c\x02\x5a', LEAK),
      segment(0xee, adobe, LEAK),
      segment(0xef, LEAK),
      segment(0xfe, LEAK),
      ...tables,
      scans[0],
      segment(0xfe, LEAK),
      segment(0xe1, 'Exif\0\0', exif(3)),
      '\xff\xff',
      ...scans.slice(1),
      '\xff\xd9',
      // The second picture of an MPF file, and the video of a motion photo.
      '\xff\xd8',
      segment(0xe1, 'Exif\0\0', exif(1)),
      '\xff\xd9',
      '\0\0\0\x18ftypmp42',
      LEAK,
    ),
    clean: bytes(
      '\xff\xd8',
      segment(0xe0, JFIF, [0, 0]),
      segment(0xe1, 'Exif\0\0', onlyOrientation(6)),
      ...jpegIcc,
      segment(0xee, adobe),
      ...tables,
      ...scans,
      '\xff\xd9',
    ),
  },
  png: {
    file: bytes(
      png(
        pngChunk('iCCP', `${LEAK}\0\0`, 'profile'),
        ...pngColours,
        pngChunk('tEXt', 'Comment\0', LEAK),
        pngChunk('zTXt', 'Raw profile type exif\0\0', LEAK),
        pngChunk('iTXt', 'XML:com.adobe.xmp\0\0\0\0\0', LEAK),
        pngChunk('eXIf', exif(8, 'II')),
        pngChunk('tIME', big(2026, 2), [1, 2, 3, 4, 5]),
        pngChunk('leAk', LEAK),
        ...pngFrames,
        pngChunk('tEXt', 'Location\0', LEAK),
        pngChunk('eXIf', exif(3)),
      ),
      LEAK,
      '\xff\xd8\xff',
    ),
    clean: png(
      pngChunk('iCCP', 'ICC\0\0', 'profile'),
      ...pngColours,
      pngChunk('eXIf', onlyOrientation(8)),
      ...pngFrames,
    ),
  },
  gif: {
    file: bytes(
      gifStart,
      loop,
      // XMP is not split into blocks. Its end makes any position lead to the last byte.
      '\x21\xff\x0bXMP DataXMP',
      LEAK,
      '\x01',
      Array.from({ length: 256 }, (_, i) => 255 - i),
      '\0',
      bytes('\x21\xff\x0bLEAK12.3456', block(LEAK), '\0'),
      bytes('\x21\xfe', block(LEAK), '\0'),
      control(99),
      bytes('\x21\x01\x0c', Array(12).fill(1), block(LEAK), '\0'),
      control(10),
      bytes('\x21\xfe', block(LEAK), '\0'),
      gifImage('first', true),
      control(20),
      gifImage('second'),
      bytes('\x21\xfe', block(LEAK), '\0'),
      '\x3b',
      LEAK,
    ),
    clean: bytes(
      gifStart,
      loop,
      control(10),
      gifImage('first', true),
      control(20),
      gifImage('second'),
      '\x3b',
    ),
  },
  webp: {
    file: bytes(
      webp(
        chunk('VP8X', [0xff, 1, 2, 3], canvas),
        chunk('LEAK', LEAK),
        chunk('ICCP', 'profile'),
        chunk('ANIM', [1, 2, 3, 4, 3, 0]),
        chunk('ANMF', frame, chunk('ALPH', 'alpha'), chunk('VP8 ', VP8), chunk('LEAK', LEAK)),
        chunk('ANMF', frame, chunk('LEAK', LEAK), chunk('VP8L', VP8L)),
        chunk('EXIF', 'Exif\0\0', exif(5)),
        chunk('XMP ', `<x exif:GPSLatitude="${LEAK}"/>`),
      ),
      LEAK,
    ),
    clean: webp(
      // Colour profile, transparency, EXIF and animation, but not XMP.
      chunk('VP8X', [0x3a, 0, 0, 0], canvas),
      chunk('ICCP', 'profile'),
      chunk('ANIM', [1, 2, 3, 4, 3, 0]),
      chunk('ANMF', frame, chunk('ALPH', 'alpha'), chunk('VP8 ', VP8)),
      chunk('ANMF', frame, chunk('VP8L', VP8L)),
      chunk('EXIF', onlyOrientation(5)),
    ),
  },
};
export const types = ['png', 'jpg', 'gif', 'webp'] as const;
export { canvas, control, gifImage, gifStart, scans, tables };
