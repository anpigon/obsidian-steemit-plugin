import { Client } from 'dsteem/lib/client';
import { PrivateKey } from 'dsteem/lib/crypto';
import { request } from 'obsidian';

import { CommentOperation, CommentOptionsOperation } from 'dsteem/lib/steem/operation';
import {
  RewardType,
  SteemitJsonMetadata,
  SteemitPost,
  SteemitPostOptions,
  SteemitRPCAllSubscriptions,
  SteemitRPCError,
} from '../types';
import { getCache, setCache } from './cache';
import { DEFAULT_FOOTER } from './constants';
import { Authorities } from './key-store';
import { splitTags } from './utils';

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
}

const STEEM_RPC_SERVER_LIST = ['https://api.steemit.com'];

// `data` is often an object with request ids, which says nothing to the user.
const toError = ({ error: { data, message } }: SteemitRPCError) =>
  new Error(typeof data === 'string' && data ? data : message);

export class SteemitClient {
  private readonly client: Client;

  constructor(
    private readonly username: string = '',
    private readonly postingKey: string = '',
    private readonly appName: string = 'obsidian-steemit',
  ) {
    this.client = this.initializeClient();
  }

  private initializeClient(): Client {
    return new Client(STEEM_RPC_SERVER_LIST[0]);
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
    const response = await request({
      url: this.client.address,
      method: 'POST',
      body,
    });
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
    const response = await request({
      url: this.client.address,
      method: 'POST',
      body: JSON.stringify({
        id: 0,
        jsonrpc: '2.0',
        method: 'condenser_api.get_accounts',
        params: [[username]],
      }),
    });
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

  broadcastPost(commentOperation: CommentOperation[1], rewardType: RewardType) {
    const privateKey = this.createPrivateKey(this.postingKey);

    if ([RewardType.DP, RewardType.SP].includes(rewardType)) {
      const commentOptionsOperation = this.createCommentOptions(commentOperation, rewardType);
      return this.client.broadcast.commentWithOptions(
        commentOperation,
        commentOptionsOperation,
        privateKey,
      );
    }

    return this.client.broadcast.comment(commentOperation, privateKey);
  }

  async getPost(username: string, permlink: string): Promise<SteemitContent> {
    return (await this.client.database.call('get_content', [username, permlink])) as SteemitContent;
  }

  publishPost(post: SteemitPost, { rewardType }: SteemitPostOptions) {
    const commentOperation = this.createCommentOperation(post);
    return this.broadcastPost(commentOperation, rewardType);
  }

  createCommentOperation(post: SteemitPost): CommentOperation[1] {
    const jsonMetadata: SteemitJsonMetadata = {
      format: 'markdown',
      app: this.appName,
      tags: this.createTags(post),
    };

    return {
      parent_author: '', // Leave parent author empty
      parent_permlink: post.category || jsonMetadata.tags?.[0] || 'steemit', // Main tag
      author: this.username, // Author
      permlink: post.permlink, // Permlink
      title: post.title, // Title
      body: this.appendDefaultFooter(post), // Body
      json_metadata: JSON.stringify(jsonMetadata), // Json Meta
    };
  }

  createPrivateKey(wif: string): PrivateKey {
    try {
      return PrivateKey.fromString(wif);
    } catch {
      // The library's own error can carry parts of the key.
      throw new Error('The posting key is invalid.');
    }
  }

  createCommentOptions(
    data: CommentOperation[1],
    rewardType: RewardType,
  ): CommentOptionsOperation[1] {
    const commentOptions: CommentOptionsOperation[1] = {
      author: data.author,
      permlink: data.permlink,
      max_accepted_payout: '1000000.000 SBD',
      percent_steem_dollars: 10000,
      allow_votes: true,
      allow_curation_rewards: true,
      extensions: [],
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
