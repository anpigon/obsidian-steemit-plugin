import { randomBytes } from 'crypto';

import {
  addAccount,
  removeAccount,
  replaceAccount,
  setDefaultAccount,
  withAccounts,
} from '../helpers/accounts';
import Encrypt from '../helpers/encrypt';
import {
  Authorities,
  KeySettings,
  KeyStore,
  MESSAGES,
  describeCheck,
  secretNameFor,
} from '../helpers/key-store';
import { parsePrivateKey, publicKeyFrom } from '../helpers/steem-crypto';
import { randomWif } from './helpers/wif';

// Every key here is random and belongs to no account. Assertions compare with `===` and check
// booleans, so a failing test never prints a key.
function newKey() {
  const wif = randomWif();
  return { wif, pub: publicKeyFrom(parsePrivateKey(wif)) };
}
type Key = ReturnType<typeof newKey>;
/** The name that 0.5.x used, and the one for the account in most tests. */
const OLD_NAME = 'steemit-posting-key';
const NAME = `${OLD_NAME}-tester`;
const OLD_MARKER = 'steemit-key-marker';

function account(keys: { owner?: Key; active?: Key; posting?: Key; memo?: Key }): Authorities {
  const auth = (key: Key = newKey()) => ({ key_auths: [[key.pub, 1]] as [string, number][] });
  return {
    owner: auth(keys.owner),
    active: auth(keys.active),
    posting: auth(keys.posting),
    memo_key: (keys.memo ?? newKey()).pub,
  };
}

let logged: unknown[] = [];
const secretsSeen: string[] = [];

beforeEach(() => {
  logged = [];
  for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String));
    });
  }
});
afterEach(() => vi.restoreAllMocks());

/** One computer: data.json, the Keychain, local storage and the running app. */
function device(data: Partial<KeySettings>) {
  const state = {
    data: { username: 'tester', password: '', ...data } as KeySettings,
    secrets: new Map<string, string>(),
    local: new Map<string, unknown>(),
    startedAt: 1000,
    dropWrites: false,
    notices: [] as string[],
    lookup: vi.fn<(username: string) => Promise<Authorities | null>>(),
    settings: {} as KeySettings,
    store: undefined as unknown as KeyStore,
    /** Turning the plugin off and on: same app window, so the same start time. */
    reloadPlugin() {
      state.settings = { ...state.data };
      state.store = new KeyStore({
        settings: () => state.settings,
        update: async change => {
          const patch = change(withAccounts(state.data));
          if (!patch) return false;
          state.data = { ...state.data, ...patch };
          Object.assign(state.settings, patch);
          return true;
        },
        secrets: {
          getSecret: id => state.secrets.get(id) ?? null,
          setSecret: (id, secret) => {
            secretsSeen.push(secret);
            if (!state.dropWrites) state.secrets.set(id, secret);
          },
        },
        local: {
          load: id => state.local.get(id) ?? null,
          save: (id, value) => state.local.set(id, JSON.parse(JSON.stringify(value))),
        },
        startedAt: state.startedAt,
        lookupAccount: state.lookup,
        notify: message => state.notices.push(message),
      });
    },
    restart() {
      state.startedAt += 1;
      state.reloadPlugin();
    },
    async boot() {
      state.restart();
      await state.store.sync();
    },
    /** What the settings tab does with the functions of accounts.ts. */
    async change(change: (settings: ReturnType<typeof withAccounts<KeySettings>>) => object) {
      const patch = change(withAccounts(state.data));
      state.data = { ...state.data, ...patch };
      Object.assign(state.settings, patch);
      state.store.updateOldMarker();
    },
    count: (message: string) => state.notices.filter(n => n === message).length,
  };
  state.reloadPlugin();
  return state;
}

const encrypted = (wif: string) => Encrypt.encryptString(wif);

/** A 0.4.x user whose stored key is their posting key. */
function upgrading(format = encrypted) {
  const key = newKey();
  const stored = format(key.wif);
  const d = device({ password: stored });
  d.lookup.mockResolvedValue(account({ posting: key }));
  return { d, key, stored };
}

describe('first 0.5.0 run', () => {
  it.each([
    ['encrypted', encrypted],
    ['plain text', (wif: string) => wif],
  ])('moves a confirmed posting key (%s) and keeps the old value', async (_, format) => {
    const { d, key, stored } = upgrading(format);
    await d.boot();
    expect(d.secrets.get(NAME) === key.wif).toBe(true);
    expect(d.data.secretName).toBe(NAME);
    expect(d.data.password === stored).toBe(true);
    expect(d.store.getKey() === key.wif).toBe(true);
    expect(d.lookup).toHaveBeenCalledWith('tester');
  });
});

describe('the key type cannot be checked', () => {
  it.each([
    ['offline', 'offline' as const, 'tester'],
    ['no such account', 'noAccount' as const, 'tester'],
    ['no username', 'noUsername' as const, ''],
    ['no authority matches', 'noMatch' as const, 'tester'],
  ])('neither moves nor deletes: %s', async (_, reason, username) => {
    const key = newKey();
    const stored = encrypted(key.wif);
    const d = device({ password: stored, username });
    if (reason === 'offline') d.lookup.mockRejectedValue(new Error('net::ERR'));
    if (reason === 'noAccount') d.lookup.mockResolvedValue(null);
    if (reason === 'noMatch') d.lookup.mockResolvedValue(account({}));
    await d.boot();
    await d.boot();
    expect(d.secrets.size).toBe(0);
    expect(d.data.password === stored).toBe(true);
    expect(d.store.getKey() === key.wif).toBe(true);
    expect(d.count(MESSAGES[reason])).toBe(2);

    d.data.username = 'tester';
    d.lookup.mockResolvedValue(account({ posting: key }));
    await d.boot();
    expect(d.secrets.get(NAME) === key.wif).toBe(true);
  });
});

describe('next run, the Keychain returns the same value', () => {
  it('deletes the old value and says so once', async () => {
    const { d, key } = upgrading();
    await d.boot();
    await d.boot();
    await d.boot();
    expect(d.data.password).toBe('');
    expect(d.data.username).toBe('tester');
    expect(d.store.getKey() === key.wif).toBe(true);
    expect(d.count(MESSAGES.removed)).toBe(1);
  });

  it('does not delete when only the plugin was turned off and on', async () => {
    const { d, stored } = upgrading();
    await d.boot();
    d.reloadPlugin();
    await d.store.sync();
    await d.store.sync();
    expect(d.data.password === stored).toBe(true);
  });

  it('does not delete a value that changed on disk in the meantime', async () => {
    const { d } = upgrading();
    await d.boot();
    d.restart();
    const newer = encrypted(newKey().wif);
    d.data.password = newer;
    await d.store.sync();
    expect(d.data.password === newer).toBe(true);
  });
});

describe('next run, the Keychain has no value', () => {
  it.each(['the write failed', 'the value was wiped'])('stores it again: %s', async reason => {
    const { d, key, stored } = upgrading();
    d.dropWrites = reason === 'the write failed';
    await d.boot();
    d.secrets.clear();
    d.dropWrites = false;
    await d.boot();
    expect(d.secrets.get(NAME) === key.wif).toBe(true);
    expect(d.data.password === stored).toBe(true);
    expect(d.store.getKey() === key.wif).toBe(true);

    await d.boot();
    expect(d.data.password).toBe('');
  });
});

describe('the old value is not a usable key', () => {
  it.each([
    ['encrypted twice', () => encrypted(encrypted(newKey().wif))],
    ['cut off', () => encrypted(newKey().wif).slice(0, -12)],
    ['0.3.0 to 0.3.5 safeStorage hex', () => randomBytes(48).toString('hex')],
    ['a master password', () => encrypted(`P5${randomBytes(32).toString('hex')}`)],
  ])('neither moves nor deletes and asks for the key: %s', async (_, make) => {
    const stored = make();
    const d = device({ password: stored });
    await d.boot();
    await d.boot();
    expect(d.secrets.size).toBe(0);
    expect(d.data.password === stored).toBe(true);
    expect(d.store.getKey() === null).toBe(true);
    expect(d.count(MESSAGES.reEnter)).toBe(2);
    expect(d.lookup).not.toHaveBeenCalled();
  });
});

describe('a secret with the same name holds another value', () => {
  it('keeps it and uses another name', async () => {
    const { d, key } = upgrading();
    const other = newKey();
    d.secrets.set(NAME, other.wif);
    await d.boot();
    expect(d.secrets.get(NAME) === other.wif).toBe(true);
    expect(d.secrets.get(`${NAME}-2`) === key.wif).toBe(true);
    expect(d.data.secretName).toBe(`${NAME}-2`);
    await d.boot();
    expect(d.data.password).toBe('');
    expect(d.store.getKey() === key.wif).toBe(true);
  });

  it('keeps a value that someone else wrote over the secret of this device', async () => {
    const { d, key } = upgrading();
    await d.boot();
    const other = newKey();
    d.secrets.set(NAME, other.wif);
    await d.boot();
    expect(d.secrets.get(NAME) === other.wif).toBe(true);
    expect(d.secrets.get(`${NAME}-2`) === key.wif).toBe(true);
  });
});

describe('the user enters a new key', () => {
  it.each([
    ['another posting key', () => encrypted(newKey().wif)],
    ['an unreadable old value', () => randomBytes(48).toString('hex')],
  ])('uses it and deletes the old value after a restart: %s', async (_, make) => {
    const stored = make();
    const d = device({ password: stored });
    const key = newKey();
    d.lookup.mockResolvedValue(account({ posting: key }));
    await expect(d.store.enterKey(` ${key.wif}\n`)).resolves.toBe('saved');
    expect(d.store.getKey() === key.wif).toBe(true);
    d.reloadPlugin();
    await d.store.sync();
    expect(d.data.password === stored).toBe(true);
    await d.boot();
    expect(d.data.password).toBe('');
    expect(d.store.getKey() === key.wif).toBe(true);
  });

  it('replaces the secret this device stored before', async () => {
    const { d } = upgrading();
    await d.boot();
    await d.boot();
    const next = newKey();
    d.lookup.mockResolvedValue(account({ posting: next }));
    await expect(d.store.enterKey(next.wif)).resolves.toBe('saved');
    expect(d.secrets.size).toBe(1);
    expect(d.secrets.get(NAME) === next.wif).toBe(true);
  });

  it('does not store the key when the username changes during the check', async () => {
    const { d, key: stored } = upgrading();
    await d.boot();
    const typed = newKey();
    d.lookup.mockImplementation(() => {
      return d
        .change(settings => replaceAccount(settings, 'tester', { name: 'other' }, true))
        .then(() => account({ posting: typed }));
    });
    await expect(d.store.enterKey(typed.wif, 'tester')).resolves.toBe('usernameChanged');
    expect(d.store.getKey('tester') === stored.wif).toBe(true);
    expect(d.store.getKey() === null).toBe(true);
    expect([...d.secrets.values()].includes(typed.wif)).toBe(false);
  });

  it('does not save a key whose type cannot be checked', async () => {
    const d = device({});
    d.lookup.mockRejectedValue(new Error('net::ERR'));
    await expect(d.store.enterKey(newKey().wif)).resolves.toBe('offline');
    d.lookup.mockResolvedValue(account({}));
    await expect(d.store.enterKey(newKey().wif)).resolves.toBe('noMatch');
    d.lookup.mockResolvedValue(null);
    await expect(d.store.enterKey(newKey().wif)).resolves.toBe('noAccount');
    await expect(d.store.enterKey(newKey().wif, ' ')).resolves.toBe('noUsername');
    expect(d.secrets.size).toBe(0);
    expect(d.data.secretName).toBeUndefined();
  });

  it.each(['owner', 'active', 'memo'] as const)('blocks an %s key', async role => {
    const d = device({});
    const key = newKey();
    d.lookup.mockResolvedValue(account({ [role]: key }));
    await expect(d.store.enterKey(key.wif)).resolves.toBe('notPosting');
    expect(d.secrets.size).toBe(0);
  });

  it('blocks a key that is both the active and the posting key', async () => {
    const d = device({});
    const key = newKey();
    d.lookup.mockResolvedValue(account({ active: key, posting: key }));
    await expect(d.store.enterKey(key.wif)).resolves.toBe('notPosting');
  });

  it('rejects a master password without asking the server', async () => {
    const d = device({});
    await expect(d.store.enterKey(`P5${randomBytes(32).toString('hex')}`)).resolves.toBe('invalid');
    expect(d.lookup).not.toHaveBeenCalled();
  });
});

describe('the old value is an owner or active key', () => {
  it.each(['owner', 'active'] as const)(
    'keeps the old storage for an %s key and warns',
    async role => {
      const key = newKey();
      const stored = encrypted(key.wif);
      const d = device({ password: stored });
      d.lookup.mockResolvedValue(account({ [role]: key }));
      await d.boot();
      await d.boot();
      expect(d.secrets.size).toBe(0);
      expect(d.data.password === stored).toBe(true);
      expect(d.store.getKey() === key.wif).toBe(true);
      expect(d.count(MESSAGES.notPosting)).toBe(2);

      const posting = newKey();
      d.lookup.mockResolvedValue(account({ [role]: key, posting }));
      await expect(d.store.enterKey(posting.wif)).resolves.toBe('saved');
      await d.boot();
      expect(d.data.password).toBe('');
      expect(d.store.getKey() === posting.wif).toBe(true);
    },
  );
});

describe('another device, after the old value was deleted and synced', () => {
  it('asks for the key on this device', async () => {
    const d = device({ password: '', secretName: NAME });
    await d.boot();
    expect(d.count(MESSAGES.enterAgain)).toBe(1);
    expect(d.store.getKey() === null).toBe(true);
  });
});

describe('a 0.4.x device writes the old value again', () => {
  it('deletes the same key again', async () => {
    const { d, key } = upgrading();
    await d.boot();
    await d.boot();
    d.data.password = encrypted(key.wif);
    d.settings.password = d.data.password;
    await d.store.sync();
    expect(d.data.password).toBe('');
  });

  it('keeps a different key and this device’s secret, and says so', async () => {
    const { d, key } = upgrading();
    await d.boot();
    await d.boot();
    const other = encrypted(newKey().wif);
    d.data.password = other;
    await d.boot();
    await d.boot();
    expect(d.data.password === other).toBe(true);
    expect(d.secrets.size).toBe(1);
    expect(d.store.getKey() === key.wif).toBe(true);
    expect(d.count(MESSAGES.differs)).toBe(2);
  });
});

describe('checking a key', () => {
  it.each(['owner', 'active', 'memo'] as const)('tells an %s key apart', async role => {
    const d = device({});
    const key = newKey();
    d.lookup.mockResolvedValue(account({ [role]: key }));
    await expect(d.store.checkKey('tester', key.wif)).resolves.toBe('notPosting');
  });

  it('gives every other result its own name, and changes nothing', async () => {
    const { d, key, stored } = upgrading();
    const check = (username = 'tester', wif: string | null = key.wif) =>
      d.store.checkKey(username, wif);

    await expect(check()).resolves.toBe('posting');
    await expect(check('tester', newKey().wif)).resolves.toBe('noMatch');
    d.lookup.mockResolvedValue(null);
    await expect(check()).resolves.toBe('noAccount');
    d.lookup.mockRejectedValue(new Error('net::ERR'));
    await expect(check()).resolves.toBe('offline');
    d.lookup.mockClear();
    await expect(check(' ')).resolves.toBe('noUsername');
    await expect(check('tester', null)).resolves.toBe('noKey');
    expect(d.lookup).not.toHaveBeenCalled();

    expect(d.data).toEqual({ username: 'tester', password: stored });
    expect(d.secrets.size).toBe(0);
  });

  it('sends the given username only, without spaces around it', async () => {
    const { d, key } = upgrading();
    await d.store.checkKey(' other ', key.wif);
    expect(d.lookup.mock.calls).toEqual([['other']]);
  });

  it('reuses a valid result only for the same username and key, and only for a while', async () => {
    const { d, key } = upgrading();
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    const check = (username: string, wif: string) => d.store.checkKey(username, wif, true);

    await check('tester', key.wif);
    now.mockReturnValue(9 * 60 * 1000);
    await expect(check('tester', key.wif)).resolves.toBe('posting');
    expect(d.lookup).toHaveBeenCalledTimes(1);

    d.lookup.mockResolvedValue(account({}));
    await expect(check('other', key.wif)).resolves.toBe('noMatch');
    d.lookup.mockResolvedValue(account({ posting: key }));
    await check('tester', key.wif);
    await expect(check('tester', newKey().wif)).resolves.toBe('noMatch');

    await check('tester', key.wif);
    d.lookup.mockResolvedValue(account({}));
    now.mockReturnValue(20 * 60 * 1000);
    await expect(check('tester', key.wif)).resolves.toBe('noMatch');
  });

  it('asks again without `reuse`, and forgets a valid result that no longer holds', async () => {
    const { d, key } = upgrading();
    await d.store.checkKey('tester', key.wif);
    d.lookup.mockResolvedValue(account({}));
    await expect(d.store.checkKey('tester', key.wif)).resolves.toBe('noMatch');
    await expect(d.store.checkKey('tester', key.wif, true)).resolves.toBe('noMatch');
  });

  it('does not reuse a failed lookup', async () => {
    const { d, key } = upgrading();
    d.lookup.mockRejectedValueOnce(new Error('net::ERR'));
    await expect(d.store.checkKey('tester', key.wif, true)).resolves.toBe('offline');
    await expect(d.store.checkKey('tester', key.wif, true)).resolves.toBe('posting');
  });

  it('stops waiting for a node that does not answer', async () => {
    vi.useFakeTimers();
    try {
      const { d, key } = upgrading();
      d.lookup.mockReturnValue(new Promise(() => undefined));
      const result = d.store.checkKey('tester', key.wif);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(result).resolves.toBe('offline');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a valid answer that arrives after a newer check refused the key', async () => {
    const { d, key } = upgrading();
    let answer: (value: Authorities) => void = () => undefined;
    d.lookup.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    const older = d.store.checkKey('tester', key.wif);
    d.lookup.mockResolvedValue(account({}));
    await expect(d.store.checkKey('tester', key.wif)).resolves.toBe('noMatch');
    answer(account({ posting: key }));
    await older;
    await expect(d.store.checkKey('tester', key.wif, true)).resolves.toBe('noMatch');
  });

  it('ignores an answer that arrives after the time limit', async () => {
    vi.useFakeTimers();
    try {
      const { d, key } = upgrading();
      let answer: (value: Authorities) => void = () => undefined;
      d.lookup.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
      const late = d.store.checkKey('tester', key.wif);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(late).resolves.toBe('offline');
      answer(account({ posting: key }));
      await vi.advanceTimersByTimeAsync(0);
      d.lookup.mockResolvedValue(account({}));
      await expect(d.store.checkKey('tester', key.wif, true)).resolves.toBe('noMatch');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the answer of a newer check when an older one times out', async () => {
    vi.useFakeTimers();
    try {
      const { d, key } = upgrading();
      let answer: (value: Authorities) => void = () => undefined;
      d.lookup.mockReturnValueOnce(new Promise(() => undefined));
      const older = d.store.checkKey('tester', key.wif);
      await vi.advanceTimersByTimeAsync(5_000);
      d.lookup.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
      const newer = d.store.checkKey('tester', key.wif);
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(older).resolves.toBe('offline');
      answer(account({ posting: key }));
      await expect(newer).resolves.toBe('posting');
      await d.store.checkKey('tester', key.wif, true);
      expect(d.lookup).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('has a different text for each result', () => {
    const results = [
      'posting',
      'notPosting',
      'noMatch',
      'noAccount',
      'noUsername',
      'offline',
      'noKey',
    ] as const;
    expect(new Set(results.map(result => describeCheck(result, 'tester'))).size).toBe(7);
  });
});

describe('notices', () => {
  it('advises users who had a stored key, once', async () => {
    const { d } = upgrading();
    await d.boot();
    await d.boot();
    await d.boot();
    expect(d.count(MESSAGES.advice)).toBe(1);
  });

  it('says nothing to a new user', async () => {
    const d = device({});
    await d.boot();
    expect(d.notices).toEqual([]);
  });

  it('has a text for every message', () => {
    expect(Object.values(MESSAGES).every(Boolean)).toBe(true);
  });

  it('never puts a key or a stored value in a notice or the console', async () => {
    const { d, key, stored } = upgrading();
    await d.boot();
    d.secrets.set(NAME, newKey().wif);
    await d.boot();
    await d.boot();
    const broken = stored.slice(0, -12);
    const e = device({ password: broken });
    await e.boot();
    const output = JSON.stringify([d.notices, e.notices, logged]);
    const forbidden = [key.wif, stored, broken, ...secretsSeen];
    expect(forbidden.some(value => output.includes(value))).toBe(false);
  });
});

/** Answers a lookup with the posting key of that account. */
function chain(d: ReturnType<typeof device>, keys: Record<string, Key | Key[]>) {
  d.lookup.mockImplementation(async name => {
    if (!keys[name]) return null;
    const posting = [keys[name]].flat();
    return {
      ...account({}),
      posting: { key_auths: posting.map(({ pub }): [string, number] => [pub, 1]) },
    };
  });
}

/** A device where 0.5.x stored a key, and data.json as that version wrote it. */
function from05(data: Partial<KeySettings> = {}, name = OLD_NAME) {
  const key = newKey();
  const d = device({ secretName: name, ...data });
  d.secrets.set(name, key.wif);
  d.local.set(OLD_MARKER, { name, publicKey: key.pub, origin: 1 });
  chain(d, { tester: key });
  return { d, key };
}

/** How 0.5.3 finds the key: ownSecret() of that version, without an old value in data.json. */
function keyFor053(d: ReturnType<typeof device>) {
  const marker = d.local.get(OLD_MARKER) as { name: string } | null | undefined;
  return d.secrets.get(marker?.name ?? d.data.secretName ?? '') ?? null;
}

/** How 0.5.3 stores a key: store() of that version. */
function storeWith053(d: ReturnType<typeof device>, key: Key) {
  const marker = d.local.get(OLD_MARKER) as { name: string; publicKey: string } | null | undefined;
  const current = marker && d.secrets.get(marker.name);
  const own = current && publicKeyFrom(parsePrivateKey(current)) === marker.publicKey;
  let name = own ? marker.name : OLD_NAME;
  for (let i = 2; !own && ![undefined, '', key.wif].includes(d.secrets.get(name)); i++) {
    name = `${OLD_NAME}-${i}`;
  }
  d.secrets.set(name, key.wif);
  d.local.set(OLD_MARKER, { name, publicKey: key.pub, origin: 1 });
  d.data.secretName = name;
}

const add = (name: string) => (settings: ReturnType<typeof withAccounts<KeySettings>>) =>
  addAccount(settings, { name });

/** Two accounts with a key each, entered on this device. */
async function twoAccounts(second = 'second') {
  const d = device({});
  const [a, b] = [newKey(), newKey()];
  chain(d, { tester: a, [second]: b });
  await d.change(add(second));
  await expect(d.store.enterKey(a.wif, 'tester')).resolves.toBe('saved');
  await expect(d.store.enterKey(b.wif, second)).resolves.toBe('saved');
  return { d, a, b };
}

describe('several accounts', () => {
  it('keeps a key for each', async () => {
    const { d, a, b } = await twoAccounts();
    for (let i = 0; i < 2; i++) {
      expect(d.store.getKey('tester') === a.wif).toBe(true);
      expect(d.store.getKey('second') === b.wif).toBe(true);
      expect(d.store.getKey() === a.wif).toBe(true);
      await d.boot();
    }
    expect(d.data).toMatchObject({
      username: 'tester',
      secretName: NAME,
      accounts: [
        { name: 'tester', secretName: NAME },
        { name: 'second', secretName: `${OLD_NAME}-second` },
      ],
    });
    expect(d.notices).toEqual([]);
  });

  it('replaces the key of one account only', async () => {
    const { d, a } = await twoAccounts();
    const next = newKey();
    chain(d, { tester: a, second: next });
    await expect(d.store.enterKey(next.wif, 'second')).resolves.toBe('saved');
    expect(d.secrets.size).toBe(2);
    expect(d.store.getKey('tester') === a.wif).toBe(true);
    expect(d.store.getKey('second') === next.wif).toBe(true);
  });

  it('stores the key of B while a check of A is pending', async () => {
    const d = device({});
    const [a, b] = [newKey(), newKey()];
    chain(d, { tester: a, second: b });
    await d.change(add('second'));
    await d.store.enterKey(a.wif, 'tester');

    let answer: (value: Authorities) => void = () => undefined;
    d.lookup.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    const pending = d.store.checkKey('tester', a.wif);
    await expect(d.store.enterKey(b.wif, 'second')).resolves.toBe('saved');
    answer(account({ posting: a }));
    await expect(pending).resolves.toBe('posting');

    expect(d.store.getKey('tester') === a.wif).toBe(true);
    expect(d.store.getKey('second') === b.wif).toBe(true);
    // Both results count: neither check cancelled the other.
    d.lookup.mockClear();
    await expect(d.store.checkKey('tester', a.wif, true)).resolves.toBe('posting');
    await expect(d.store.checkKey('second', b.wif, true)).resolves.toBe('posting');
    expect(d.lookup).not.toHaveBeenCalled();
  });

  it('does not forget the valid result of A when the key of B is refused', async () => {
    const { d, a, b } = await twoAccounts();
    chain(d, { tester: a, second: newKey() });
    await expect(d.store.checkKey('second', b.wif)).resolves.toBe('noMatch');
    d.lookup.mockClear();
    await expect(d.store.checkKey('tester', a.wif, true)).resolves.toBe('posting');
    expect(d.lookup).not.toHaveBeenCalled();
    await expect(d.store.checkKey('second', a.wif, true)).resolves.toBe('noMatch');
  });

  it('stores the key for its account when the default changes during the check', async () => {
    const { d, b } = await twoAccounts();
    const next = newKey();
    d.lookup.mockImplementation(async () => {
      await d.change(settings => setDefaultAccount(settings, 'second'));
      return account({ posting: next });
    });
    await expect(d.store.enterKey(next.wif, 'tester')).resolves.toBe('saved');
    expect(d.store.getKey('tester') === next.wif).toBe(true);
    expect(d.store.getKey() === b.wif).toBe(true);
    expect(d.data.secretName).toBe(`${OLD_NAME}-second`);
  });

  it.each([
    ['abc.def', 'abc-def'],
    ['abc.def', 'abc--def'],
  ])('tells %s and %s apart', async (dotted, dashed) => {
    const { d, b } = await twoAccounts(dotted);
    const c = newKey();
    await d.change(add(dashed));
    chain(d, { [dotted]: b, [dashed]: c });
    await expect(d.store.enterKey(c.wif, dashed)).resolves.toBe('saved');
    expect(d.store.getKey(dotted) === b.wif).toBe(true);
    expect(d.store.getKey(dashed) === c.wif).toBe(true);
    for (const name of d.secrets.keys()) expect(name).toMatch(/^[a-z0-9-]+$/);
  });

  it('gives two accounts with the same key a secret each', async () => {
    const { d, a } = await twoAccounts();
    chain(d, { tester: a, second: a });
    await d.store.enterKey(a.wif, 'second');
    const next = newKey();
    chain(d, { tester: next, second: a });
    await d.store.enterKey(next.wif, 'tester');
    expect(d.store.getKey('tester') === next.wif).toBe(true);
    expect(d.store.getKey('second') === a.wif).toBe(true);
  });
});

describe('a secret that this device did not store for the account', () => {
  it('is not used because of its name', async () => {
    const d = device({ secretName: NAME });
    const other = newKey();
    d.secrets.set(NAME, other.wif);
    chain(d, { tester: newKey() });
    await d.boot();
    expect(d.store.getKey() === null).toBe(true);
    await expect(d.store.findKey('tester')).resolves.toBeNull();
    expect(d.count(MESSAGES.enterAgain)).toBe(1);
  });

  it('is not used or replaced while Steem cannot be reached', async () => {
    const d = device({ secretName: NAME });
    const other = newKey();
    d.secrets.set(NAME, other.wif);
    d.lookup.mockRejectedValue(new Error('net::ERR'));
    await d.boot();
    expect(d.store.getKey() === null).toBe(true);
    expect(d.secrets.get(NAME) === other.wif).toBe(true);
  });

  it('is used once Steem confirms it, but never overwritten', async () => {
    const d = device({ secretName: NAME });
    const key = newKey();
    d.secrets.set(NAME, key.wif);
    chain(d, { tester: key });
    await expect(d.store.findKey('tester')).resolves.toBe(key.wif);

    const next = newKey();
    chain(d, { tester: next });
    await d.store.enterKey(next.wif, 'tester');
    expect(d.secrets.get(NAME) === key.wif).toBe(true);
    expect(d.store.getKey() === next.wif).toBe(true);
  });

  it('is not overwritten by a new key either', async () => {
    const d = device({});
    const [other, key] = [newKey(), newKey()];
    d.secrets.set(NAME, other.wif);
    chain(d, { tester: key });
    await d.store.enterKey(key.wif);
    expect(d.secrets.get(NAME) === other.wif).toBe(true);
    expect(d.secrets.get(`${NAME}-2`) === key.wif).toBe(true);
  });

  it('is found again after the user pasted a new key into it in Keychain', async () => {
    const { d, b } = await twoAccounts();
    const next = newKey();
    d.secrets.set(NAME, next.wif);
    expect(d.store.getKey('tester') === null).toBe(true);
    chain(d, { tester: next, second: b });
    await expect(d.store.findKey('tester')).resolves.toBe(next.wif);
  });
});

describe('upgrade from 0.5.x', () => {
  it('uses the stored key without a lookup or a notice', async () => {
    const { d, key } = from05();
    d.store.carryOver();
    expect(d.store.getKey() === key.wif).toBe(true);
    await d.boot();
    await d.boot();
    expect(d.store.getKey() === key.wif).toBe(true);
    expect(d.secrets.size).toBe(1);
    expect(d.lookup).not.toHaveBeenCalled();
    expect(d.notices).toEqual([]);
  });

  it('adds a second account next to it', async () => {
    const { d, key } = from05();
    await d.boot();
    const b = newKey();
    chain(d, { tester: key, second: b });
    await d.change(add('second'));
    await d.store.enterKey(b.wif, 'second');
    expect(d.store.getKey('tester') === key.wif).toBe(true);
    expect(d.store.getKey('second') === b.wif).toBe(true);
    expect(d.secrets.get(OLD_NAME) === key.wif).toBe(true);
  });

  it.each([
    ['without a check', false, 2],
    ['after a check', true, 1],
  ])('replaces the carried secret only when the account is confirmed: %s', async (_, check, n) => {
    const { d, key } = from05();
    await d.boot();
    if (check) await d.store.checkKey('tester', key.wif);
    const next = newKey();
    chain(d, { tester: next });
    await d.store.enterKey(next.wif);
    expect(d.store.getKey() === next.wif).toBe(true);
    expect(d.secrets.size).toBe(n);
  });

  it.each([
    ['the same app window', 1000, 1],
    ['an earlier app window', 1, 0],
  ])('keeps origin and replaces of the marker: %s', async (_, origin, left) => {
    const { d, key } = from05();
    const old = newKey();
    d.data.password = encrypted(old.wif);
    d.reloadPlugin();
    d.local.set(OLD_MARKER, { name: OLD_NAME, publicKey: key.pub, origin, replaces: old.pub });
    await d.store.sync();
    expect(d.data.password ? 1 : 0).toBe(left);
    expect(d.count(MESSAGES.differs)).toBe(0);
    await d.boot();
    expect(d.data.password).toBe('');
    expect(d.count(MESSAGES.removed)).toBe(1);
    expect(d.store.getKey() === key.wif).toBe(true);
  });

  it('follows a username that is corrected after the upgrade', async () => {
    const { d, key } = from05({ username: 'testre' });
    await d.boot();
    await d.change(settings => replaceAccount(settings, 'testre', { name: 'tester' }));
    expect(d.store.getKey() === null).toBe(true);
    await expect(d.store.findKey('tester')).resolves.toBe(key.wif);
    await d.boot();
    expect(d.notices).toEqual([]);
  });

  it('waits for a username before it carries the key over', async () => {
    const { d, key } = from05({ username: '' });
    await d.boot();
    await d.change(add('tester'));
    await d.boot();
    expect(d.store.getKey('tester') === key.wif).toBe(true);
  });

  it('has a username but no key', async () => {
    const d = device({});
    await d.boot();
    expect(d.store.getKey() === null).toBe(true);
    expect(d.lookup).not.toHaveBeenCalled();
    expect(d.notices).toEqual([]);
  });

  it('finishes when it was cut off after the secret was written', async () => {
    const { d, key } = upgrading();
    d.secrets.set(NAME, key.wif);
    await d.boot();
    expect(d.secrets.size).toBe(1);
    await d.boot();
    expect(d.data.password).toBe('');
    expect(d.store.getKey() === key.wif).toBe(true);
  });
});

describe('an old value in data.json and several accounts', () => {
  it('keeps the old value for the account it was stored for', async () => {
    const { d, key } = upgrading();
    d.lookup.mockRejectedValue(new Error('net::ERR'));
    await d.boot();
    await d.change(add('second'));
    await d.change(settings => setDefaultAccount(settings, 'second'));
    expect(d.store.getKey('second') === null).toBe(true);
    expect(d.store.getKey('tester') === key.wif).toBe(true);

    const b = newKey();
    chain(d, { tester: key, second: b });
    await d.store.enterKey(b.wif, 'second');
    await d.boot();
    await d.boot();
    expect(d.data.password).toBe('');
    expect(d.data.passwordAccount).toBeUndefined();
    expect(d.store.getKey('tester') === key.wif).toBe(true);
    expect(d.store.getKey('second') === b.wif).toBe(true);
  });

  it('gives it to the first account when there was no username yet', async () => {
    const key = newKey();
    const d = device({ username: '', password: encrypted(key.wif) });
    chain(d, { tester: key });
    await d.boot();
    expect(d.count(MESSAGES.noUsername)).toBe(1);
    await d.change(add('tester'));
    await d.boot();
    expect(d.store.inKeychain('tester')).toBe(true);
    await d.boot();
    expect(d.data.password).toBe('');
    expect(d.store.getKey('tester') === key.wif).toBe(true);
  });

  it('leaves it alone when its account was removed', async () => {
    const { d, stored, key } = upgrading();
    d.lookup.mockRejectedValue(new Error('net::ERR'));
    await d.boot();
    await d.change(add('second'));
    await d.change(settings => removeAccount(settings, 'tester'));
    await d.boot();
    expect(d.data.password === stored).toBe(true);
    expect(d.store.getKey('second') === null).toBe(true);
    await d.change(add('tester'));
    expect(d.store.getKey('tester') === key.wif).toBe(true);
  });
});

it('removes the old value after a restart also when its account was replaced before', async () => {
  const { d, key } = upgrading();
  await d.boot();
  await d.change(settings => replaceAccount(settings, 'tester', { name: 'other' }, true));
  await d.boot();
  expect(d.data.password).toBe('');
  expect(d.store.getKey('tester') === key.wif).toBe(true);
  expect(d.store.getKey('other') === null).toBe(true);
});

describe('removing an account and adding it again', () => {
  it('keeps the key and never overwrites it', async () => {
    const { d, a, b } = await twoAccounts();
    await d.change(settings => removeAccount(settings, 'second'));
    await d.boot();
    expect(d.data.accounts?.map(({ name }) => name)).toEqual(['tester']);

    const next = newKey();
    chain(d, { tester: next, second: b });
    await d.store.enterKey(next.wif, 'tester');
    await d.change(add('second'));
    expect(d.store.getKey('second') === b.wif).toBe(true);
    expect(d.store.getKey('tester') === next.wif).toBe(true);
    expect(a.wif === next.wif).toBe(false);
  });

  it('names the secret, and the accounts that share it', async () => {
    const { d, key } = from05();
    await d.boot();
    chain(d, { tester: key, second: key });
    await d.change(add('second'));
    expect(d.store.secretOf('tester')).toEqual({ name: OLD_NAME, usedBy: [] });
    expect(d.store.secretOf('second')).toBeNull();
    await d.store.findKey('second');
    expect(d.store.secretOf('tester')).toEqual({ name: OLD_NAME, usedBy: ['second'] });
    // The shared secret is left to the other account.
    const next = newKey();
    chain(d, { tester: next, second: key });
    await d.store.enterKey(next.wif, 'tester');
    expect(d.store.getKey('second') === key.wif).toBe(true);
  });
});

describe('an older version is used as well', () => {
  it('finds the key of the default account after going back to 0.5.3', async () => {
    const { d, a, b } = await twoAccounts();
    expect(keyFor053(d) === a.wif).toBe(true);
    await d.change(settings => setDefaultAccount(settings, 'second'));
    expect(d.data).toMatchObject({ username: 'second', secretName: secretNameFor('second') });
    expect(keyFor053(d) === b.wif).toBe(true);
  });

  it('keeps every key when 0.5.3 stores another one, and uses the new one after that', async () => {
    const { d, a, b } = await twoAccounts();
    const next = newKey();
    storeWith053(d, next);
    chain(d, { tester: next, second: b });
    await d.boot();
    expect(d.store.getKey('tester') === next.wif).toBe(true);
    expect(d.store.getKey('second') === b.wif).toBe(true);
    expect([...d.secrets.values()].includes(a.wif)).toBe(true);
  });

  it('does not mix up a key that 0.5.3 stored for another username', async () => {
    const { d, a, b } = await twoAccounts();
    const c = newKey();
    storeWith053(d, c);
    chain(d, { tester: a, second: b, third: c });
    await d.boot();
    expect(d.store.getKey('tester') === a.wif).toBe(true);
    await d.change(add('third'));
    await d.boot();
    expect(d.store.getKey('third') === c.wif).toBe(true);
    expect(d.store.getKey('tester') === a.wif).toBe(true);
  });

  it('keeps the keys when another device changes the username', async () => {
    const { d, a, b } = await twoAccounts();
    d.data.username = 'third';
    await d.boot();
    expect(d.store.getKey() === null).toBe(true);
    expect(d.store.getKey('tester') === a.wif).toBe(true);
    expect(d.store.getKey('second') === b.wif).toBe(true);
    const c = newKey();
    chain(d, { tester: a, second: b, third: c });
    await d.store.enterKey(c.wif);
    expect(d.store.getKey('tester') === a.wif).toBe(true);
    expect(d.data.accounts?.map(({ name }) => name)).toEqual(['tester', 'second', 'third']);
  });

  it('keeps the keys when another device changes secretName', async () => {
    const { d, a, b } = await twoAccounts();
    d.data.secretName = secretNameFor('second');
    await d.boot();
    expect(d.store.getKey('tester') === a.wif).toBe(true);
    expect(d.store.getKey('second') === b.wif).toBe(true);
    expect(d.notices).toEqual([]);
  });
});
