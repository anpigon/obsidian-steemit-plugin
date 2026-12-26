export interface Account {
  name: string;
  /** Name of the secret on the device that stored the key last. Other devices may use another. */
  secretName?: string;
}

export interface AccountSettings {
  /** The default account. Older versions know only this one and its `secretName`. */
  username: string;
  secretName?: string;
  accounts?: Account[];
  /** Accounts that the user removed, so that no device brings them back. */
  removedAccounts?: string[];
  /** 0.4.x stored a key here. Emptied once it is confirmed to be in the Keychain. */
  password: string;
  /** Whose key `password` is, once another account became the default. */
  passwordAccount?: string;
}

export function normalizeName(input: unknown) {
  return typeof input === 'string' ? input.trim().replace(/^@/, '').trim().toLowerCase() : '';
}

/** The rule of the chain: is_valid_account_name in steem/libraries/protocol/authority.cpp. */
export function isValidName(name: string) {
  return name.length <= 16 && name.split('.').every(part => /^[a-z][a-z0-9-]+[a-z0-9]$/.test(part));
}

/** The accounts of data.json, and those that this device knows and nobody removed. */
export function listedAccounts(stored: Partial<AccountSettings>, known: Account[] = []) {
  const removed = Array.isArray(stored.removedAccounts) ? stored.removedAccounts : [];
  const accounts: Account[] = [];
  for (const account of [
    ...(Array.isArray(stored.accounts) ? stored.accounts : []),
    ...known.filter(({ name }) => !removed.includes(name)),
  ]) {
    const name = normalizeName(account?.name);
    if (!name || accounts.some(other => other.name === name)) continue;
    const secretName = typeof account.secretName === 'string' ? account.secretName : undefined;
    accounts.push({ ...account, name, secretName });
  }
  return accounts;
}

/**
 * Completes settings that an older version may have written. It knows only `username`, so that is
 * always the default account, and is added to the list when it is not there.
 */
export function withAccounts<T extends AccountSettings>(stored: T, known: Account[] = []) {
  const accounts = listedAccounts(stored, known);
  const username = normalizeName(stored.username);
  if (!username) return { ...stored, username, accounts };

  let account = accounts.find(({ name }) => name === username);
  if (!account) accounts.push((account = { name: username }));
  // After an older version changed the username, this is still the secret of the account before it.
  const isFree = !accounts.some(({ secretName }) => secretName === stored.secretName);
  if (!account.secretName && isFree) account.secretName = stored.secretName;
  return { ...stored, username, accounts, secretName: account.secretName };
}

/** The names of the accounts that the user can publish from. */
export function accountNames(settings: AccountSettings | undefined) {
  return settings ? withAccounts(settings).accounts.map(({ name }) => name) : [];
}

/** Whether data.json lacks accounts, because an older version wrote it. */
export function lacksAccounts(stored: AccountSettings, known: Account[]) {
  if (!Array.isArray(stored.accounts)) return withAccounts(stored, known).accounts.length > 0;
  return listedAccounts(stored, known).length > listedAccounts(stored).length;
}

type Settings = AccountSettings & { accounts: Account[] };

function without(names: string[] | undefined, name: string) {
  return (names ?? []).filter(other => other !== name);
}

export function setDefaultAccount(settings: Settings, name: string): Partial<AccountSettings> {
  const account = settings.accounts.find(other => other.name === name);
  if (!account) return {};
  return {
    username: name,
    secretName: account.secretName,
    passwordAccount: settings.password
      ? settings.passwordAccount || settings.username || undefined
      : undefined,
  };
}

export function addAccount(settings: Settings, account: Account): Partial<AccountSettings> {
  if (settings.accounts.some(({ name }) => name === account.name)) return {};
  const accounts = [...settings.accounts, account];
  return {
    accounts,
    removedAccounts: without(settings.removedAccounts, account.name),
    ...(!settings.username && setDefaultAccount({ ...settings, accounts }, account.name)),
  };
}

/**
 * Whose key `password` is after `name` is gone and nobody else was the default. It goes to the next
 * account, because the name may have been wrong, unless `name` has its key in the Keychain.
 */
function oldValueOwner(settings: Settings, name: string, inKeychain: boolean) {
  const { password, passwordAccount } = settings;
  if (!password || !name || (passwordAccount && passwordAccount !== name)) return passwordAccount;
  return inKeychain ? name : undefined;
}

export function removeAccount(
  settings: Settings,
  name: string,
  inKeychain = false,
): Partial<AccountSettings> {
  const accounts = settings.accounts.filter(other => other.name !== name);
  const patch = { accounts, removedAccounts: [...without(settings.removedAccounts, name), name] };
  if (settings.username !== name) return patch;
  if (accounts.length) return { ...patch, ...setDefaultAccount(settings, accounts[0].name) };
  const passwordAccount = oldValueOwner(settings, name, inKeychain);
  return { ...patch, username: '', secretName: undefined, passwordAccount };
}

/** Changes the username of the only account. */
export function replaceAccount(
  settings: Settings,
  from: string,
  account: Account,
  inKeychain = false,
) {
  const others = settings.accounts.filter(({ name }) => name !== from && name !== account.name);
  const removed = without(without(settings.removedAccounts, from), account.name);
  return {
    accounts: [account, ...others],
    removedAccounts: from ? [...removed, from] : removed,
    username: account.name,
    secretName: account.secretName,
    passwordAccount: oldValueOwner(settings, from, inKeychain),
  };
}
