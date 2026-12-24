import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { MarkdownView, request, RequestUrlParam, TFile } from 'obsidian';
import { Publisher } from '../helpers/publisher';
import { parsePrivateKey, SignedTransaction, transactionDigest } from '../helpers/steem-crypto';
import { SteemitClient } from '../helpers/steemit-client';
import SteemitPlugin from '../main';
import { RewardType } from '../types';
import { randomWif } from './helpers/wif';

const mockNotice = jest.fn();

// The obsidian package ships types only, so the runtime parts are stubbed here.
jest.mock(
  'obsidian',
  () => ({
    Plugin: class {
      manifest = { id: 'obsidian-steemit', version: 'test' };
    },
    PluginSettingTab: class {},
    Modal: class {},
    Setting: class {},
    MarkdownView: class {},
    Notice: class {
      constructor(message: string) {
        mockNotice(message);
      }
    },
    stringifyYaml: (value: unknown) => `${JSON.stringify(value)}\n`,
    getLinkpath: (path: string) => path,
    request: jest.fn(),
  }),
  { virtual: true },
);

const post = {
  author: 'author',
  category: 'kr',
  title: 'Title',
  permlink: 'my-post',
  body: 'Imported body',
  json_metadata: '{"tags":["kr"]}',
};
const missingPost = {
  author: '',
  category: '',
  title: '',
  permlink: '',
  body: '',
  json_metadata: '',
};

async function importFrom(url: string, response: typeof post) {
  const getPost = jest.spyOn(SteemitClient.prototype, 'getPost').mockResolvedValue(response);
  const original = `---\nurl: ${url}\n---\nMy note`;
  const setValue = jest.fn();
  const view = {
    file: {} as TFile,
    getMode: () => 'source',
    editor: { getValue: () => original, setValue },
  };
  const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
  Object.assign(plugin, {
    app: { metadataCache: { getFileCache: () => ({ frontmatter: { url } }) } },
  });
  await plugin.scrapSteemit(view as unknown as MarkdownView, view.file);
  return { getPost, setValue };
}

describe('Import from URL', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockNotice.mockClear();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each(['https://steemit.com/kr/@author/my-post', 'https://steemit.com/@author/my-post'])(
    'imports %s',
    async url => {
      const { getPost, setValue } = await importFrom(url, post);
      expect(getPost).toHaveBeenCalledWith('author', 'my-post');
      expect(setValue).toHaveBeenCalledWith(expect.stringContaining('Imported body'));
    },
  );

  it('leaves the note unchanged when the post does not exist', async () => {
    const { setValue } = await importFrom('https://steemit.com/@author/nothing', missingPost);
    expect(setValue).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Post not found'));
  });

  it('leaves the note unchanged when the URL cannot be read', async () => {
    const { getPost, setValue } = await importFrom('https://steemit.com/author', post);
    expect(getPost).not.toHaveBeenCalled();
    expect(setValue).not.toHaveBeenCalled();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Could not read'));
  });
});

describe('Publishing', () => {
  it('signs with the key from the Keychain, not with anything in data.json', async () => {
    const key = randomWif();
    const note = { category: 'kr', permlink: 'p', title: 't', body: 'b', tags: '' };
    jest.spyOn(Publisher.prototype, 'generate').mockResolvedValue(note);
    const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
    Object.assign(plugin, {
      app: {
        secretStorage: { getSecret: () => key, setSecret: jest.fn() },
        loadLocalStorage: () => null,
      },
      settings: { username: 'tester', password: '', secretName: 'steemit-posting-key' },
    });

    await plugin.publishSteemit({} as TFile);
    // Nothing is sent: `request` is a mock, which answers in place of the node.
    const props = {
      head_block_number: 1,
      head_block_id: '00'.repeat(20),
      time: '2026-01-01T00:00:00',
    };
    jest
      .mocked(request)
      .mockReset()
      .mockResolvedValueOnce(JSON.stringify({ result: props }))
      .mockResolvedValueOnce(JSON.stringify({ result: { id: 'stub', expired: false } }));
    await plugin.client?.publishPost(note, { rewardType: RewardType.DEFAULT });

    const [, broadcast] = jest.mocked(request).mock.calls;
    const { params } = JSON.parse((broadcast?.[0] as RequestUrlParam).body as string) as {
      params: [string, string, SignedTransaction[]];
    };
    const { signatures, ...transaction } = params[2][0];
    const compact = hexToBytes(signatures[0]);
    // The header byte is the recovery number plus 31.
    compact[0] -= 31;
    const recovered = secp256k1.recoverPublicKey(compact, transactionDigest(transaction), {
      prehash: false,
    });
    // The public key of the key in the Keychain.
    expect(recovered).toEqual(secp256k1.getPublicKey(parsePrivateKey(key)));
  });
});
