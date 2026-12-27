import { FrontMatterCache } from 'obsidian';
import type { AccountSettings } from './helpers/accounts';
import type { Beneficiary } from './helpers/beneficiaries';
import type { PostImages } from './helpers/images';

export interface SteemitFrontMatter extends FrontMatterCache {
  title?: string;
  permlink?: string;
  url?: string;
  tags?: string[];
  tag?: string[];
  category?: string;
  /** What was last published from the note, see postRecord. */
  'steemit-record'?: string;
}

export enum RewardType {
  DP = '0%',
  SP = '100%',
  DEFAULT = '50%',
}

export interface SteemitPluginSettings extends AccountSettings {
  category: string;
  keyNoticeShown?: boolean;
  appName: string;
  rewardType: RewardType;
  tags: string;
}

export interface SteemitJsonMetadata {
  app: string;
  format: string;
  tags?: string[];
  canonical_url?: string;
  image?: string[];
}

export interface SteemitPost {
  category: string;
  permlink: string;
  title: string;
  body: string;
  tags: string;
}

export interface SteemitPostOptions {
  rewardType: RewardType;
  /** Sorted by account. Left out when there are none, and for an update. */
  beneficiaries?: Beneficiary[];
  /** The images to upload first. Left out when there are none, or when the user does not want it. */
  images?: PostImages & {
    /** Looks up again whether the post and the note are still what the user has agreed to. */
    isCurrent: () => Promise<boolean>;
  };
  // appName: string;
}

export interface SteemitRPCError {
  id: number;
  jsonrpc: string;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface SteemitRPCCommunities {
  id: number;
  jsonrpc: string;
  result: {
    id: number;
    name: string;
    title: string;
    about: string;
    lang: string;
    type_id: number;
    is_nsfw: boolean;
    subscribers: number;
    sum_pending: number;
    num_pending: number;
    num_authors: number;
    created_at: string;
    avatar_url: string;
    context: {
      subscribed: boolean;
      role: string;
      title: string;
    };
    admins: string[];
  }[];
}

export interface SteemitRPCAllSubscriptions {
  id: number;
  jsonrpc: string;
  result: [name: string, title: string, role: string, context: string][];
}
