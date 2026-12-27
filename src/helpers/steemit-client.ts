import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { request } from 'obsidian';

import {
  RewardType,
  SteemitJsonMetadata,
  SteemitPost,
  SteemitPostOptions,
  SteemitRPCAllSubscriptions,
  SteemitRPCError,
} from '../types';
import { Beneficiary } from './beneficiaries';
import { getCache, setCache } from './cache';
import { DEFAULT_FOOTER } from './constants';
import { Authorities } from './key-store';
import {
  CommentOperation,
  CommentOptionsOperation,
  Operation,
  parsePrivateKey,
  signDigest,
  SignedTransaction,
  signTransaction,
} from './steem-crypto';
import { postUrl, splitTags } from './utils';

export interface MyCommunity {
  name: string;
  title: string;
  role: string;
  context: string;
}

export interface SteemitContent {
  author: string;
  category: string;
  title: string;
  permlink: string;
  body: string;
  json_metadata: string;
  /** Empty for a post, set for a comment. */
  parent_author?: string;
  parent_permlink?: string;
  /** As the node tells it, see readBeneficiaries. */
  beneficiaries?: unknown;
}

export interface BroadcastResult {
  id: string;
  block_num: number;
  trx_num: number;
  expired: boolean;
}

interface ChainProperties {
  head_block_number: number;
  head_block_id: string;
  time: string;
}

type RPCResponse<T> = SteemitRPCError | { result: T };

const STEEM_RPC_SERVER_LIST = ['https://api.steemit.com'];
const EXPIRE_TIME = 60 * 1000;

const formatValue = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value);

/** The message of a failed chain assertion: its format string, filled in from its data. */
function stackMessage(data: unknown): string | undefined {
  const top = (data as { stack?: { format?: unknown; data?: object }[] } | null | undefined)
    ?.stack?.[0];
  if (typeof top?.format !== 'string') return undefined;

  const values: Record<string, unknown> = { ...top.data };
  const message = top.format.replace(/\$\{([a-z_]+)\}/gi, (match, key: string) => {
    if (!values[key]) return match;
    const value = formatValue(values[key]);
    delete values[key];
    return value;
  });
  const rest = Object.entries(values).map(([key, value]) => `${key}=${formatValue(value)}`);
  return [message, ...rest].join(' ');
}

// `data` is often an object with request ids, which says nothing to the user.
const toError = ({ error: { data, message } }: SteemitRPCError) =>
  new Error(stackMessage(data) || (typeof data === 'string' && data ? data : message));

const mayBePublished = (error: unknown) =>
  new Error(
    `${error instanceof Error ? error.message : String(error)} (The post may already have been published, so check your Steemit blog before trying again.)`,
  );

// The node reads a lone surrogate in the JSON differently from how it is encoded for signing.
// With the `u` flag a surrogate pair is one character, so only lone surrogates match.
const wellFormed = (text: string) => text.replace(/[\uD800-\uDFFF]/gu, '\uFFFD');

const wellFormedComment = (comment: CommentOperation): CommentOperation => ({
  parent_author: wellFormed(comment.parent_author),
  parent_permlink: wellFormed(comment.parent_permlink),
  author: wellFormed(comment.author),
  permlink: wellFormed(comment.permlink),
  title: wellFormed(comment.title),
  body: wellFormed(comment.body),
  json_metadata: wellFormed(comment.json_metadata),
});

export function parseMetadata(json: string): Record<string, unknown> {
  try {
    const metadata = JSON.parse(json) as unknown;
    if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
      return metadata as Record<string, unknown>;
    }
  } catch {
    // Any app can write this field, so it may not be readable.
  }
  return {};
}

const recordAddress = (author: string, permlink: string) => `${author}/${permlink}#`;

/** Whether a record describes the post at this address, and not another one. */
export const isRecordOf = (record: string | undefined, author: string, permlink: string) =>
  !!record?.startsWith(recordAddress(author, permlink));

/** Address of the post that a record describes, or null when it is not a record. */
export function recordUrl(record: unknown) {
  const match = typeof record === 'string' && /^([^/]+)\/([^/#]+)#[0-9a-f]{16}$/.exec(record);
  return match ? postUrl(match[1], match[2]) : null;
}

/** Address and short hash of a post as it is on Steem, to notice later changes. */
export function postRecord(
  post: Pick<SteemitContent, 'author' | 'permlink' | 'title' | 'body' | 'json_metadata'>,
) {
  // Steemit's editor trims the title and the body.
  const text = [post.title.trim(), post.body.trim()].map(wellFormed);
  const content = JSON.stringify([...text, parseMetadata(post.json_metadata).tags ?? []]);
  const hash = bytesToHex(sha256(utf8ToBytes(content))).slice(0, 16);
  return recordAddress(post.author, post.permlink) + hash;
}

const rpcBody = (method: string, params: unknown[]) =>
  JSON.stringify({
    id: '0',
    jsonrpc: '2.0',
    method: 'call',
    params: ['condenser_api', method, params],
  });

export class SteemitClient {
  constructor(
    readonly username: string = '',
    private readonly postingKey: string = '',
    private readonly appName: string = 'obsidian-steemit',
    /** Called right before a post or an image is signed and sent. It stops that by throwing an error. */
    private readonly beforeSending: () => void = () => {},
  ) {}

  /** The only place where anything is sent to Steem. */
  protected send(body: string): Promise<string> {
    return request({ url: STEEM_RPC_SERVER_LIST[0], method: 'POST', body });
  }

  private async call<T>(method: string, params: unknown[]): Promise<T> {
    const json = JSON.parse(await this.send(rpcBody(method, params))) as RPCResponse<T>;
    if ('error' in json) {
      throw toError(json);
    }
    return json.result;
  }

  async getMyCommunities() {
    const key = `getMyCommunities:${this.username}`;
    const cached = getCache<MyCommunity[]>(key);
    if (cached) return cached;

    const communities = await this.getAllSubscriptions(this.username);
    setCache(key, communities);
    return communities;
  }

  // 유저가 가입한 커뮤니티 리스트 조회
  async getAllSubscriptions(account: string) {
    const body = JSON.stringify({
      id: 0,
      jsonrpc: '2.0',
      method: 'bridge.list_all_subscriptions',
      params: { account },
    });
    const response = await this.send(body);
    const json = JSON.parse(response) as SteemitRPCError | SteemitRPCAllSubscriptions;
    if ('error' in json) {
      throw toError(json);
    }
    const { result } = json;
    return result?.map<MyCommunity>(([name, title, role, context]) => ({
      name,
      title,
      role,
      context,
    }));
  }

  /** Public data of an account. Only the username is sent. */
  async getAccount(username: string): Promise<Authorities | null> {
    const response = await this.send(
      JSON.stringify({
        id: 0,
        jsonrpc: '2.0',
        method: 'condenser_api.get_accounts',
        params: [[username]],
      }),
    );
    const json = JSON.parse(response) as SteemitRPCError | { result: Authorities[] };
    if ('error' in json) {
      throw toError(json);
    }
    return json.result[0] ?? null;
  }

  createTags(post: SteemitPost): string[] | undefined {
    return splitTags(post.tags ?? '');
  }

  appendDefaultFooter({ body }: SteemitPost): string {
    if (!body.includes(DEFAULT_FOOTER)) body += `\n\n${DEFAULT_FOOTER}`;
    // 백스페이스 문자(U+0008) 제거
    return body.split('\b').join('');
  }

  /** The signature that the image host asks for. It belongs to these bytes only. */
  signImage(bytes: Uint8Array): string {
    this.beforeSending();
    const digest = sha256(concatBytes(utf8ToBytes('ImageSigningChallenge'), bytes));
    return signDigest(digest, parsePrivateKey(this.postingKey));
  }

  /** Signs the post and sends it once. A failure is never retried. */
  async broadcastPost(
    commentOperation: CommentOperation,
    rewardType: RewardType,
    /** Sorted by account. The signer refuses any other order. */
    beneficiaries: Beneficiary[] = [],
  ): Promise<BroadcastResult> {
    if (beneficiaries.length && rewardType === RewardType.DP) {
      throw new Error('A post that declines its payout cannot have beneficiaries.');
    }
    const privateKey = parsePrivateKey(this.postingKey);

    const comment = wellFormedComment(commentOperation);
    const operations: Operation[] = [['comment', comment]];
    if ([RewardType.DP, RewardType.SP].includes(rewardType) || beneficiaries.length) {
      const options = this.createCommentOptions(comment, rewardType, beneficiaries);
      operations.push(['comment_options', options]);
    }

    const props = await this.call<ChainProperties>('get_dynamic_global_properties', []);
    const blockId = hexToBytes(props.head_block_id);
    // The settings may have changed while the node was answering.
    this.beforeSending();
    const transaction = signTransaction(
      {
        expiration: new Date(Date.parse(`${props.time}Z`) + EXPIRE_TIME).toISOString().slice(0, -5),
        extensions: [],
        operations,
        ref_block_num: props.head_block_number & 0xffff,
        ref_block_prefix: new DataView(blockId.buffer).getUint32(4, true),
      },
      privateKey,
    );

    return this.broadcastTransaction(transaction);
  }

  private async broadcastTransaction(transaction: SignedTransaction): Promise<BroadcastResult> {
    const body = rpcBody('broadcast_transaction_synchronous', [transaction]);

    // Unless the node says why it refused, the transaction may have reached the chain.
    let json: Partial<SteemitRPCError> & { result?: BroadcastResult };
    try {
      json = (JSON.parse(await this.send(body)) ?? {}) as typeof json;
    } catch (error) {
      throw mayBePublished(error);
    }

    if (json.error) {
      const error = toError(json as SteemitRPCError);
      const { data } = json.error;
      throw (data as { stack?: unknown[] } | undefined)?.stack?.length
        ? error
        : mayBePublished(error);
    }
    if (json.result?.expired === true) {
      throw new Error(
        'The transaction expired. Check your Steemit blog before trying to publish again.',
      );
    }
    if (!json.result?.id) {
      throw mayBePublished(new Error('The reply of the Steem node could not be understood.'));
    }
    return json.result;
  }

  async getPost(username: string, permlink: string): Promise<SteemitContent> {
    return this.call<SteemitContent>('get_content', [username, permlink]);
  }

  /**
   * Up to 100 posts of an account, newest first, without reposts and comments. The first one is the
   * post of `startPermlink`, when given.
   */
  getPostsByAuthor(author: string, startPermlink = ''): Promise<SteemitContent[]> {
    // The node ignores the date, which is the third parameter.
    return this.call('get_discussions_by_author_before_date', [author, startPermlink, '', 100]);
  }

  /** The user's own post or comment with this permlink, or null when there is none. */
  async findPost(permlink: string): Promise<SteemitContent | null> {
    const post = await this.getPost(this.username, permlink);
    // The API answers with empty fields, not an error, when there is no such post.
    if (post?.author === '') return null;
    const texts = [post?.title, post?.body, post?.json_metadata, post?.category] as unknown[];
    if (
      post?.author !== this.username ||
      post.permlink !== permlink ||
      !texts.every(text => typeof text === 'string')
    ) {
      throw new Error('The reply of the Steem node could not be understood.');
    }
    return post;
  }

  /** Pass the existing post to update it. */
  publishPost(
    post: SteemitPost,
    { rewardType, beneficiaries }: SteemitPostOptions,
    existing?: SteemitContent,
  ) {
    const commentOperation = this.createCommentOperation(post, existing);
    // The chain refuses the whole edit when comment_options would raise a limit, or lower the
    // payout of a post with votes. Without them the post keeps the options it has.
    return existing
      ? this.broadcastPost(commentOperation, RewardType.DEFAULT)
      : this.broadcastPost(commentOperation, rewardType, beneficiaries);
  }

  /** Exactly what is sent for a post. The preview shows it, too. */
  createCommentOperation(post: SteemitPost, existing?: SteemitContent): CommentOperation {
    const jsonMetadata: SteemitJsonMetadata = {
      // An edit replaces all metadata, so fields set by other apps are sent again.
      ...parseMetadata(existing?.json_metadata ?? ''),
      format: 'markdown',
      app: this.appName,
      // Cleaned here, because JSON.stringify escapes a lone surrogate.
      tags: this.createTags(post)?.map(wellFormed),
    };

    return wellFormedComment({
      parent_author: '', // Leave parent author empty
      // Main tag. The chain does not let an edit change it.
      parent_permlink:
        existing?.parent_permlink ||
        existing?.category ||
        post.category ||
        jsonMetadata.tags?.[0] ||
        'steemit',
      author: this.username, // Author
      permlink: post.permlink, // Permlink
      title: post.title, // Title
      body: this.appendDefaultFooter(post), // Body
      json_metadata: JSON.stringify(jsonMetadata), // Json Meta
    });
  }

  createCommentOptions(
    data: CommentOperation,
    rewardType: RewardType,
    beneficiaries: Beneficiary[] = [],
  ): CommentOptionsOperation {
    const commentOptions: CommentOptionsOperation = {
      author: data.author,
      permlink: data.permlink,
      max_accepted_payout: '1000000.000 SBD',
      percent_steem_dollars: 10000,
      allow_votes: true,
      allow_curation_rewards: true,
      extensions: beneficiaries.length ? [[0, { beneficiaries }]] : [],
    };

    if (rewardType === RewardType.DP) {
      // decline payout
      commentOptions.max_accepted_payout = '0.000 SBD';
      commentOptions.percent_steem_dollars = 0;
    } else if (rewardType === RewardType.SP) {
      // 100% steem power payout
      commentOptions.percent_steem_dollars = 0;
    }

    return commentOptions;
  }
}
