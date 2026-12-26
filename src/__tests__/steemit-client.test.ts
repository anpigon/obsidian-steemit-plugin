import { request, RequestUrlParam } from 'obsidian';
import { SignedTransaction } from '../helpers/steem-crypto';
import { isRecordOf, postRecord, SteemitClient } from '../helpers/steemit-client';
import { RewardType } from '../types';
import { randomWif } from './helpers/wif';

// The obsidian package ships types only, so the runtime parts are stubbed here.
vi.mock('obsidian', () => ({ request: vi.fn() }));

const respond = (response: object) =>
  vi.mocked(request).mockResolvedValueOnce(JSON.stringify(response));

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

const existing = {
  author: 'tester',
  permlink: 'p',
  category: 'hive-9',
  parent_author: '',
  parent_permlink: 'hive-9',
  title: 'Old title',
  body: 'Old body',
  json_metadata: '{"app":"steemit/0.2","format":"html","tags":["old"],"image":["i"],"x":{"y":1}}',
};
const post = { category: 'kr', permlink: 'p', title: 't', body: 'b', tags: 'a b' };

describe('findPost', () => {
  const find = () => new SteemitClient('tester').findPost('p');

  it('returns the post', async () => {
    respond({ result: existing });
    expect(await find()).toEqual(existing);
  });

  it('returns null for the empty fields of a missing post', async () => {
    respond({ result: { author: '', permlink: '', body: '' } });
    expect(await find()).toBeNull();
  });

  it.each([
    ['null', { result: null }],
    ['nothing', {}],
    ['another post', { result: { ...existing, permlink: 'q' } }],
    ['an error', { error: { code: 1, message: 'busy' } }],
    ['a post without a title', { result: { ...existing, title: undefined } }],
    ['a post without a body', { result: { ...existing, body: null } }],
    ['a post without metadata', { result: { ...existing, json_metadata: undefined } }],
    ['a post with parsed metadata', { result: { ...existing, json_metadata: {} } }],
    ['a post without a category', { result: { ...existing, category: undefined } }],
  ])('fails, instead of reporting no post, when the reply is %s', async (_case, reply) => {
    respond(reply);
    await expect(find()).rejects.toThrow();
  });
});

describe('an update', () => {
  const operationOf = (json_metadata = existing.json_metadata) =>
    new SteemitClient('tester').createCommentOperation(post, { ...existing, json_metadata });

  it('keeps the category and the metadata of other apps', () => {
    const operation = operationOf();
    expect(operation.parent_permlink).toBe('hive-9');
    expect(JSON.parse(operation.json_metadata)).toEqual({
      app: 'obsidian-steemit',
      format: 'markdown',
      tags: ['a', 'b'],
      image: ['i'],
      x: { y: 1 },
    });
  });

  it.each(['', 'not json', 'null', '[1]', '"text"'])('replaces unreadable metadata %j', json => {
    expect(operationOf(json).json_metadata).toBe(
      new SteemitClient('tester').createCommentOperation(post).json_metadata,
    );
  });

  it.each([
    ['leaves the rewards of an existing post alone', existing, ['comment']],
    ['sets the rewards of a new post', undefined, ['comment', 'comment_options']],
  ])('%s', async (_case, target, expected) => {
    vi.mocked(request).mockReset();
    const props = {
      head_block_number: 1,
      head_block_id: '00'.repeat(20),
      time: '2026-01-01T00:00:00',
    };
    respond({ result: props });
    respond({ result: { id: 'stub', expired: false } });
    await new SteemitClient('tester', randomWif()).publishPost(
      post,
      { rewardType: RewardType.DP },
      target,
    );
    const broadcast = vi.mocked(request).mock.calls[1][0] as RequestUrlParam;
    const { params } = JSON.parse(broadcast.body as string) as {
      params: [string, string, SignedTransaction[]];
    };
    expect(params[2][0].operations.map(([name]) => name)).toEqual(expected);
  });
});

describe('postRecord', () => {
  const record = postRecord(existing);

  it('belongs to one address', () => {
    expect(record).toMatch(/^tester\/p#[0-9a-f]{16}$/);
    expect(isRecordOf(record, 'tester', 'p')).toBe(true);
    expect(isRecordOf(record, 'tester', 'p2')).toBe(false);
    expect(isRecordOf(record, 'other', 'p')).toBe(false);
    expect(isRecordOf(undefined, 'tester', 'p')).toBe(false);
  });

  it.each([
    ['space around the text', { title: 'Old title ', body: '\nOld body\n' }],
    ['metadata of other apps', { json_metadata: '{"tags":["old"]}' }],
  ])('ignores %s', (_case, change) => {
    expect(postRecord({ ...existing, ...change })).toBe(record);
  });

  it.each([{ title: 'New' }, { body: 'New' }, { json_metadata: '{"tags":["new"]}' }])(
    'changes with %j',
    change => {
      expect(postRecord({ ...existing, ...change })).not.toBe(record);
    },
  );

  it('is the same for a lone surrogate and for what the chain stores instead', () => {
    expect(postRecord({ ...existing, body: 'a\uD800' })).toBe(
      postRecord({ ...existing, body: 'a\uFFFD' }),
    );
  });
});
