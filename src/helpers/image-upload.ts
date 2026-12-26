import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { TFile, Vault } from 'obsidian';

import { cleanImage } from './clean-image';
import { isImageUrl, uploadImage } from './image-host';
import { ListedImage } from './images';
import type { SteemitClient } from './steemit-client';

/** Local storage: the addresses of uploaded images, by the hash of their content. */
const IMAGE_URLS = 'steemit-image-urls';

/** Reads what is uploaded for a file: a copy without metadata. Fails with a reason for the user. */
export async function readImage(vault: Vault, file: TFile) {
  let content: ArrayBuffer;
  try {
    content = await vault.readBinary(file);
  } catch (cause) {
    throw new Error('could not be read', { cause });
  }
  const image = await cleanImage(new Uint8Array(content));
  return { ...image, hash: bytesToHex(sha256(image.bytes)) };
}

/** Remembers what was uploaded from this device, so that no content is uploaded twice. */
export class ImageUrls {
  private readonly added = new Map<string, string>();

  constructor(
    private readonly local: {
      load: (id: string) => unknown;
      save: (id: string, value: unknown) => void;
    },
  ) {}

  private stored() {
    const urls = this.local.load(IMAGE_URLS);
    return urls && typeof urls === 'object' ? (urls as Record<string, unknown>) : {};
  }

  get(hash: string): string | undefined {
    const url = this.added.get(hash) ?? this.stored()[hash];
    return isImageUrl(url) ? url : undefined;
  }

  add(hash: string, url: string) {
    this.added.set(hash, url);
    try {
      this.local.save(IMAGE_URLS, { ...this.stored(), [hash]: url });
    } catch (error) {
      console.warn('Steemit: could not remember an uploaded image.', error);
    }
  }
}

/** Reads an image again, and fails unless it is still what the publish window listed. */
async function readListed(vault: Vault, { path, hash }: ListedImage) {
  const file = vault.getFileByPath(path);
  if (!file) {
    throw new Error(`"${path}" was removed or moved after the publish window was opened.`);
  }
  let image: Awaited<ReturnType<typeof readImage>>;
  try {
    image = await readImage(vault, file);
  } catch (cause) {
    const reason = (cause as Error).message;
    throw new Error(`"${path}" can no longer be uploaded: ${reason}.`, { cause });
  }
  if (image.hash !== hash) {
    throw new Error(`"${path}" was changed after the publish window was opened.`);
  }
  return image.bytes;
}

/** Fails unless all images are still what the publish window listed. */
export async function checkListed(images: ListedImage[], vault: Vault) {
  for (const image of images) await readListed(vault, image);
}

/** Uploads the images that have no address yet, one after another, and gives them their address. */
export async function uploadImages(
  images: ListedImage[],
  client: SteemitClient,
  vault: Vault,
  urls: ImageUrls,
  onProgress: (path: string, number: number, total: number) => void,
) {
  // All of them first, because an uploaded image stays public when a later one stops the post.
  await checkListed(images, vault);
  for (const image of images) image.url ??= urls.get(image.hash);

  const total = new Set(images.filter(({ url }) => !url).map(({ hash }) => hash)).size;
  let number = 0;
  for (const image of images) {
    image.url ??= urls.get(image.hash);
    if (image.url) continue;
    const { path, type, hash } = image;
    onProgress(path, ++number, total);
    const bytes = await readListed(vault, image);
    const signature = client.signImage(bytes);
    try {
      image.url = await uploadImage(client.username, signature, bytes, type);
    } catch (cause) {
      throw new Error(`"${path}" could not be uploaded. ${(cause as Error).message}`, { cause });
    }
    urls.add(hash, image.url);
  }
}
