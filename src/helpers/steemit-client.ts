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
import Encrypt from './encrypt';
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

export class SteemitClient {
  private readonly client: Client;

  constructor(
    private readonly username: string = '',
    private readonly password: string = '',
    private readonly appName: string = 'obsidian-steemit',
  ) {
    this.client = this.initializeClient();
  }

  private initializeClient(): Client {
    return new Client(STEEM_RPC_SERVER_LIST[0]);
  }

  async getMyCommunities() {
    const key = `getMyCommunities`;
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
      const error = json.error;
      throw new Error(error.data ?? error.message);
    }
    const { result } = json;
    return result?.map<MyCommunity>(([name, title, role, context]) => ({
      name,
      title,
      role,
      context,
    }));
  }

  createTags(post: SteemitPost): string[] | undefined {
    return splitTags(post.tags ?? '');
  }

  appendDefaultFooter({ body }: SteemitPost): string {
    if (!body.includes(DEFAULT_FOOTER)) body += `\n\n${DEFAULT_FOOTER}`;
    // 백스페이스 문자(U+0008) 제거
    return body.split('\b').join('');
  }

  decryptPassword(password: string): string {
    try {
      return Encrypt.decryptString(password);
    } catch (err) {
      console.error('Failed to decrypt password', err);
    }
    return password;
  }

  broadcastPost(commentOperation: CommentOperation[1], rewardType: RewardType) {
    const privateKey = this.createPrivateKey(this.password);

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

  createPrivateKey(password: string): PrivateKey {
    const decryptedPassword = this.decryptPassword(password);
    return PrivateKey.fromString(decryptedPassword);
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
