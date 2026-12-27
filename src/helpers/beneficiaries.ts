import { isValidName } from './accounts';

/** An account that gets a part of the author rewards. A weight of 10000 is 100%. */
export interface Beneficiary {
  account: string;
  weight: number;
}

/** A row as the user typed it. */
export interface BeneficiaryRow {
  account: string;
  percent: string;
}

/** The number that the witness plugin of the chain allows. */
export const MAX_BENEFICIARIES = 8;
export const FULL_WEIGHT = 10000;

/** Sorted the way the chain compares names: byte by byte, not by locale. */
const byAccount = (a: Beneficiary, b: Beneficiary) => (a.account < b.account ? -1 : 1);

/** `12.5` is 1250. Read from the text, so that no floating point number is involved. */
export function parsePercentage(text: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const weight = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return weight >= 1 && weight <= FULL_WEIGHT ? weight : null;
}

export function formatPercent(weight: number) {
  const rest = weight % 100;
  const decimals = rest ? `.${String(rest).padStart(2, '0').replace(/0$/, '')}` : '';
  return `${(weight - rest) / 100}${decimals}%`;
}

/** Returns what to send, sorted, or what is wrong with the rows. */
export function readRows(
  rows: BeneficiaryRow[],
  author: string,
): { beneficiaries: Beneficiary[] } | { error: string } {
  if (rows.length > MAX_BENEFICIARIES) {
    return { error: `There can be at most ${MAX_BENEFICIARIES} beneficiaries.` };
  }
  const beneficiaries: Beneficiary[] = [];
  let total = 0;
  for (const [index, row] of rows.entries()) {
    const label = `Beneficiary ${index + 1}`;
    const account = row.account.trim().replace(/^@/, '').trim();
    if (!account) return { error: `${label}: enter an account name.` };
    if (!isValidName(account)) return { error: `${label}: "${account}" is not an account name.` };
    if (account === author) {
      return { error: `${label}: "${account}" is the author, who gets the rest anyway.` };
    }
    if (beneficiaries.some(other => other.account === account)) {
      return { error: `${label}: "${account}" is listed twice.` };
    }
    const weight = parsePercentage(row.percent);
    if (weight === null) {
      return {
        error: `${label}: enter a percentage from 0.01 to 100, with at most two decimals, such as 12.5.`,
      };
    }
    total += weight;
    beneficiaries.push({ account, weight });
  }
  if (total > FULL_WEIGHT) {
    return { error: `The percentages add up to ${formatPercent(total)}, which is more than 100%.` };
  }
  return { beneficiaries: beneficiaries.sort(byAccount) };
}

/** The whole split, which adds up to 100%: the author's rest and then each beneficiary. */
export function describeSplit(author: string, beneficiaries: Beneficiary[]) {
  const rest = beneficiaries.reduce((left, { weight }) => left - weight, FULL_WEIGHT);
  return [{ account: author, weight: rest }, ...beneficiaries]
    .map(({ account, weight }) => `@${account} ${formatPercent(weight)}`)
    .join(' · ');
}

/** The beneficiaries of a post as the node tells them, or null when that cannot be read. */
export function readBeneficiaries(value: unknown): Beneficiary[] | null {
  if (!Array.isArray(value)) return null;
  const isBeneficiary = (entry: unknown): entry is Beneficiary => {
    const { account, weight } = (entry ?? {}) as Partial<Beneficiary>;
    return typeof account === 'string' && Number.isInteger(weight);
  };
  return value.every(isBeneficiary) ? value : null;
}
