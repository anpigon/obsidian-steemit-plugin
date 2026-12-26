import { sha256 } from '@noble/hashes/sha2.js';
import { request, RequestUrlParam } from 'obsidian';

import { publicKeyFrom, SignedTransaction } from '../helpers/steem-crypto';
import { SteemitClient } from '../helpers/steemit-client';
import { RewardType } from '../types';
import golden from './fixtures/dsteem-golden.json';
import { randomWif, toWif } from './helpers/wif';

// The obsidian package ships types only, so the runtime parts are stubbed here.
vi.mock('obsidian', () => ({ request: vi.fn() }));

const mockRequest = vi.mocked(request);
interface RPCBody {
  params: [string, string, SignedTransaction[]];
}
const sentBodies = () =>
  mockRequest.mock.calls.map(
    ([param]) => JSON.parse((param as RequestUrlParam).body as string) as RPCBody,
  );
const reply = (response: unknown) => mockRequest.mockResolvedValueOnce(JSON.stringify(response));
const replyProps = () => reply({ id: '0', result: golden.props });
const accepted = { id: 'stub', block_num: 1, trx_num: 1, expired: false };

const comment = {
  parent_author: '',
  parent_permlink: 'kr',
  author: 'tester',
  permlink: 'p',
  title: 'Title',
  body: 'Body',
  json_metadata: '{}',
};
const publish = () =>
  new SteemitClient('tester', randomWif()).broadcastPost(comment, RewardType.DEFAULT);
const messageOf = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('Expected a failure.');
    },
    (error: Error) => error.message,
  );
const MAY_BE_PUBLISHED = 'may already have been published';

beforeEach(() => {
  mockRequest.mockReset();
});

describe('requests recorded from dsteem 0.11.3', () => {
  const rewards = { DEFAULT: RewardType.DEFAULT, SP: RewardType.SP, DP: RewardType.DP };
  // The fixture shortens the long body.
  const expand = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value).replace('"x*20000"', `"${'x'.repeat(20000)}"`)) as T;

  it('covers all cases', () => {
    expect(golden.cases).toHaveLength(18);
  });

  it.each(golden.cases)('are reproduced: $name', async recorded => {
    const key = sha256(new TextEncoder().encode(recorded.seed));
    const expected = expand(recorded.request);
    const operation = (
      expected.params[2] as unknown as { operations: [string, typeof comment][] }[]
    )[0].operations[0][1];
    replyProps();
    reply({ id: '0', result: accepted });

    const result = await new SteemitClient('tester', toWif(key)).broadcastPost(
      operation,
      rewards[recorded.name.split(' ')[1] as keyof typeof rewards],
    );

    expect(result).toEqual(accepted);
    expect(publicKeyFrom(key)).toBe(recorded.publicKey);
    expect(sentBodies()).toEqual([recorded.propsRequest, expected]);
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://api.steemit.com', method: 'POST' }),
    );
  });
});

describe('publishing failures', () => {
  it('sends nothing with an invalid key', async () => {
    const client = new SteemitClient('tester', 'not a key');
    await expect(client.broadcastPost(comment, RewardType.DEFAULT)).rejects.toThrow(
      'The posting key is invalid.',
    );
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('rejects when the request refuses, without trying again', async () => {
    mockRequest.mockImplementation(() => {
      throw new Error('Tests must not send anything to Steem.');
    });
    await expect(publish()).rejects.toThrow('Tests must not send anything to Steem.');
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('does not say that the post may be published when the first step fails', async () => {
    mockRequest.mockRejectedValueOnce(new Error('Request failed, status 503'));
    expect(await messageOf(publish())).toBe('Request failed, status 503');
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => unknown, string]>([
    [
      'the request fails',
      () => mockRequest.mockRejectedValueOnce(new Error('Request failed, status 503')),
      'Request failed, status 503',
    ],
    ['the reply is not JSON', () => mockRequest.mockResolvedValueOnce('<html>'), 'JSON'],
    ['the reply is empty', () => reply(null), 'could not be understood'],
    ['there is no result', () => reply({ id: '0' }), 'could not be understood'],
    [
      'the error has no stack',
      () => reply({ error: { code: -32603, message: 'Internal Error', data: { trace_id: 'a' } } }),
      'Internal Error',
    ],
  ])('says that the post may be published when %s', async (_kind, fail, original) => {
    replyProps();
    fail();
    const message = await messageOf(publish());
    expect(message).toContain(original);
    expect(message).toContain(MAY_BE_PUBLISHED);
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  it('reads the reason from the stack of an error', async () => {
    replyProps();
    reply({
      error: {
        code: -32000,
        message: 'Assert Exception',
        data: {
          stack: [
            {
              format: '${account} may only post once every ${minutes} minutes. ${missing} ${zero}',
              data: { account: 'tester', minutes: 5, zero: 0, extra: { a: 1 } },
            },
          ],
        },
      },
    });
    expect(await messageOf(publish())).toBe(
      'tester may only post once every 5 minutes. ${missing} ${zero} zero=0 extra={"a":1}',
    );
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['no data', [{ format: 'Failed' }], 'Failed'],
    ['no format', [{}], 'Assert Exception'],
    ['an empty entry', [null], 'Assert Exception'],
  ])('copes with a stack with %s', async (_kind, stack, expected) => {
    replyProps();
    reply({ error: { code: -32000, message: 'Assert Exception', data: { stack } } });
    expect(await messageOf(publish())).toBe(expected);
  });

  it('reports an expired transaction', async () => {
    replyProps();
    reply({ id: '0', result: { ...accepted, expired: true } });
    expect(await messageOf(publish())).toContain('transaction expired');
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });
});

describe('text', () => {
  it('signs and sends lone surrogates as U+FFFD, and keeps pairs and a BOM', async () => {
    const wif = randomWif();
    const send = async (title: string, body: string) => {
      mockRequest.mockClear();
      replyProps();
      reply({ id: '0', result: accepted });
      await new SteemitClient('tester', wif).broadcastPost(
        { ...comment, title, body },
        RewardType.SP,
      );
      const [transaction] = sentBodies()[1].params[2];
      return transaction;
    };

    const sent = await send('a\ud800b\udc00', '\ufeff😀\ud83d');

    expect(sent.operations[0][1]).toMatchObject({
      title: 'a\ufffdb\ufffd',
      body: '\ufeff😀\ufffd',
    });
    expect(sent).toEqual(await send('a\ufffdb\ufffd', '\ufeff😀\ufffd'));
  });

  it('replaces a lone surrogate in a tag before the metadata is encoded', () => {
    const post = { category: '', permlink: 'p', title: 't', body: 'b', tags: 'a\ud800' };
    const { json_metadata, parent_permlink } = new SteemitClient('tester').createCommentOperation(
      post,
    );
    expect(JSON.parse(json_metadata)).toHaveProperty('tags', ['a\ufffd']);
    expect(parent_permlink).toBe('a\ufffd');
  });
});

describe('getPost', () => {
  it('asks condenser_api for the content and returns it', async () => {
    reply({ id: '0', result: comment });
    await expect(new SteemitClient().getPost('tester', 'p')).resolves.toEqual(comment);
    expect(sentBodies()).toEqual([
      {
        id: '0',
        jsonrpc: '2.0',
        method: 'call',
        params: ['condenser_api', 'get_content', ['tester', 'p']],
      },
    ]);
  });

  it('rejects with a readable error', async () => {
    reply({ error: { code: -32602, message: 'Invalid parameters', data: { trace_id: 'a' } } });
    await expect(new SteemitClient().getPost('tester', 'p')).rejects.toThrow('Invalid parameters');
  });
});

describe('beneficiaries in a post', () => {
  const beneficiaries = [
    { account: 'bob', weight: 1000 },
    { account: 'carol', weight: 2550 },
  ];
  const post = { category: 'kr', permlink: 'p', title: 't', body: 'b', tags: 'a' };
  const client = () => new SteemitClient('tester', randomWif());
  const sentOperations = async (send: () => Promise<unknown>) => {
    replyProps();
    reply({ id: '0', result: accepted });
    await send();
    return sentBodies()[1].params[2] as unknown as { operations: unknown[] }[];
  };
  const operationsOf = async (send: () => Promise<unknown>) =>
    (await sentOperations(send))[0].operations as [string, { extensions?: unknown }][];

  it.each([RewardType.DEFAULT, RewardType.SP])(
    'sends comment_options with them for %s rewards',
    async rewardType => {
      const operations = await operationsOf(() =>
        client().publishPost(post, { rewardType, beneficiaries }),
      );
      expect(operations.map(([name]) => name)).toEqual(['comment', 'comment_options']);
      expect(operations[1][1].extensions).toEqual([[0, { beneficiaries }]]);
    },
  );

  it.each<[string, { rewardType: RewardType; beneficiaries?: [] }]>([
    ['no list', { rewardType: RewardType.DEFAULT }],
    ['an empty list', { rewardType: RewardType.DEFAULT, beneficiaries: [] }],
  ])('sends only the comment with %s', async (_case, postOptions) => {
    const operations = await operationsOf(() => client().publishPost(post, postOptions));
    expect(operations.map(([name]) => name)).toEqual(['comment']);
  });

  it('sends none with an update', async () => {
    const existing = { author: 'tester', ...post, json_metadata: '{}', parent_permlink: 'kr' };
    const operations = await operationsOf(() =>
      client().publishPost(post, { rewardType: RewardType.SP, beneficiaries }, existing),
    );
    expect(operations.map(([name]) => name)).toEqual(['comment']);
  });

  it.each<[string, RewardType, typeof beneficiaries]>([
    ['with a declined payout', RewardType.DP, beneficiaries],
    ['that are not sorted', RewardType.DEFAULT, [...beneficiaries].reverse()],
  ])('sends nothing for beneficiaries %s', async (_case, rewardType, list) => {
    replyProps();
    await expect(client().publishPost(post, { rewardType, beneficiaries: list })).rejects.toThrow();
    expect(sentBodies().every(body => !body.params[1].startsWith('broadcast'))).toBe(true);
  });
});
