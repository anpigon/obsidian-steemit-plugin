import { request } from 'obsidian';
import { SteemitClient } from '../helpers/steemit-client';

// The obsidian package ships types only, so the runtime parts are stubbed here.
jest.mock('obsidian', () => ({ request: jest.fn() }), { virtual: true });

const respond = (response: object) =>
  jest.mocked(request).mockResolvedValueOnce(JSON.stringify(response));

describe.each([
  ['getAllSubscriptions', () => new SteemitClient().getAllSubscriptions('tester')],
  ['getAccount', () => new SteemitClient().getAccount('tester')],
])('API errors of %s', (_name, call) => {
  it.each([
    ['an object', { jussi_request_id: 'a', trace_id: 'b' }, 'Invalid parameters'],
    ['an empty string', '', 'Invalid parameters'],
    ['missing', undefined, 'Invalid parameters'],
    ['text', 'Account name is too long', 'Account name is too long'],
  ])('are readable when data is %s', async (_kind, data, expected) => {
    respond({ error: { code: -32602, data, message: 'Invalid parameters' } });
    await expect(call()).rejects.toHaveProperty('message', expected);
  });
});

describe('getMyCommunities', () => {
  it('does not offer the communities of another account', async () => {
    respond({ result: [['hive-1', 'First', 'guest', '']] });
    respond({ result: [['hive-2', 'Second', 'guest', '']] });

    await new SteemitClient('cache-first').getMyCommunities();
    const second = await new SteemitClient('cache-second').getMyCommunities();

    expect(second?.map(({ name }) => name)).toEqual(['hive-2']);
  });
});
