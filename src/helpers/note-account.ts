import { AccountSettings, accountNames, isValidName, normalizeName } from './accounts';
import { recordUrl } from './steemit-client';
import { parseSteemitUrl, steemitPostUrl } from './utils';

type FrontMatter = Record<string, unknown> | null | undefined;

/**
 * The account that a note was published from, or null when that is unknown. It may be one that is
 * not in the settings. The user can change these properties to anything.
 */
export function noteAccount(
  frontMatter: FrontMatter,
  settings: AccountSettings | undefined,
): string | null {
  const recorded = parseSteemitUrl(recordUrl(frontMatter?.['steemit-record']) ?? '')?.author;
  if (recorded && isValidName(recorded)) return recorded;

  // A note can also hold the address of a post of someone else.
  const post = parseSteemitUrl(steemitPostUrl(frontMatter?.url) ?? '');
  const permlink = frontMatter?.permlink as string | number | null | undefined;
  return post &&
    post.permlink === permlink?.toString() &&
    accountNames(settings).includes(post.author)
    ? post.author
    : null;
}

/** The account of a note, or the default account when that is unknown. */
export function accountOf(frontMatter: FrontMatter, settings: AccountSettings | undefined) {
  return noteAccount(frontMatter, settings) ?? normalizeName(settings?.username);
}
