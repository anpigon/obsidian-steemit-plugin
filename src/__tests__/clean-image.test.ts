import { cleanImage } from '../helpers/clean-image';
import {
  big,
  bytes,
  canvas,
  chunk,
  control,
  exif,
  gifImage,
  gifStart,
  GPS,
  LEAK,
  little,
  located,
  onlyOrientation,
  Part,
  png,
  PNG,
  pngChunk,
  pngOf,
  scans,
  segment,
  tables,
  types,
  VP8,
  VP8L,
  webp,
} from './helpers/images';

const clean = async (file: Uint8Array) => (await cleanImage(file)).bytes;
const jpeg = (...parts: Part[]) => bytes('\xff\xd8', ...parts, '\xff\xd9');
const damaged = 'damaged or incomplete';

describe('removing metadata', () => {
  it.each(types)('leaves only what shows the picture of a %s file', async type => {
    const { file, clean: expected } = located[type];
    const before = file.slice();
    const result = await cleanImage(file);
    expect(result.type).toBe(type);
    // Also proves that the compressed data, the frames and the number of loops are the same.
    expect(Buffer.from(result.bytes).toString('latin1')).toBe(
      Buffer.from(expected).toString('latin1'),
    );
    expect(file).toEqual(before);
    expect(Buffer.from(file).includes(LEAK) && Buffer.from(file).includes(GPS)).toBe(
      type !== 'gif',
    );
    expect(Buffer.from(result.bytes).includes('LEAK')).toBe(false);
  });

  it.each(types)('does not change a %s file that is clean', async type => {
    expect(await clean(located[type].clean)).toEqual(located[type].clean);
  });

  it.each([
    ['JPEG', jpeg(...tables, ...scans)],
    ['PNG', pngOf('x')],
    [
      'PNG with a palette',
      png(pngChunk('PLTE', [1, 2, 3]), pngChunk('tRNS', [0]), pngChunk('IDAT', 'x')),
    ],
    ['GIF without extensions', bytes('GIF87a', gifStart.slice(6), gifImage('x'), '\x3b')],
    ['lossy WebP', webp(chunk('VP8 ', VP8))],
    ['lossless WebP', webp(chunk('VP8L', VP8L))],
    [
      'WebP with transparency',
      webp(chunk('VP8X', [0x10, 0, 0, 0], canvas), chunk('ALPH', 'a'), chunk('VP8 ', VP8)),
    ],
  ])('does not change a simple %s', async (_name, file) => {
    expect(await clean(file)).toEqual(file);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('keeps the orientation %i', async orientation => {
    for (const order of ['MM', 'II'] as const) {
      const file = jpeg(segment(0xe1, 'Exif\0\0', exif(orientation, order)), ...tables, ...scans);
      const kept = orientation > 1 ? [segment(0xe1, 'Exif\0\0', onlyOrientation(orientation))] : [];
      expect(await clean(file)).toEqual(jpeg(...kept, ...tables, ...scans));
    }
  });

  it.each([
    ['a value that does not exist', exif(9)],
    ['a directory outside of the data', bytes('MM\0*\xff\xff\xff\xff')],
    ['more entries than there are', bytes('II*\0\x08\0\0\0\xff\xff')],
    ['nothing', bytes()],
  ])('leaves out EXIF data with %s', async (_case, data) => {
    const file = jpeg(segment(0xe1, 'Exif\0\0', data), ...tables, ...scans);
    expect(await clean(file)).toEqual(jpeg(...tables, ...scans));
  });

  it('reads the orientation of a WebP file with and without the prefix', async () => {
    for (const prefix of ['', 'Exif\0\0']) {
      const file = webp(
        chunk('VP8X', [0x08, 0, 0, 0], canvas),
        chunk('VP8L', VP8L),
        chunk('EXIF', prefix, exif(6)),
      );
      expect(await clean(file)).toEqual(
        webp(
          chunk('VP8X', [0x08, 0, 0, 0], canvas),
          chunk('VP8L', VP8L),
          chunk('EXIF', onlyOrientation(6)),
        ),
      );
    }
  });
});

describe('files that are not understood', () => {
  it.each(types)('refuses a %s file that ends too early, wherever that is', async type => {
    const file = located[type].clean;
    for (let length = 12; length < file.length; length++) {
      await expect(cleanImage(file.slice(0, length)), `${length} bytes`).rejects.toThrow(damaged);
    }
  });

  it.each(types)('survives a %s file with any damaged byte', async type => {
    const { file } = located[type];
    for (let at = 0; at < file.length; at++) {
      for (const value of [0x00, 0x7f, 0xff]) {
        const broken = file.slice();
        broken[at] = value;
        try {
          expect((await clean(broken)).length).toBeLessThanOrEqual(file.length);
        } catch (error) {
          expect((error as Error).message).toMatch(
            /^(damaged or incomplete|this type is not|its colour profile)/,
          );
        }
      }
    }
  });

  const IDAT = pngChunk('IDAT', 'x');
  const picture = [...tables, ...scans];
  it.each<[string, Uint8Array]>([
    ['a PNG chunk that is longer than the file', bytes(PNG, big(0xffffffff, 4), 'IHDR', LEAK)],
    ['a wrong checksum', png(bytes(IDAT.slice(0, -1), [0]))],
    ['an unknown chunk that is needed', png(pngChunk('LEAK', LEAK), IDAT)],
    ['more than a chunk can hold', png(pngChunk('gAMA', big(1, 4), LEAK), IDAT)],
    ['a PNG without a picture', png()],
    ['a PNG that starts with another chunk', bytes(PNG, IDAT, pngChunk('IEND'))],
    ['a profile without the end of its name', png(pngChunk('iCCP', LEAK), IDAT)],
    ['a JPEG segment that is longer than the file', bytes('\xff\xd8\xff\xdb\xff\xff', LEAK)],
    ['a JPEG segment with an impossible length', bytes('\xff\xd8\xff\xe1\0\x01', LEAK)],
    ['text between JPEG segments', jpeg(tables[0], LEAK, ...tables.slice(1), ...scans)],
    ['more than the JPEG tables', jpeg(segment(0xdb, Array(65).fill(0), LEAK), ...picture)],
    [
      'more than the JPEG header',
      jpeg(segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 17, 0], LEAK), ...scans),
    ],
    ['a reserved JPEG marker', jpeg(segment(0xf0, LEAK), ...picture)],
    ['a JPEG without a scan', jpeg(...tables)],
    ['a JPEG scan without a header', jpeg(...scans)],
    ['a GIF with an unknown block', bytes(gifStart, '\x99', gifImage('x'), '\x3b')],
    ['a GIF without a picture', bytes(gifStart, control(1), '\x3b')],
    ['a WebP that is longer than the file', bytes('RIFF', little(0xffffffff, 4), 'WEBP')],
    ['a WebP chunk that is longer than the file', webp('VP8 ', little(0xfffffff0, 4), VP8)],
    ['a VP8 picture without its whole header', webp(chunk('VP8 ', VP8.slice(0, 9)))],
    ['a VP8L picture without its whole header', webp(chunk('VP8L', VP8L.slice(0, 4)))],
    [
      'a frame without the whole header of its picture',
      webp(
        chunk('VP8X', [2, 0, 0, 0], canvas),
        chunk('ANIM', '123456'),
        chunk('ANMF', Array(16).fill(0), chunk('VP8L', VP8L.slice(0, 4))),
      ),
    ],
    [
      'a frame without the whole header of its lossy picture',
      webp(
        chunk('VP8X', [2, 0, 0, 0], canvas),
        chunk('ANIM', '123456'),
        chunk('ANMF', Array(16).fill(0), chunk('VP8 ', VP8.slice(0, 9))),
      ),
    ],
    ['a WebP with another picture format', webp(chunk('VP8 ', LEAK))],
    [
      'an animation without frames',
      webp(chunk('VP8X', [2, 0, 0, 0], canvas), chunk('ANIM', '123456')),
    ],
    [
      'a frame that is too short',
      webp(chunk('VP8X', [2, 0, 0, 0], canvas), chunk('ANIM', '123456'), chunk('ANMF', 'x')),
    ],
  ])('refuses %s', async (_case, file) => {
    await expect(cleanImage(file)).rejects.toThrow(damaged);
  });

  it.each([bytes(), bytes('<svg/>'), bytes('BM', LEAK), bytes('\0\0\0\x18ftypheic')])(
    'refuses another type',
    async file => {
      await expect(cleanImage(file)).rejects.toThrow('this type is not supported');
    },
  );

  it('is quick for large files with very many parts', async () => {
    const start = performance.now();
    const many = 400_000;
    const blocks = bytes(
      gifStart,
      [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2],
      Array.from({ length: many }, () => [1, 1]).flat(),
      [0, 0x3b],
    );
    expect(await clean(blocks)).toEqual(blocks);
    const markers = jpeg(...picture, new Uint8Array(many * 2).fill(0xff));
    expect(await clean(markers)).toEqual(jpeg(...picture));
    const empty = pngChunk('IDAT');
    const chunks = new Uint8Array(empty.length * many);
    for (let i = 0; i < many; i++) chunks.set(empty, i * empty.length);
    expect((await clean(png(chunks))).length).toBe(png(chunks).length);
    expect(performance.now() - start).toBeLessThan(15_000);
  });
});
