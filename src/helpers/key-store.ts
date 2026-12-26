import { AccountSettings, normalizeName, withAccounts } from './accounts';
import Encrypt from './encrypt';
import { parsePrivateKey, publicKeyFrom } from './steem-crypto';

export interface Authorities {
  owner: { key_auths: [string, number][] };
  active: { key_auths: [string, number][] };
  posting: { key_auths: [string, number][] };
  memo_key: string;
}

export interface KeySettings extends AccountSettings {
  keyNoticeShown?: boolean;
}

export interface KeyStoreDeps {
  settings: () => KeySettings;
  /**
   * Re-reads data.json and saves what `change` returns for it. `null` changes nothing, and neither
   * does a missing file when `needsFile` is set.
   */
  update: (
    change: (current: ReturnType<typeof withAccounts<KeySettings>>) => Partial<KeySettings> | null,
    needsFile?: boolean,
  ) => Promise<boolean>;
  secrets: {
    getSecret(id: string): string | null;
    setSecret(id: string, secret: string): void;
  };
  /** Local storage of this vault on this device. */
  local: {
    load(id: string): unknown;
    save(id: string, value: unknown): void;
  };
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
      return `There is no posting key of ${name} on this device. Enter it in the plugin settings.`;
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

/** Holds a marker for each account. */
const MARKERS = 'steemit-key-markers';
/** Holds the only marker that 0.5.0 to 0.6.0 know ("0.5.x" below). */
const OLD_MARKER = 'steemit-key-marker';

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
  /**
   * Set when this secret must not be overwritten. `carried`: 0.5.x stored it without the name of
   * the account, and no check has confirmed the account yet. `found`: this device did not store it.
   */
  source?: 'carried' | 'found';
}

/**
 * Stands in for the public key in the marker that is left for 0.5.x. That version then still finds
 * the key by the name, but does not take the secret for its own, so it never overwrites it.
 */
const HINT = 'see steemit-key-markers';

const UNREADABLE = 'unreadable';

/** Secret ids accept only lowercase letters, digits and dashes. */
export function secretNameFor(account: string) {
  return `steemit-posting-key-${account.replace(/[^a-z0-9-]/g, '--')}`;
}

function asMarker(value: unknown): Marker | null {
  const marker = value as Partial<Marker> | null | undefined;
  return marker?.name && marker.publicKey ? (marker as Marker) : null;
}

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
  /** The last key that was confirmed to belong to each account. */
  private readonly confirmed = new Map<string, { publicKey: string; at: number }>();
  /** Number of the newest check of each account. Only that one may change `confirmed`. */
  private readonly newestCheck = new Map<string, number>();

  constructor(private readonly deps: KeyStoreDeps) {}

  /** Moves or removes the old value, and finds the keys on this device, as far as is safe now. */
  sync(): Promise<void> {
    return this.serialize(() => this.migrate());
  }

  /** The key to sign with. */
  getKey(username = this.settings.username): string | null {
    const account = normalizeName(username);
    const decoded = decodeLegacy(this.oldValue(account));
    return this.ownSecret(account)?.key ?? (publicKeyOf(decoded) ? decoded : null);
  }

  /** Like getKey, but first asks Steem about secrets that may hold the key of the account. */
  async findKey(username: string): Promise<string | null> {
    const account = normalizeName(username);
    if (!this.getKey(account) && this.candidates(account).length) {
      await this.serialize(() => this.claim(account));
    }
    return this.getKey(account);
  }

  inKeychain(username = this.settings.username): boolean {
    return this.ownSecret(normalizeName(username)) !== null;
  }

  /** Whether data.json holds a value of this account, the way 0.4.x stored it. */
  inDataFile(username = this.settings.username): boolean {
    return this.oldValue(normalizeName(username)) !== '';
  }

  /** The secret of an account on this device, and the other listed accounts that use it. */
  secretOf(username: string): { name: string; usedBy: string[] } | null {
    const account = normalizeName(username);
    const name = this.ownSecret(account)?.name;
    if (!name) return null;
    const others = this.settings.accounts.map(other => other.name).filter(o => o !== account);
    return { name, usedBy: others.filter(other => this.ownSecret(other)?.name === name) };
  }

  /** Checks a key without changing anything. With `reuse`, a recent valid result is enough. */
  async checkKey(username: string, key: string | null, reuse = false): Promise<KeyCheck> {
    const account = normalizeName(username);
    if (!account) return 'noUsername';
    const publicKey = key ? publicKeyOf(key) : null;
    if (!publicKey) return 'noKey';
    if (reuse && this.isConfirmed(account, publicKey)) return 'posting';
    return this.check(account, publicKey);
  }

  /** Stores a key that the user typed, only when it is confirmed to be a posting key. */
  enterKey(value: string, username = this.settings.username): Promise<EnterResult> {
    return this.serialize(async () => {
      const account = normalizeName(username);
      const key = value.trim();
      const publicKey = publicKeyOf(key);
      if (!publicKey) return 'invalid';
      const role = await this.check(account, publicKey);
      if (role !== 'posting') return role;
      if (!this.isListed(account)) return 'usernameChanged';
      await this.store(account, key, publicKey);
      return 'saved';
    });
  }

  /** Gives the marker of 0.5.x to the account that 0.5.x used it for. */
  carryOver() {
    const marker = this.oldMarker();
    const { username } = this.settings;
    if (!marker || !username) return;
    const own = this.ownSecret(username);
    // Two different keys: migrate() asks Steem which one to use.
    if (own && own.publicKey !== marker.publicKey) return;
    if (!own) this.saveMarker(username, { ...marker, source: 'carried' });
    this.replaceOldMarker();
  }

  /** Tells 0.5.x the secret of the default account, in case the user goes back to it. */
  updateOldMarker() {
    if (!this.oldMarker()) this.replaceOldMarker();
  }

  private replaceOldMarker() {
    const name = this.ownSecret(this.settings.username)?.name;
    this.deps.local.save(OLD_MARKER, name ? { name, publicKey: HINT, origin: 0 } : null);
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private get settings() {
    return withAccounts(this.deps.settings());
  }

  private isListed(account: string) {
    return this.settings.accounts.some(({ name }) => name === account);
  }

  private oldValueOwner() {
    const { passwordAccount, username } = this.settings;
    return normalizeName(passwordAccount) || username;
  }

  private oldValue(account: string) {
    return this.oldValueOwner() === account ? this.settings.password || '' : '';
  }

  private readMarkers() {
    const markers = this.deps.local.load(MARKERS) as Record<string, unknown> | null | undefined;
    return Object.entries(markers ?? {}).flatMap(([account, value]) => {
      const marker = asMarker(value);
      return marker ? [{ account, marker }] : [];
    });
  }

  private readMarker(account: string) {
    return this.readMarkers().find(entry => entry.account === account)?.marker ?? null;
  }

  private saveMarker(account: string, marker: Marker) {
    const markers = this.readMarkers().map(entry => [entry.account, entry.marker]);
    this.deps.local.save(MARKERS, { ...Object.fromEntries(markers), [account]: marker });
  }

  /** The marker that 0.5.x wrote on this device, unless it has been carried over. */
  private oldMarker() {
    const marker = asMarker(this.deps.local.load(OLD_MARKER));
    return marker?.publicKey === HINT ? null : marker;
  }

  private readSecret(name: string) {
    const key = this.deps.secrets.getSecret(name);
    const publicKey = key ? publicKeyOf(key) : null;
    return key && publicKey ? { name, key, publicKey } : null;
  }

  /** The secret that this device has recorded for the account, as long as it holds the same key. */
  private ownSecret(account: string) {
    const marker = this.readMarker(account);
    const secret = marker && this.readSecret(marker.name);
    return secret?.publicKey === marker?.publicKey && secret && marker
      ? { ...secret, marker }
      : null;
  }

  /** Secrets that may hold the key of the account. Their names prove nothing. */
  private candidates(account: string) {
    const others = this.readMarkers().filter(entry => entry.account !== account);
    const isCarried = ({ marker }: { marker: Marker }) => marker.source === 'carried';
    const taken = others.filter(entry => !isCarried(entry)).map(({ marker }) => marker.name);
    const names = [
      this.readMarker(account)?.name,
      this.settings.accounts.find(({ name }) => name === account)?.secretName,
      secretNameFor(account),
      this.oldMarker()?.name,
      ...others.filter(isCarried).map(({ marker }) => marker.name),
    ];
    return [...new Set(names)].flatMap(name => {
      const secret = name && !taken.includes(name) ? this.readSecret(name) : null;
      return secret ? [secret] : [];
    });
  }

  /** Looks for the key of an account that has none here. Steem decides whether a key is its own. */
  private async claim(account: string) {
    if (!account || this.ownSecret(account)) return;
    for (const { name, publicKey } of this.candidates(account)) {
      if ((await this.check(account, publicKey)) !== 'posting') continue;
      const byOldVersion = [this.oldMarker(), ...this.readMarkers().map(({ marker }) => marker)];
      const stored = byOldVersion.some(m => m?.name === name && m.publicKey === publicKey);
      this.saveMarker(account, {
        name,
        publicKey,
        origin: this.deps.startedAt,
        source: stored ? undefined : 'found',
      });
      if (this.oldMarker()?.name === name) this.replaceOldMarker();
      else this.updateOldMarker();
      return;
    }
  }

  /** 0.5.x was used again and stored another key than the one recorded here. */
  private async settleOldMarker() {
    this.carryOver();
    const marker = this.oldMarker();
    const { username } = this.settings;
    if (!marker || !username) return;
    if (this.readSecret(marker.name)?.publicKey === marker.publicKey) {
      if ((await this.check(username, marker.publicKey)) !== 'posting') return;
      this.saveMarker(username, marker);
    }
    this.replaceOldMarker();
  }

  private async migrate(): Promise<void> {
    await this.settleOldMarker();
    const owner = this.oldValueOwner();
    const { password, accounts } = this.settings;
    // An account that was removed keeps its key here, so the old copy can still go.
    if (password && (!owner || this.isListed(owner) || this.ownSecret(owner))) {
      await this.moveOldValue(owner, password);
    }
    for (const { name } of accounts) {
      if (!this.oldValue(name)) await this.claim(name);
    }

    const { username, secretName } = this.settings;
    if (secretName && !this.oldValue(username) && !this.ownSecret(username)) {
      this.deps.notify(MESSAGES.enterAgain);
    }
  }

  private async moveOldValue(account: string, legacy: string): Promise<void> {
    const { deps } = this;
    if (!this.settings.keyNoticeShown) {
      deps.notify(MESSAGES.advice);
      await deps.update(() => ({ keyNoticeShown: true }));
    }

    const decoded = decodeLegacy(legacy);
    const legacyPublicKey = publicKeyOf(decoded);
    const secret = this.ownSecret(account);

    if (secret) {
      const { publicKey, marker } = secret;
      const replaced = marker.replaces === (legacyPublicKey ?? UNREADABLE);
      if (legacyPublicKey !== publicKey && !replaced) {
        deps.notify(MESSAGES.differs);
      } else if (marker.origin !== deps.startedAt) {
        // The app has restarted since the key was stored, so it was read back from disk.
        const removed = await deps.update(
          current =>
            current.password === legacy ? { password: '', passwordAccount: undefined } : null,
          true,
        );
        if (removed) {
          this.saveMarker(account, { ...marker, replaces: undefined });
          deps.notify(MESSAGES.removed);
        }
      }
      return;
    }

    if (!legacyPublicKey) {
      deps.notify(MESSAGES.reEnter);
      return;
    }

    const role = await this.check(account, legacyPublicKey);
    if (role !== 'posting') deps.notify(MESSAGES[role]);
    else if (this.isListed(account)) await this.store(account, decoded, legacyPublicKey);
  }

  private async check(account: string, publicKey: string): Promise<LookupResult> {
    if (!account) return 'noUsername';
    const id = (this.newestCheck.get(account) ?? 0) + 1;
    this.newestCheck.set(account, id);

    let timer: number | undefined;
    const timeout = new Promise<'offline'>(resolve => {
      timer = window.setTimeout(() => resolve('offline'), TIMEOUT_MS);
    });
    const result = await Promise.race([this.lookUp(account, publicKey), timeout]);
    window.clearTimeout(timer);

    if (result === 'offline' || this.newestCheck.get(account) !== id) return result;
    if (result !== 'posting') {
      this.confirmed.delete(account);
      return result;
    }
    this.confirmed.set(account, { publicKey, at: Date.now() });
    const marker = this.readMarker(account);
    if (marker?.source === 'carried' && marker.publicKey === publicKey) {
      this.saveMarker(account, { ...marker, source: undefined });
    }
    return result;
  }

  private async lookUp(username: string, publicKey: string): Promise<LookupResult> {
    try {
      const account = await this.deps.lookupAccount(username);
      return account ? keyRole(publicKey, account) : 'noAccount';
    } catch {
      return 'offline';
    }
  }

  private isConfirmed(account: string, publicKey: string) {
    const last = this.confirmed.get(account);
    return last?.publicKey === publicKey && Date.now() - last.at < REUSE_MS;
  }

  private async store(account: string, key: string, publicKey: string) {
    const { secrets } = this.deps;
    const own = this.ownSecret(account);
    const others = this.readMarkers().filter(entry => entry.account !== account);
    const isTaken = (name: string) => others.some(({ marker }) => marker.name === name);

    let name: string;
    let source: Marker['source'];
    if (own && own.key === key) {
      ({ name } = own);
      ({ source } = own.marker);
    } else if (own && !own.marker.source && !isTaken(own.name)) {
      // Secrets cannot be deleted, so reuse the one this device wrote for this account.
      ({ name } = own);
    } else {
      // Never overwrite another one.
      const base = secretNameFor(account);
      name = base;
      for (let i = 2; isTaken(name) || ![null, '', key].includes(secrets.getSecret(name)); i++) {
        name = `${base}-${i}`;
      }
      if (secrets.getSecret(name) === key) source = 'found';
    }

    const legacy = this.oldValue(account);
    const legacyPublicKey = legacy ? publicKeyOf(decodeLegacy(legacy)) : publicKey;
    if (secrets.getSecret(name) !== key) secrets.setSecret(name, key);
    this.saveMarker(account, {
      name,
      publicKey,
      origin: this.deps.startedAt,
      replaces: legacyPublicKey === publicKey ? undefined : (legacyPublicKey ?? UNREADABLE),
      source,
    });
    if (account === this.settings.username) this.replaceOldMarker();
    await this.deps.update(({ accounts, username }) => ({
      accounts: accounts.map(other =>
        other.name === account ? { ...other, secretName: name } : other,
      ),
      ...(username === account && { secretName: name }),
    }));
  }
}
