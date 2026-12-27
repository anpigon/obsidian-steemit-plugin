import { bytesToHex, concatBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { requestUrl } from 'obsidian';

import type { ImageType } from './clean-image';

const CONTENT_TYPES: Record<ImageType, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const IMAGE_HOST = 'https://steemitimages.com';
const UPLOAD_TIMEOUT = 2 * 60 * 1000;

/** Whether this is an address that can be put in a markdown image as it is. */
export function isImageUrl(url: unknown): url is string {
  // `new URL` also accepts `https:///a/b`, and reads `a` as the host.
  if (typeof url !== 'string' || !/^https:\/\/[^/\s()<>"'\\][^\s()<>"'\\]*$/.test(url))
    return false;
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && !!hostname;
  } catch {
    return false;
  }
}

/** The only place where anything is sent to the image host. Whoever has the file can see it. */
function sendImage(username: string, signature: string, contentType: string, body: ArrayBuffer) {
  return requestUrl({
    url: `${IMAGE_HOST}/${username}/${signature}`,
    method: 'POST',
    contentType,
    body,
    throw: false,
  });
}

/** A form with one file. The name is public, because the host puts it in the address. */
export function multipartBody(bytes: Uint8Array, type: ImageType, boundary: string) {
  const head = [
    `--${boundary}`,
    `Content-Disposition: form-data; name="file"; filename="image.${type}"`,
    `Content-Type: ${CONTENT_TYPES[type]}`,
    '',
    '',
  ].join('\r\n');
  return concatBytes(utf8ToBytes(head), bytes, utf8ToBytes(`\r\n--${boundary}--\r\n`));
}

/** The reason in an answer of the host, which can have several forms. */
function refusal(error: unknown): string | undefined {
  if (typeof error === 'string') return error;
  const { message, name } = (error ?? {}) as { message?: unknown; name?: unknown };
  return [message, name].find((text): text is string => typeof text === 'string' && !!text);
}

function readAnswer(status: number, text: string): string {
  let answer: { url?: unknown; error?: unknown; success?: unknown } = {};
  try {
    const json = JSON.parse(text) as typeof answer | null;
    if (json && typeof json === 'object') answer = json;
  } catch {
    // Not every answer is JSON, for example that of a proxy.
  }
  if (answer.error || answer.success === false || status < 200 || status > 299) {
    const reason = refusal(answer.error)?.slice(0, 200);
    const message = `The image host refused it (${reason ? `${reason}, ` : ''}HTTP status ${status}).`;
    // After a server error, the image may have been stored all the same.
    throw new Error(status >= 500 ? `${message} The image may already be public.` : message);
  }
  if (!isImageUrl(answer.url)) {
    throw new Error('The image host gave no usable address. The image may already be public.');
  }
  return answer.url;
}

/** Uploads an image once and returns its address. A failure is never retried. */
export async function uploadImage(
  username: string,
  signature: string,
  bytes: Uint8Array,
  type: ImageType,
): Promise<string> {
  const boundary = `----obsidian-steemit-${bytesToHex(randomBytes(16))}`;
  const { buffer } = multipartBody(bytes, type, boundary);
  const contentType = `multipart/form-data; boundary=${boundary}`;

  let timer: number | undefined;
  let answer: { status: number; text: string } | null = null;
  let problem = 'The image host did not answer in time.';
  try {
    const timeout = new Promise<null>(resolve => {
      timer = window.setTimeout(() => resolve(null), UPLOAD_TIMEOUT);
    });
    const request = sendImage(username, signature, contentType, buffer);
    answer = await Promise.race([request, timeout]);
  } catch (error) {
    // The error itself is not passed on, because it can hold the address with the signature.
    const code = /\bERR_[A-Z_]+\b/.exec(String(error))?.[0];
    problem = `The connection to the image host failed${code ? ` (${code})` : ''}.`;
  } finally {
    window.clearTimeout(timer);
  }
  if (!answer) throw new Error(`${problem} The image may already be public.`);
  // A server can repeat the address it was called with.
  return readAnswer(answer.status, answer.text.split(signature).join('...'));
}
