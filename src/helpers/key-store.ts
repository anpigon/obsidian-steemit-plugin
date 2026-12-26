import Encrypt from './encrypt';
import { parsePrivateKey, publicKeyFrom } from './steem-crypto';

export interface Authorities {
  owner: { key_auths: [string, number][] };
  active: { key_auths: [string, number][] };
  posting: { key_auths: [string, number][] };
  memo_key: string;
}

export interface KeySettings {
  username: string;
  password: string;
  secretName?: string;
  keyNoticeShown?: boolean;
}

export interface KeyStoreDeps {
  settings: () => KeySettings;
  /** Re-reads data.json and changes only the given fields. */
  update: (patch: Partial<KeySettings>, expectedPassword?: string) => Promise<boolean>;
  secrets: {
    getSecret(id: string): string | null;
    setSecret(id: string, secret: string): void;
  };
  loadMarker: () => unknown;
  saveMarker: (marker: unknown) => void;
  startedAt: number;
  lookupAccount: (username: string) => Promise<Authorities | null>;
  notify: (message: string) => void;
}

type KeyRole = 'posting' | 'notPosting' | 'noMatch';
type LookupResult = KeyRole | 'noAccount' | 'noUsername' | 'offline';
export type KeyCheck = LookupResult | 'noKey';
export type EnterResult =
  'saved' | 'invalid' | 'usernameChanged' | Exclude<LookupResult, 'posting'>;

export function describeCheck(result: KeyCheck, username: string): string {
  const name = `"${username.trim()}"`;
  switch (result) {
    case 'posting':
      return `The stored key is a valid posting key of ${name}.`;
    case 'notPosting':
      return `This is an active, owner or memo key of ${name}, not a posting key. An active or owner key can move your funds. Enter the posting key in the plugin settings.`;
    case 'noMatch':
      return `This key does not belong to ${name}. The username may be wrong, or the posting key was changed on Steemit.`;
    case 'noAccount':
      return `There is no Steem account named ${name}. Check the username in the plugin settings. It is lowercase and has no @.`;
    case 'noUsername':
      return 'Set your Steemit username in the plugin settings, so that the key can be checked.';
    case 'offline':
      return 'Could not reach Steem, so the key could not be checked. This does not mean that the key is wrong.';
    case 'noKey':
      return 'There is no posting key on this device. Enter it in the plugin settings.';
  }
}

export const MESSAGES = {
  advice:
    'Steemit: older versions kept your key in data.json inside this vault. Copies may remain in backups, sync history or git. If this vault was ever in a public repository or shared with someone, change your posting key.',
  removed:
    "Steemit: your posting key is now in Obsidian's Keychain, and the old copy was removed from data.json. Add the key again on your other devices.",
  enterAgain:
    'Steemit: there is no posting key on this device. Add it again in the plugin settings.',
  reEnter:
    'Steemit: the stored value cannot be read as a Steem key. Enter your posting key again in the plugin settings.',
  offline:
    'Steemit: could not reach Steem to check your key. It stays where it was and is checked next time.',
  noUsername: 'Steemit: set your username so that your key can be checked. It stays where it was.',
  noAccount:
    'Steemit: no Steem account has this username, so your key was not checked. It stays where it was.',
  noMatch: 'Steemit: the stored key does not belong to this account, so it was not moved.',
  notPosting:
    'Steemit: WARNING. The stored key is not a posting key. An active or owner key can move your funds. If it may have been exposed, change it, and enter your posting key in the plugin settings.',
  differs:
    'Steemit: data.json holds a key that differs from the one on this device, perhaps written by another device. This device keeps its own key. If you changed your posting key, enter the new one in the plugin settings.',
};

const SECRET_NAME = 'steemit-posting-key';

/** How long a publish relies on an earlier check of the same username and key. */
const REUSE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;

/** Kept in local storage, so it describes this device only. It never holds a key. */
interface Marker {
  name: string;
  publicKey: string;
  /** Start time of the app window that stored the secret. */
  origin: number;
  /** Public key of an old value that the user replaced with this secret. */
  replaces?: string;
}

const UNREADABLE = 'unreadable';

export function publicKeyOf(wif: string): string | null {
  try {
    return publicKeyFrom(parsePrivateKey(wif));
  } catch {
    return null;
  }
}

/** Reads a value the way 0.4.x did: decrypt it, or else take it as it is. */
export function decodeLegacy(value: string): string {
  if (!value.includes(':')) return value;
  try {
    return Encrypt.decryptString(value);
  } catch {
    return value;
  }
}

/** An owner or active key counts as such even when it can also post. */
function keyRole(publicKey: string, account: Authorities): KeyRole {
  const has = ({ key_auths }: Authorities['posting']) => key_auths.some(([k]) => k === publicKey);
  if (has(account.owner) || has(account.active)) return 'notPosting';
  if (has(account.posting)) return 'posting';
  return account.memo_key === publicKey ? 'notPosting' : 'noMatch';
}

export class KeyStore {
  private queue: Promise<unknown> = Promise.resolve();
  /** The last username and key that were confirmed to belong together. */
  private confirmed: { username: string; publicKey: string; at: number } | null = null;
  /** Number of the newest check. Only that one may change `confirmed`. */
  private newestCheck = 0;

  constructor(private readonly deps: KeyStoreDeps) {}

  /** Moves or removes the old value as far as that is safe now. */
  sync(): Promise<void> {
    return this.serialize(() => this.migrate());
  }

  /** The key to sign with. */
  getKey(): string | null {
    const legacy = this.deps.settings().password;
    const decoded = legacy ? decodeLegacy(legacy) : '';
    return this.ownSecret()?.key ?? (publicKeyOf(decoded) ? decoded : null);
  }

  inKeychain(): boolean {
    return this.ownSecret() !== null;
  }

  /** Checks a key without changing anything. With `reuse`, a recent valid result is enough. */
  async checkKey(username: string, key: string | null, reuse = false): Promise<KeyCheck> {
    if (!username.trim()) return 'noUsername';
    const publicKey = key ? publicKeyOf(key) : null;
    if (!publicKey) return 'noKey';
    if (reuse && this.isConfirmed(username.trim(), publicKey)) return 'posting';

    const check = this.check(username, publicKey);
    const id = this.newestCheck;
    let timer: number | undefined;
    const timeout = new Promise<'offline'>(resolve => {
      timer = window.setTimeout(() => {
        // A late answer no longer counts.
        if (this.newestCheck === id) this.newestCheck++;
        resolve('offline');
      }, TIMEOUT_MS);
    });
    const result = await Promise.race([check, timeout]);
    window.clearTimeout(timer);
    return result;
  }

  /** Stores a key that the user typed, only when it is confirmed to be a posting key. */
  enterKey(value: string, username = this.deps.settings().username): Promise<EnterResult> {
    return this.serialize(async () => {
      const key = value.trim();
      const publicKey = publicKeyOf(key);
      if (!publicKey) return 'invalid';
      const role = await this.check(username, publicKey);
      if (role !== 'posting') return role;
      if (this.deps.settings().username.trim() !== username.trim()) return 'usernameChanged';
      await this.store(key, publicKey);
      return 'saved';
    });
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private readMarker(): Marker | null {
    const marker = this.deps.loadMarker() as Partial<Marker> | null | undefined;
    return marker?.name && marker.publicKey ? (marker as Marker) : null;
  }

  /**
   * The secret that belongs to this plugin on this device. A secret that someone else put under
   * the same name does not count while there is an old value that says otherwise.
   */
  private ownSecret() {
    const { password: legacy, secretName } = this.deps.settings();
    const marker = this.readMarker();
    const name = marker?.name ?? secretName;
    const key = name ? this.deps.secrets.getSecret(name) : null;
    const publicKey = key ? publicKeyOf(key) : null;
    if (!name || !key || !publicKey) return null;
    const written = marker?.publicKey === publicKey;
    if (!written && legacy && publicKeyOf(decodeLegacy(legacy)) !== publicKey) return null;
    return { name, key, publicKey, marker: written ? marker : null };
  }

  private async migrate(): Promise<void> {
    const { deps } = this;
    const { password: legacy, secretName, keyNoticeShown } = deps.settings();
    const secret = this.ownSecret();

    if (!legacy) {
      if (secretName && !secret) deps.notify(MESSAGES.enterAgain);
      return;
    }

    if (!keyNoticeShown) {
      deps.notify(MESSAGES.advice);
      await deps.update({ keyNoticeShown: true });
    }

    const decoded = decodeLegacy(legacy);
    const legacyPublicKey = publicKeyOf(decoded);

    if (secret) {
      const { name, publicKey, marker } = secret;
      const replaced = marker?.replaces === (legacyPublicKey ?? UNREADABLE);
      if (legacyPublicKey !== publicKey && !replaced) {
        deps.notify(MESSAGES.differs);
      } else if (!marker) {
        deps.saveMarker({ name, publicKey, origin: deps.startedAt });
      } else if (marker.origin !== deps.startedAt) {
        // The app has restarted since the key was stored, so it was read back from disk.
        if (await deps.update({ password: '' }, legacy)) {
          deps.saveMarker({ name, publicKey, origin: marker.origin });
          deps.notify(MESSAGES.removed);
        }
      }
      return;
    }

    if (!legacyPublicKey) {
      deps.notify(MESSAGES.reEnter);
      return;
    }

    const role = await this.check(deps.settings().username, legacyPublicKey);
    if (role === 'posting') await this.store(decoded, legacyPublicKey);
    else deps.notify(MESSAGES[role]);
  }

  private async check(input: string, publicKey: string): Promise<LookupResult> {
    const username = input.trim();
    if (!username) return 'noUsername';
    const id = ++this.newestCheck;
    try {
      const account = await this.deps.lookupAccount(username);
      const result = account ? keyRole(publicKey, account) : 'noAccount';
      if (id === this.newestCheck) {
        this.confirmed = result === 'posting' ? { username, publicKey, at: Date.now() } : null;
      }
      return result;
    } catch {
      return 'offline';
    }
  }

  private isConfirmed(username: string, publicKey: string) {
    const last = this.confirmed;
    return (
      last?.username === username && last.publicKey === publicKey && Date.now() - last.at < REUSE_MS
    );
  }

  private async store(key: string, publicKey: string) {
    const { secrets } = this.deps;
    const { password: legacy } = this.deps.settings();
    const marker = this.readMarker();

    // Secrets cannot be deleted, so reuse the one this device wrote. Never overwrite another.
    const own =
      marker && publicKeyOf(secrets.getSecret(marker.name) ?? '') === marker.publicKey
        ? marker.name
        : null;
    let name = own ?? SECRET_NAME;
    for (let i = 2; !own && ![null, '', key].includes(secrets.getSecret(name)); i++) {
      name = `${SECRET_NAME}-${i}`;
    }

    const legacyPublicKey = legacy ? publicKeyOf(decodeLegacy(legacy)) : publicKey;
    secrets.setSecret(name, key);
    this.deps.saveMarker({
      name,
      publicKey,
      origin: this.deps.startedAt,
      replaces: legacyPublicKey === publicKey ? undefined : (legacyPublicKey ?? UNREADABLE),
    });
    await this.deps.update({ secretName: name });
  }
}
