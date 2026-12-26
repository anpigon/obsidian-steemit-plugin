import { deflateSync, inflateSync } from 'zlib';
import { cleanImage } from '../helpers/clean-image';
import { cleanProfile } from '../helpers/clean-profile';
import {
  big,
  bytes,
  canvas,
  chunk,
  curv,
  jpegProfile,
  LEAK,
  namedProfile,
  neutralTexts,
  para,
  Part,
  plainProfile,
  png,
  pngChunk,
  profile,
  scans,
  segment,
  tables,
  Tag,
  VP8,
  webp,
  xyz,
} from './helpers/images';

const text = (data: Uint8Array) => Buffer.from(data).toString('latin1');
const jpeg = (...parts: Part[]) => bytes('\xff\xd8', ...parts, ...tables, ...scans, '\xff\xd9');
const clean = async (file: Uint8Array) => (await cleanImage(file)).bytes;
const problem = 'its colour profile is not supported';

const matrix: Tag[] = [
  ['rXYZ', xyz(1)],
  ['gXYZ', xyz(4)],
  ['bXYZ', xyz(7)],
  ['rTRC', curv()],
  ['gTRC', [], 'rTRC'],
  ['bTRC', [], 'rTRC'],
];
const lut8 = (secret = false) =>
  bytes(
    'mft1',
    secret ? 'LEAK' : '\0\0\0\0',
    [4, 3, 2, secret ? 76 : 0],
    Array(36).fill(1),
    Array(4 * 256 + 16 * 3 + 3 * 256).fill(2),
  );
const lut16 = bytes(
  'mft2\0\0\0\0',
  [3, 3, 2, 0],
  Array(36).fill(1),
  big(2, 2),
  big(3, 2),
  Array(2 * (3 * 2 + 8 * 3 + 3 * 3)).fill(3),
);

/** The texts of version 2, which has other types for them. */
const oldTexts: Tag[] = [
  ['desc', bytes('desc\0\0\0\0', big(4, 4), 'ICC\0', Array(78).fill(0))],
  ['cprt', bytes('text\0\0\0\0', 'ICC\0')],
];

describe('a colour profile', () => {
  it('keeps its colours, and no name', () => {
    expect(text(namedProfile)).toContain(LEAK);
    expect(text(cleanProfile(namedProfile))).toBe(text(plainProfile));
    // Data that follows the profile is not a part of it.
    expect(cleanProfile(bytes(namedProfile, LEAK))).toEqual(plainProfile);
  });

  it('does not change any more after that', () => {
    expect(cleanProfile(plainProfile)).toEqual(plainProfile);
  });

  it('gets the texts of its version', () => {
    const file = profile([['desc', LEAK], ...matrix], { version: 2, secret: true });
    expect(text(cleanProfile(file))).toBe(text(profile([...oldTexts, ...matrix], { version: 2 })));
  });

  it('can be one for grey or for printing', () => {
    const grey = { use: 'mntrGRAYXYZ ' };
    expect(cleanProfile(profile([['kTRC', para(true)]], { ...grey, secret: true }))).toEqual(
      profile([...neutralTexts, ['kTRC', para()]], grey),
    );
    const print = { use: 'prtrCMYKLab ', version: 2 };
    const file = profile(
      [
        ['A2B0', bytes(lut8(true), LEAK)],
        ['A2B1', [], 'A2B0'],
        ['B2A0', lut16],
      ],
      { ...print, secret: true },
    );
    const expected: Tag[] = [...oldTexts, ['A2B0', lut8()], ['A2B1', [], 'A2B0'], ['B2A0', lut16]];
    expect(text(cleanProfile(file))).toBe(text(profile(expected, print)));
  });

  const changed = (at: number, ...data: Part[]) => {
    const file = plainProfile.slice();
    file.set(bytes(...data), at);
    return file;
  };
  it.each<[string, Uint8Array]>([
    ['nothing', bytes()],
    ['other data', bytes(LEAK)],
    ['another signature', changed(36, 'LEAK')],
    ['a size that is larger than the file', changed(0, big(0xffffffff, 4))],
    ['a size that is too small', changed(0, big(200, 4))],
    ['another version', changed(8, [5])],
    ['another use', changed(12, 'link')],
    ['other colours', changed(16, 'Lab ')],
    ['more tags than fit', changed(128, big(0xffffffff, 4))],
    ['a tag outside of the file', changed(132 + 2 * 12 + 4, big(0xfffffff0, 4))],
    ['a tag in the table', changed(132 + 2 * 12 + 4, big(132, 4))],
    ['a tag that is there twice', profile([...matrix, ['rXYZ', xyz(1)]])],
    ['a tag of another type', profile([...matrix, ['wtpt', bytes('text\0\0\0\0', LEAK)]])],
    [
      'a curve that is too long',
      profile([...matrix, ['wtpt', bytes('curv\0\0\0\0', big(0xffffffff, 4))]]),
    ],
    ['an unknown formula', profile([...matrix, ['wtpt', bytes('para\0\0\0\0', [0, 9, 0, 0])]])],
    [
      'a table that is too large',
      profile([...matrix, ['A2B0', bytes('mft1\0\0\0\0', Array(4).fill(255), Array(36).fill(0))]]),
    ],
    ['a table that is not read', profile([...matrix, ['A2B0', bytes('mAB \0\0\0\0', LEAK)]])],
    ['a colour missing', profile(matrix.slice(1).map(([name]) => [name, xyz(1)]))],
  ])('with %s is refused', (_case, file) => {
    expect(() => cleanProfile(file)).toThrow(problem);
  });

  it('survives any damaged byte', () => {
    for (let at = 0; at < namedProfile.length; at++) {
      for (const value of [0, 0x7f, 0xff]) {
        const file = namedProfile.slice();
        file[at] = value;
        try {
          expect(cleanProfile(file).length).toBeLessThanOrEqual(file.length);
        } catch (error) {
          expect((error as Error).message).toBe(problem);
        }
      }
    }
  });
});

describe('a colour profile in an image', () => {
  it('is put together from the segments of a JPEG file, and cut again when it is long', async () => {
    const long = bytes('curv\0\0\0\0', big(40_000, 4), Array(80_000).fill(5));
    const file = profile([...matrix.slice(0, 5), ['bTRC', long]], { secret: true });
    const expected = profile([...neutralTexts, ...matrix.slice(0, 5), ['bTRC', long]]);
    const parts = [0, 100, 60_000].map((from, i, all) => file.slice(from, all[i + 1]));
    const result = await clean(jpeg(...jpegProfile(...parts)));
    expect(result).toEqual(
      jpeg(...jpegProfile(expected.slice(0, 65_519), expected.slice(65_519)).reverse()),
    );
  });

  it.each([
    ['a missing segment', jpegProfile(...[0, 1, 2].map(() => plainProfile)).slice(1)],
    [
      'the same segment twice',
      [1, 1].map(n => segment(0xe2, 'ICC_PROFILE\0', [n, 2], plainProfile)),
    ],
    ['segment 0', [segment(0xe2, 'ICC_PROFILE\0', [0, 1], plainProfile)]],
  ])('is refused with %s of a JPEG file', async (_case, segments) => {
    await expect(cleanImage(jpeg(...segments))).rejects.toThrow('so hidden data cannot be removed');
  });

  const withProfile = (data: Uint8Array) =>
    png(pngChunk('iCCP', 'Name\0\0', data), pngChunk('IDAT', 'x'));

  it('is unpacked in a PNG file', async () => {
    const result = await clean(withProfile(deflateSync(namedProfile)));
    const at = Buffer.from(result).indexOf('iCCPICC\0\0');
    expect(inflateSync(result.slice(at + 9))).toEqual(Buffer.from(plainProfile));
    expect(await clean(result)).toEqual(result);
  });

  it.each([
    ['broken compression', Uint8Array.from([1, 2, 3])],
    ['compressed data that ends too early', deflateSync(namedProfile).subarray(0, 60)],
    ['data after the compressed data', bytes(deflateSync(namedProfile), LEAK)],
    ['a huge result', deflateSync(bytes(namedProfile, new Uint8Array(200_000_000)))],
    ['other data', deflateSync(bytes(LEAK))],
  ])('is refused with %s in a PNG file', async (_case, data) => {
    await expect(cleanImage(withProfile(data))).rejects.toThrow(
      `${problem}, so hidden data cannot be removed`,
    );
  });

  it('is left out of a WebP file that does not use it', async () => {
    const file = (flags: number, ...parts: Part[]) =>
      webp(chunk('VP8X', [flags, 0, 0, 0], canvas), ...parts, chunk('VP8 ', VP8));
    expect(await clean(file(0, chunk('ICCP', namedProfile)))).toEqual(file(0));
    expect(await clean(file(0x20, chunk('ICCP', namedProfile)))).toEqual(
      file(0x20, chunk('ICCP', plainProfile)),
    );
    await expect(cleanImage(file(0x20, chunk('ICCP', LEAK)))).rejects.toThrow(problem);
  });
});
