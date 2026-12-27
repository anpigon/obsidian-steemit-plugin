import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { requestUrl } from 'obsidian';
import { isImageUrl, multipartBody, uploadImage } from '../helpers/image-host';
import { ImageUrls } from '../helpers/image-upload';
import { parsePrivateKey } from '../helpers/steem-crypto';
import { SteemitClient } from '../helpers/steemit-client';
import { randomWif } from './helpers/wif';

// The only function that reaches the image host is this mock, so nothing is uploaded.
vi.mock('obsidian', () => ({ request: vi.fn(), requestUrl: vi.fn() }));

const bytes = Uint8Array.of(0x89, 0x50, 0x0d, 0x0a, 0x00, 0xff, 0x2d, 0x2d, 0x0d, 0x0a);
const signature = '1f'.repeat(65);
const upload = () => uploadImage('tester', signature, bytes, 'png');
const answer = (text: string, status = 200) =>
  vi.mocked(requestUrl).mockReturnValue(Promise.resolve({ status, text }) as never);

beforeEach(() => void vi.mocked(requestUrl).mockReset());

describe('the request', () => {
  it('has the file as it is, byte for byte', () => {
    const expected = concatBytes(
      utf8ToBytes(
        '--B\r\nContent-Disposition: form-data; name="file"; filename="image.jpg"\r\nContent-Type: image/jpeg\r\n\r\n',
      ),
      bytes,
      utf8ToBytes('\r\n--B--\r\n'),
    );
    expect(multipartBody(bytes, 'jpg', 'B')).toEqual(expected);
  });

  it('goes to the image host once, with the boundary of the body', async () => {
    answer('{"url":"https://host/x/image.png"}');
    await expect(upload()).resolves.toBe('https://host/x/image.png');
    expect(requestUrl).toHaveBeenCalledTimes(1);
    const sent = vi.mocked(requestUrl).mock.calls[0][0] as {
      url: string;
      contentType: string;
      body: ArrayBuffer;
    };
    expect(sent).toMatchObject({ method: 'POST', throw: false });
    expect(sent.url).toBe(`https://steemitimages.com/tester/${signature}`);
    const boundary = /^multipart\/form-data; boundary=(\S+)$/.exec(sent.contentType)?.[1] ?? '';
    expect(new Uint8Array(sent.body)).toEqual(multipartBody(bytes, 'png', boundary));
  });

  it('is signed with the key of the account', () => {
    const wif = randomWif();
    const compact = hexToBytes(new SteemitClient('tester', wif).signImage(bytes));
    expect(compact).toHaveLength(65);
    expect(compact[0]).toBeGreaterThanOrEqual(31);
    expect(compact[0]).toBeLessThanOrEqual(34);
    compact[0] -= 31;
    const digest = sha256(concatBytes(utf8ToBytes('ImageSigningChallenge'), bytes));
    const key = secp256k1.recoverPublicKey(compact, digest, { prehash: false });
    expect(key).toEqual(secp256k1.getPublicKey(parsePrivateKey(wif)));
  });
});

describe('the answer', () => {
  it.each([
    ['{"error":"Too big"}', 200, 'Too big'],
    ['{"error":{"name":"QoutaExceeded","info":{}}}', 429, 'QoutaExceeded, HTTP status 429'],
    ['{"success":false,"error":{"name":"NotFound","message":"Not found"}}', 404, 'Not found'],
    ['{"success":false,"url":"https://host/x"}', 200, 'refused'],
    ['<html>Bad gateway</html>', 502, 'refused it (HTTP status 502)'],
    ['{"url":"https://host/x"}', 500, 'HTTP status 500'],
    ['<html></html>', 200, 'no usable address'],
    ['null', 200, 'no usable address'],
    ['{}', 200, 'no usable address'],
    ['{"url":"http://host/x"}', 200, 'no usable address'],
    ['{"url":"https://host/x) [a](y"}', 200, 'no usable address'],
  ])('%s with status %i is a failure', async (text, status, reason) => {
    answer(text, status);
    await expect(upload()).rejects.toThrow(reason);
    expect(requestUrl).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['<html>Bad gateway</html>', 502, true],
    ['{"error":"Oops"}', 500, true],
    ['{"url":"https://host/x"}', 503, true],
    ['{"error":"Too big"}', 413, false],
    ['', 499, false],
    ['{"error":"Quota"}', 200, false],
  ])('%s with status %i may leave a public image: %s', async (text, status, uncertain) => {
    answer(text, status);
    const { message } = await upload().then(
      () => new Error('no failure'),
      (error: Error) => error,
    );
    expect(message).toContain(`HTTP status ${status}).`);
    expect(message.endsWith('). The image may already be public.')).toBe(uncertain);
    expect(requestUrl).toHaveBeenCalledTimes(1);
  });

  it('never puts the signature in an error', async () => {
    answer(`{"error":"No route /tester/${signature}"}`, 404);
    const refused = await upload().catch((error: Error) => error);
    const cause = new Error(`net::ERR_CONNECTION_RESET https://host/tester/${signature}`);
    vi.mocked(requestUrl).mockReturnValue(Promise.reject(cause) as never);
    const failed = await upload().catch((error: Error) => error);
    expect(String(refused)).toContain('No route');
    expect(String(failed)).toContain('failed (ERR_CONNECTION_RESET)');
    for (const error of [refused, failed] as Error[]) {
      expect(`${error.message}${error.stack}${String(error.cause)}`).not.toContain(signature);
    }
  });

  it('is not waited for forever', async () => {
    vi.useFakeTimers();
    vi.mocked(requestUrl).mockReturnValue(new Promise(() => {}) as never);
    const result = expect(upload()).rejects.toThrow('did not answer in time');
    await vi.advanceTimersByTimeAsync(120_000);
    await result;
    vi.useRealTimers();
  });
});

describe('remembered addresses', () => {
  it('survive a restart, and nothing else is taken for one', () => {
    let stored: unknown = null;
    const local = { load: () => stored, save: (_id: string, value: unknown) => (stored = value) };
    const urls = new ImageUrls(local);
    expect(urls.get('a')).toBeUndefined();
    urls.add('a', 'https://host/a');
    urls.add('b', 'https://host/b');
    expect(new ImageUrls(local).get('a')).toBe('https://host/a');
    stored = { a: 'javascript:1', b: 5 };
    expect(new ImageUrls(local).get('a')).toBeUndefined();
    expect(new ImageUrls(local).get('b')).toBeUndefined();
    stored = 'broken';
    expect(new ImageUrls(local).get('a')).toBeUndefined();
  });

  it('are kept until the restart when they cannot be saved', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const save = () => {
      throw new Error('full');
    };
    const urls = new ImageUrls({ load: () => null, save });
    urls.add('a', 'https://host/a');
    expect(urls.get('a')).toBe('https://host/a');
  });

  it.each([
    'https://',
    'https:///a/b',
    'https://?a',
    'https://#a',
    'https://:443/a',
    'https://user@/a',
    'https://a:x/b',
    'https://a b/c',
    '//a/b',
    'http://a/b',
    'ftp://a/b',
  ])('does not accept %s', url => expect(isImageUrl(url)).toBe(false));

  it.each(['https://a/b', 'https://steemitimages.com/D/image.png'])('accepts %s', url =>
    expect(isImageUrl(url)).toBe(true),
  );
});
