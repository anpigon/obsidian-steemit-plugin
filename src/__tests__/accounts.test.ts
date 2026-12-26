import {
  addAccount,
  isValidName,
  lacksAccounts,
  listedAccounts,
  normalizeName,
  removeAccount,
  replaceAccount,
  setDefaultAccount,
  withAccounts,
} from '../helpers/accounts';

const [A, B, C] = ['alice', 'bob', 'carol'].map(name => ({ name, secretName: `secret-${name}` }));
const names = (accounts: { name: string }[]) => accounts.map(({ name }) => name);
const settings = (data = {}) =>
  withAccounts({
    username: 'alice',
    secretName: A.secretName,
    password: '',
    accounts: [A, B],
    ...data,
  });

describe('account names', () => {
  it('are normalised', () => {
    expect([' Alice ', '@alice', ' @ALICE'].map(normalizeName)).toEqual(Array(3).fill('alice'));
    expect([undefined, null, 5, {}].map(normalizeName)).toEqual(Array(4).fill(''));
  });

  it('follow the rule of the chain', () => {
    const valid = ['abc', 'a-b', 'abc.def', 'abc-def', 'a--b', 'user123', 'a'.repeat(16)];
    const invalid = ['', 'ab', '1abc', 'abc-', 'abc.', 'a.b', 'abc.de', 'a_b', 'a b', '@abc'];
    expect(valid.filter(isValidName)).toEqual(valid);
    expect([...invalid, 'a'.repeat(17), 'Alice', 'abc\n'].filter(isValidName)).toEqual([]);
  });
});

describe('reading data.json', () => {
  it('makes a list from the settings of an older version', () => {
    expect(withAccounts({ username: ' Alice ', secretName: 's', password: '' })).toMatchObject({
      username: 'alice',
      secretName: 's',
      accounts: [{ name: 'alice', secretName: 's' }],
    });
    expect(withAccounts({ username: '', password: 'x' }).accounts).toEqual([]);
  });

  it('gives the same result a second time', () => {
    const once = withAccounts({ username: 'Alice', secretName: 's', password: 'x' }, [B]);
    expect(withAccounts(once, [B])).toEqual(once);
  });

  it('keeps every account when an older version changed the username', () => {
    expect(settings({ username: 'carol' })).toMatchObject({
      username: 'carol',
      // Not the secret of alice, which is still in the file.
      secretName: undefined,
      accounts: [A, B, { name: 'carol' }],
    });
    expect(settings({ username: 'bob' })).toMatchObject({
      username: 'bob',
      secretName: 'secret-bob',
    });
  });

  it('has no default account when an older version cleared the username', () => {
    const cleared = settings({ username: '' });
    expect(cleared.username).toBe('');
    expect(cleared.accounts).toEqual([A, B]);
  });

  it('brings back accounts that an older version dropped', () => {
    const stale = { username: 'alice', secretName: A.secretName, password: '' };
    expect(withAccounts(stale, [A, B]).accounts).toEqual([A, B]);
    expect(lacksAccounts(stale, [A, B])).toBe(true);
    expect(lacksAccounts({ ...stale, accounts: [A] }, [A, B])).toBe(true);
    expect(lacksAccounts({ ...stale, accounts: [A, B] }, [A, B])).toBe(false);
  });

  it('does not bring back an account that was removed on another device', () => {
    const stored = { ...settings(), ...removeAccount(settings(), 'bob') };
    expect(names(withAccounts(stored, [A, B]).accounts)).toEqual(['alice']);
    expect(lacksAccounts(stored, [A, B])).toBe(false);
  });

  it('does not take every letter typed in an older version for an account to keep', () => {
    expect(names(listedAccounts({ ...settings(), accounts: [A], username: 'ali' }))).toEqual([
      'alice',
    ]);
    expect(lacksAccounts({ username: 'ali', password: '', accounts: [A] }, [A])).toBe(false);
  });

  it('needs no list for a new user', () => {
    expect(lacksAccounts({ username: '', password: '' }, [])).toBe(false);
  });

  it('survives a damaged list', () => {
    const accounts = [null, 'x', { name: 5 }, { name: 'BOB' }, { name: 'bob', secretName: 1 }];
    expect(names(settings({ accounts }).accounts)).toEqual(['bob', 'alice']);
    expect(names(settings({ accounts: 'x', removedAccounts: 5 }).accounts)).toEqual(['alice']);
  });
});

describe('changing accounts', () => {
  it('adds an account, which is the default only when there is none', () => {
    const removed = settings({ removedAccounts: ['carol', 'dave'] });
    expect(addAccount(removed, C)).toEqual({ accounts: [A, B, C], removedAccounts: ['dave'] });
    expect(addAccount(settings(), { name: 'bob' })).toEqual({});
    const empty = withAccounts({ username: '', password: '' });
    expect(addAccount(empty, C)).toMatchObject({ username: 'carol', secretName: C.secretName });
  });

  it('keeps username and secretName equal to those of the default account', () => {
    expect(setDefaultAccount(settings(), 'bob')).toMatchObject({
      username: 'bob',
      secretName: B.secretName,
    });
    expect(setDefaultAccount(settings(), 'nobody')).toEqual({});
  });

  it('chooses a new default when the default account is removed', () => {
    const next = { ...settings(), ...removeAccount(settings(), 'alice') };
    expect(next).toMatchObject({ username: 'bob', secretName: B.secretName, accounts: [B] });
    expect({ ...next, ...removeAccount(next, 'bob') }).toMatchObject({
      username: '',
      secretName: undefined,
      accounts: [],
      removedAccounts: ['alice', 'bob'],
    });
    expect(removeAccount(settings(), 'bob')).not.toHaveProperty('username');
  });

  it('remembers whose key an old value is', () => {
    const old = settings({ password: 'x' });
    const next = { ...old, ...setDefaultAccount(old, 'bob') };
    expect(next.passwordAccount).toBe('alice');
    expect(setDefaultAccount(next, 'alice').passwordAccount).toBe('alice');
    expect(removeAccount(old, 'alice').passwordAccount).toBe('alice');
    expect(setDefaultAccount(settings(), 'bob').passwordAccount).toBeUndefined();
  });

  it('replaces the only account', () => {
    const single = settings({ accounts: [A] });
    expect(replaceAccount(single, 'alice', C)).toMatchObject({
      username: 'carol',
      secretName: C.secretName,
      accounts: [C],
      removedAccounts: ['alice'],
    });
    const none = withAccounts({ username: '', password: '' });
    expect(replaceAccount(none, '', C)).toMatchObject({ accounts: [C], removedAccounts: [] });
  });
});
