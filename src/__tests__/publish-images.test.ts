import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  MarkdownPostProcessorContext,
  MarkdownRenderer,
  MarkdownView,
  request,
  requestUrl,
  RequestUrlParam,
  TFile,
} from 'obsidian';
import { ImageUrls } from '../helpers/image-upload';
import { publicKeyOf } from '../helpers/key-store';
import { Publisher } from '../helpers/publisher';
import { takePost } from '../helpers/render-post';
import { CommentOperation, parsePrivateKey, SignedTransaction } from '../helpers/steem-crypto';
import SteemitPlugin from '../main';
import { PreviewModal } from '../ui/preview_modal';
import { SubmitConfirmModal } from '../ui/submit_confirm_modal';
import { addObsidianDom } from './helpers/dom';
import { GPS, located, pngOf, types } from './helpers/images';
import { randomWif } from './helpers/wif';

const mockNotice = vi.hoisted(() => vi.fn());

vi.mock('obsidian', async () => ({
  ...(await import('./helpers/obsidian-ui')).obsidianUi(mockNotice),
  Plugin: class {
    manifest = { id: 'obsidian-steemit', version: 'test' };
  },
  PluginSettingTab: class {},
  MarkdownView: class {
    constructor(
      readonly file: object,
      readonly getViewData: () => string,
    ) {}
  },
  getLinkpath: (path: string) => path,
}));

addObsidianDom();

const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise(resolve => setTimeout(resolve));
};
const names = ['tester', 'second'];
/** A PNG file for each text, and an SVG file as it is. */
const bytesOf = (content: string | Uint8Array) => {
  if (typeof content !== 'string') return content.slice();
  return content.startsWith('<') ? utf8ToBytes(content) : pngOf(content);
};

/** The plugin with a vault. `request` and `requestUrl` answer, so nothing leaves the test. */
async function setup(body: string, files: Record<string, string | Uint8Array> = {}) {
  const keys = Object.fromEntries(names.map(name => [name, randomWif()]));
  const secrets = new Map(names.map(name => [`key-${name}`, keys[name]]));
  const markers = Object.fromEntries(
    names.map(name => [
      name,
      { name: `key-${name}`, publicKey: publicKeyOf(keys[name]), origin: 1 },
    ]),
  );
  const local = new Map<string, unknown>([['steemit-key-markers', markers]]);
  const frontMatter: Record<string, unknown> = { permlink: 'p', tags: 'a' };
  const vault = new Map(
    Object.entries(files).map(([path, content]) => [
      path,
      { path, extension: path.split('.').pop(), content } as unknown as TFile & {
        content: string | Uint8Array;
      },
    ]),
  );
  /** The open editors. */
  const views: MarkdownView[] = [];
  let data: object = { username: 'tester', password: '', accounts: names.map(name => ({ name })) };
  const plugin = new (SteemitPlugin as unknown as new () => SteemitPlugin)();
  Object.assign(plugin, {
    app: {
      secretStorage: {
        getSecret: (id: string) => secrets.get(id) ?? null,
        setSecret: (id: string, value: string) => secrets.set(id, value),
      },
      loadLocalStorage: (id: string) => local.get(id) ?? null,
      saveLocalStorage: (id: string, value: unknown) => local.set(id, value),
      workspace: { getLeavesOfType: () => views.map(view => ({ view })) },
      vault: {
        read: async () => {
          if (body === 'deleted') throw new Error('ENOENT');
          return body;
        },
        getMarkdownFiles: () => [],
        getResourcePath: ({ path }: TFile) => `app://id/${path}?1`,
        getFileByPath: (path: string) => vault.get(path) ?? null,
        readBinary: async (file: { content: string | Uint8Array }) => {
          if (file.content === 'locked') throw new Error('EBUSY');
          return bytesOf(file.content).buffer;
        },
      },
      metadataCache: {
        getFileCache: () => ({ frontmatter: frontMatter }),
        getFirstLinkpathDest: (path: string) => vault.get(path) ?? null,
      },
      fileManager: {
        processFrontMatter: async (_file: TFile, change: (value: object) => void) =>
          change(frontMatter),
      },
    },
    loadData: async () => data,
    saveData: async (value: object) => void (data = value),
  });
  await plugin.loadSettings();

  const posts: CommentOperation[] = [];
  const node = { post: null as CommentOperation | null };
  const respond = (method: string, params: unknown[]) => {
    switch (method) {
      case 'condenser_api.get_accounts': {
        const wif = keys[(params as string[][])[0][0]];
        const none = { key_auths: [] };
        const posting = { key_auths: [[publicKeyOf(wif), 1]] };
        return [{ owner: none, active: none, posting, memo_key: '' }];
      }
      case 'bridge.list_all_subscriptions':
        return [];
      case 'get_content':
        return node.post?.author === params[0]
          ? { ...node.post, category: node.post?.parent_permlink }
          : { author: '' };
      case 'get_dynamic_global_properties':
        return {
          head_block_number: 1,
          head_block_id: '00'.repeat(20),
          time: '2026-01-01T00:00:00',
        };
      case 'broadcast_transaction_synchronous':
        node.post = (params[0] as SignedTransaction).operations[0][1] as CommentOperation;
        posts.push(node.post);
        return { id: 'stub', expired: false };
    }
    throw new Error(`unexpected ${method}`);
  };
  vi.mocked(request)
    .mockReset()
    .mockImplementation((async ({ body: json }: RequestUrlParam) => {
      const call = JSON.parse(json as string) as { method: string; params: unknown[] };
      const [method, params] =
        call.method === 'call'
          ? (call.params.slice(1) as [string, unknown[]])
          : [call.method, call.params];
      return JSON.stringify({ result: respond(method, params) });
    }) as typeof request);

  /** What the image host received, and by which key it was signed. */
  const uploads: { content: string; username: string; key: Uint8Array }[] = [];
  /** The bodies of the requests, as they are. */
  const requests: Buffer[] = [];
  const host = {
    answer: async (content: string): Promise<{ status: number; text: string }> => ({
      status: 200,
      text: JSON.stringify({ url: `https://host/${content}` }),
    }),
  };
  vi.mocked(requestUrl)
    .mockReset()
    .mockImplementation((async ({ url, body: form }: RequestUrlParam) => {
      const sent = Buffer.from(form as ArrayBuffer);
      requests.push(sent);
      const image = sent.subarray(sent.indexOf('\r\n\r\n') + 4, sent.lastIndexOf('\r\n--'));
      const content = /IDAT(\w+).{8}IEND/s.exec(image.toString('latin1'))?.[1] ?? 'other';
      const [, , , username, signature] = url.split('/');
      const compact = hexToBytes(signature);
      compact[0] -= 31;
      const digest = sha256(
        concatBytes(utf8ToBytes('ImageSigningChallenge'), new Uint8Array(image)),
      );
      const key = secp256k1.recoverPublicKey(compact, digest, { prehash: false });
      uploads.push({ content, username, key });
      return host.answer(content);
    }) as unknown as typeof requestUrl);

  const windows: SubmitConfirmModal[] = [];
  vi.spyOn(SubmitConfirmModal.prototype, 'open').mockImplementation(function (
    this: SubmitConfirmModal,
  ) {
    windows.unshift(this);
    this.onOpen();
  });
  const el = <T extends HTMLElement>(selector: string) =>
    windows[0].contentEl.querySelector(selector) as T;
  const note = { basename: 'note', path: 'note.md' } as TFile;
  const open = async () => {
    await plugin.publishSteemit(note);
    await settle();
  };
  const press = async () => {
    el<HTMLButtonElement>('.mod-cta').click();
    await settle();
  };
  return {
    plugin,
    keys,
    secrets,
    vault,
    /** Opens the note, with a text that may not be saved yet. */
    edit: (text: () => string) => {
      const View = MarkdownView as unknown as new (file: TFile, text: () => string) => MarkdownView;
      views.push(new View(note, text));
    },
    local,
    frontMatter,
    node,
    host,
    posts,
    uploads,
    requests,
    contents: () => uploads.map(({ content }) => content),
    open,
    press,
    publish: async () => {
      await open();
      await press();
    },
    setBody: (text: string) => (body = text),
    text: () => windows[0].contentEl.textContent ?? '',
    items: () =>
      Array.from(
        windows[0].contentEl.querySelectorAll('div:not(.steem-plugin__links) > ul > li'),
        li => li.textContent,
      ),
    button: () => el<HTMLButtonElement>('.mod-cta').textContent,
    /** Opens the preview, reads both views and closes it. */
    preview: async () => {
      const opened = vi.spyOn(PreviewModal.prototype, 'onOpen');
      const press = (parent: HTMLElement, name: string) =>
        Array.from(parent.querySelectorAll('button'))
          .find(({ textContent }) => textContent === name)
          ?.click();
      press(windows[0].contentEl, 'Preview');
      const modal = opened.mock.contexts.at(-1) as PreviewModal;
      const render = vi.mocked(MarkdownRenderer.render).mockReset();
      render.mockImplementation(async (_app, text, el) => {
        el.append(text);
        void takePost(el, {} as MarkdownPostProcessorContext);
      });
      const source = modal.contentEl.querySelector('pre')?.textContent ?? '';
      const text = modal.contentEl.textContent ?? '';
      press(modal.contentEl, 'Rendered');
      await new Promise(resolve => setTimeout(resolve, 60));
      await settle();
      const rendered = modal.contentEl.querySelector('.markdown-rendered')?.textContent;
      modal.close();
      return { source, text, rendered };
    },
    toggle: () => el<HTMLInputElement>('[data-name="Upload images"] input'),
    turnOff: async () => {
      const toggle = el<HTMLInputElement>('[data-name="Upload images"] input');
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change'));
      await settle();
    },
    choose: async (name: string) => {
      const select = el<HTMLSelectElement>('[data-name="Account"] select');
      select.value = name;
      select.dispatchEvent(new Event('change'));
      await settle();
    },
  };
}

const notices = () => mockNotice.mock.calls.map(([text]) => text as string);
const bodyOf = (post: CommentOperation) => post.body.split('\n\n<center>')[0];

beforeEach(() => {
  mockNotice.mockClear();
  vi.spyOn(console, 'warn')
    .mockClear()
    .mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('the publish window', () => {
  it('lists each image and uploads nothing before the button is pressed', async () => {
    const t = await setup(
      '![[a.png]] ![x](a.png) ![[b.JPG]] ![[c.svg]] ![[gone.png]] ![[locked.gif]] %%![[d.png]]%% `![[e.png]]` ![[note]] ![[f.pdf]]',
      {
        'a.png': 'A',
        'b.JPG': 'B',
        'c.svg': '<svg/>',
        'd.png': 'D',
        'e.png': 'E',
        'f.pdf': 'F',
        'locked.gif': 'locked',
      },
    );
    await t.open();
    expect(t.items()).toEqual([
      'a.png',
      'b.JPG',
      'c.svg (this type is not supported)',
      'gone.png (not found)',
      'locked.gif (could not be read)',
    ]);
    expect(t.text()).toContain('The pictures themselves are public');
    expect(t.text()).toContain('location and other hidden metadata');
    expect(t.toggle().checked).toBe(true);
    expect(requestUrl).not.toHaveBeenCalled();

    await t.press();
    expect(t.contents()).toEqual(['A', 'B']);
    expect(bodyOf(t.posts[0])).toBe(
      '![](https://host/A) ![x](https://host/A) ![](https://host/B) ![[c.svg]] !gone.png ![[locked.gif]]  `![[e.png]]` !note ![[f.pdf]]',
    );
  });

  it('shows nothing about images for a note without them', async () => {
    const t = await setup('Text ![x](https://example.com/a.png) ![[note]]');
    await t.open();
    expect(t.toggle()).toBeNull();
    expect(t.text()).not.toContain('image');
  });

  it('has no switch when no image can be uploaded', async () => {
    const t = await setup('![[c.svg]]', { 'c.svg': '<svg/>' });
    await t.open();
    expect(t.toggle()).toBeNull();
    expect(t.items()).toEqual(['c.svg (this type is not supported)']);
    await t.press();
    expect(t.posts).toHaveLength(1);
    expect(requestUrl).not.toHaveBeenCalled();
  });

  it('publishes the text as it is when the upload is turned off', async () => {
    const t = await setup('![[a.png|cat]] [[missing|name]]', { 'a.png': 'A' });
    await t.open();
    await t.turnOff();
    expect(t.items()).toEqual([]);
    expect(t.text()).toContain('Nothing is uploaded');
    await t.press();
    expect(requestUrl).not.toHaveBeenCalled();
    expect(bodyOf(t.posts[0])).toBe('![[a.png|cat]] name');
  });
});

describe('a note without properties that starts with indented code', () => {
  it.each(['    ', '\t', '\n\n    '])('publishes it as code, after %j', async indent => {
    const code = indent.replace(/\n/g, '') + '[[missing|name]] ![[a.png]] ![x](a.png)';
    const t = await setup(`${indent}[[missing|name]] ![[a.png]] ![x](a.png)\n\n![[b.png]]`, {
      'a.png': 'A',
      'b.png': 'B',
    });
    await t.open();
    expect(t.items()).toEqual(['b.png']);
    expect((await t.preview()).source.startsWith(`${code}\n`)).toBe(true);
    await t.press();
    expect(t.contents()).toEqual(['B']);
    expect(bodyOf(t.posts[0])).toBe(`${code}\n\n![](https://host/B)`);
  });

  it('still finds an image on a first line without an indent', async () => {
    const t = await setup('\n\n![[a.png]]', { 'a.png': 'A' });
    await t.publish();
    expect(bodyOf(t.posts[0])).toBe('![](https://host/A)');
  });

  it.each([
    '    ',
    '\t',
    '\n\n    ',
    '  %% secret %%',
    '    %% secret %%',
    '%% secret %%\n',
    '%% secret %%\r\n',
    '%% secret %%\n\n  \n',
    '%%\nsecret\n%%\n',
    '%% one %% %% two %%\n',
    '---\na: 1\n---\n%% secret %%\n',
    '\n\n',
    ' \n',
  ])('is empty when there is nothing to publish: %j', async body => {
    const t = await setup(body);
    const note = { basename: 'note', path: 'note.md' } as TFile;

    expect((await new Publisher(t.plugin).generate(note)).body.trim()).toBe('');
    await t.open();
    expect(mockNotice).toHaveBeenCalledWith(expect.stringContaining('Content is empty.'));
    expect(t.posts).toEqual([]);
  });

  it('publishes the blank space around the text as it is', async () => {
    const t = await setup('\n  text  \n\n%% secret %%\n');
    await t.open();
    await t.press();
    expect(bodyOf(t.posts[0]).startsWith('  text  \n\n\n')).toBe(true);
  });

  const warning = 'A %% comment inside code at the start of the note will be public.';

  it('keeps code with a %% comment, and warns without its text', async () => {
    const code = '    ![[a.png]] [[missing|name]] %% secret %%';
    const t = await setup(`${code}\ntext`, { 'a.png': 'A' });
    await t.open();
    expect(t.items()).toEqual([warning]);
    expect(t.button()).toBe('Publish anyway');
    const { source, text } = await t.preview();
    expect(source.startsWith(`${code}\ntext`)).toBe(true);
    expect(text).toContain(warning);
    await t.press();
    expect(t.contents()).toEqual([]);
    expect(bodyOf(t.posts[0]).startsWith(`${code}\ntext`)).toBe(true);
  });

  it('says nothing about a comment that is left out', async () => {
    const t = await setup('    code\n\ntext %% secret %%');
    await t.open();
    expect(t.items()).toEqual([]);
    await t.press();
    expect(bodyOf(t.posts[0])).not.toContain('secret');
  });

  it('keeps an unclosed comment in the code, without saying that the rest is left out', async () => {
    const t = await setup('    code %% secret\n\ntext');
    await t.open();
    expect(t.items()).toEqual([warning]);
    expect(mockNotice).not.toHaveBeenCalledWith(expect.stringContaining('never closed'));
    await t.press();
    expect(bodyOf(t.posts[0]).startsWith('    code %% secret\n\ntext')).toBe(true);
  });

  it('forgets the warning when the note changes', async () => {
    const t = await setup('    %% secret %%\ntext');
    const note = { basename: 'note', path: 'note.md' } as TFile;
    const publisher = new Publisher(t.plugin);
    await publisher.generate(note);
    expect(publisher.warnings).toEqual([warning]);
    t.setBody('text');
    await publisher.generate(note);
    expect(publisher.warnings).toEqual([]);
  });
});

describe('hidden data', () => {
  it.each(types)('of a %s file is not in the request', async type => {
    // The name does not say what the file is.
    const t = await setup('![[photo.PNG]]', { 'photo.PNG': located[type].file });
    await t.publish();
    expect(t.posts).toHaveLength(1);
    const [sent] = t.requests;
    const mime = type === 'jpg' ? 'jpeg' : type;
    expect(sent.toString('latin1')).toContain(
      `filename="image.${type}"\r\nContent-Type: image/${mime}\r\n\r\n`,
    );
    expect(sent.includes(Buffer.from(located[type].clean))).toBe(true);
    const hidden = [
      GPS,
      'LEAK',
      '12.3456',
      '65.4321',
      'ns.adobe.com',
      'XMP',
      'MPF',
      '8BIM',
      'ftyp',
    ];
    for (const text of hidden) expect(sent.includes(text), String(text)).toBe(false);
    // The key that `setup` checks belongs to these bytes, and the file is still what it was.
    expect(t.uploads[0].key).toEqual(secp256k1.getPublicKey(parsePrivateKey(t.keys.tester)));
    expect(t.vault.get('photo.PNG')?.content).toEqual(located[type].file);
  });

  it('is not uploaded with a file that is damaged', async () => {
    const file = located.jpg.file.slice(0, 300);
    const t = await setup('![[bad.jpg]] ![[a.png]]', { 'bad.jpg': file, 'a.png': 'A' });
    await t.open();
    expect(t.items()).toEqual([
      'a.png',
      'bad.jpg (damaged or incomplete, so hidden data cannot be removed)',
    ]);
    await t.press();
    expect(t.contents()).toEqual(['A']);
    expect(bodyOf(t.posts[0])).toBe('![[bad.jpg]] ![](https://host/A)');
  });

  it('does not make the same picture another one', async () => {
    const t = await setup('![[a.jpg]]', { 'a.jpg': located.jpg.file });
    await t.publish();
    t.vault.get('a.jpg')!.content = located.jpg.clean;
    await t.open();
    expect(t.text()).toContain('not uploaded again');
    await t.press();
    expect(t.requests).toHaveLength(1);
    expect(t.posts).toHaveLength(2);
  });

  it('stops the post when the file is damaged after it was listed', async () => {
    const t = await setup('![[a.png]]', { 'a.png': 'A' });
    await t.open();
    t.vault.get('a.png')!.content = bytesOf('A').slice(0, 40);
    await t.press();
    expect(t.requests).toEqual([]);
    expect(t.posts).toEqual([]);
    expect(notices().at(-1)).toContain('"a.png" can no longer be uploaded: damaged');
  });
});

describe('Dataview', () => {
  it('uploads an image that a query result shows, after listing it', async () => {
    const dataviewWindow = window as unknown as { DataviewAPI?: object };
    dataviewWindow.DataviewAPI = {
      tryQuery: async () => ({ type: 'table', headers: ['x'], values: [['![[a.png\\|100]]']] }),
      markdownTable: (headers: string[], values: string[][]) =>
        `| ${headers[0]} |\n| - |\n| ${values[0][0]} |`,
    };
    const t = await setup('```dataview\nTABLE x\n```', { 'a.png': 'A' });
    await t.open();
    delete dataviewWindow.DataviewAPI;
    expect(t.items()).toEqual(['a.png']);
    await t.press();
    expect(bodyOf(t.posts[0])).toBe('| x |\n| - |\n| ![](https://host/A) |');
  });
});

// What Dataview 0.5.68 gives for the fields `![[pics/Secret.png]]`, `![[pics/Secret.png|My cat]]`,
// `![[pics/Secret.png#center]]`, `![[pics/Secret.png|300]]`, and text with `![[pics/Secret.png]]`
// or with `![[pics/Secret.png\\|My cat]]`.
describe('the name of a file as its label', () => {
  const shown = '![](https://host/A)';
  const cat = '![My cat](https://host/A)';

  it.each([
    [
      'a list',
      [
        '- [[items/a.md|a]]: ![[pics/Secret.png|Secret.png]]',
        '- [[items/b.md|b]]: ![[pics/Secret.png|My cat]]',
        '- [[items/c.md|c]]: ![[pics/Secret.png#center|Secret.png > center]]',
        '- [[items/d.md|d]]: ![[pics/Secret.png|300]]',
        '- [[items/e.md|e]]: see ![[pics/Secret.png]] text',
        '- [[items/f.md|f]]: x ![[pics/Secret.png\\|My cat]] y',
      ],
      [
        `- a: ${shown}`,
        `- b: ${cat}`,
        `- c: ${shown}`,
        `- d: ${shown}`,
        `- e: see ${shown} text`,
        `- f: x ${cat} y`,
      ],
    ],
    [
      'a table',
      [
        '| n | img |',
        '| - | --- |',
        '| 1 | ![[pics/Secret.png\\|Secret.png]] |',
        '| 2 | ![[pics/Secret.png\\|My cat]] |',
        '| 3 | ![[pics/Secret.png#center\\|Secret.png > center]] |',
        '| 4 | ![[pics/Secret.png\\|300]] |',
        '| 5 | see ![[pics/Secret.png]] text |',
        '| 6 | x ![[pics/Secret.png\\\\|My cat]] y |',
      ],
      [
        '| n | img |',
        '| - | --- |',
        `| 1 | ${shown} |`,
        `| 2 | ${cat} |`,
        `| 3 | ${shown} |`,
        `| 4 | ${shown} |`,
        `| 5 | see ${shown} text |`,
        `| 6 | x ${cat} y |`,
      ],
    ],
  ])('is not published from %s of Dataview', async (_kind, rows, expected) => {
    const dataviewWindow = window as unknown as { DataviewAPI?: object };
    dataviewWindow.DataviewAPI = {
      tryQuery: async () => ({ type: 'list', values: [] }),
      markdownList: () => rows.join('\n'),
    };
    const t = await setup('```dataview\nLIST\n```', { 'pics/Secret.png': 'A' });
    await t.open();
    delete dataviewWindow.DataviewAPI;
    expect(t.items()).toEqual(['pics/Secret.png']);
    await t.press();
    expect(bodyOf(t.posts[0])).toBe(expected.join('\n'));
  });

  it('is not published from an embed written by hand', async () => {
    const t = await setup(
      '![[pics/Secret.png|secret]] ![SECRET.PNG](pics/Secret.png) ![[pics/Secret.png|A secret]]',
      { 'pics/Secret.png': 'A' },
    );
    await t.publish();
    expect(bodyOf(t.posts[0])).toBe(`${shown} ${shown} ![A secret](https://host/A)`);
  });
});

describe('uploading', () => {
  const two = { 'a.png': 'A', 'b.png': 'B' };

  it('signs with the key of the account that publishes', async () => {
    const t = await setup('![[a.png]]', two);
    await t.open();
    await t.choose('second');
    await t.press();
    expect(t.uploads).toEqual([
      {
        content: 'A',
        username: 'second',
        key: secp256k1.getPublicKey(parsePrivateKey(t.keys.second)),
      },
    ]);
    expect(t.posts[0].author).toBe('second');
  });

  it('uploads one after another and shows the progress', async () => {
    const t = await setup('![[a.png]] ![[b.png]]', two);
    const waiting: (() => void)[] = [];
    const { answer } = t.host;
    t.host.answer = async content => {
      await new Promise<void>(resolve => waiting.push(resolve));
      return answer(content);
    };
    await t.publish();
    expect(t.contents()).toEqual(['A']);
    expect(notices()).toEqual(['Uploading image 1 of 2: a.png']);
    await t.open();
    expect(notices()[1]).toContain('still being published');
    waiting[0]();
    await settle();
    expect(t.contents()).toEqual(['A', 'B']);
    expect(t.posts).toEqual([]);
    waiting[1]();
    await settle();
    expect(notices()).toContain('Uploading image 2 of 2: b.png');
    expect(t.posts).toHaveLength(1);
  });

  it('publishes nothing after a failure, and does not upload the first image again', async () => {
    const t = await setup('![[a.png]] ![[b.png]]', two);
    const { answer } = t.host;
    t.host.answer = async content =>
      content === 'B' ? { status: 200, text: '{"error":"Quota"}' } : answer(content);
    await t.publish();
    expect(t.posts).toEqual([]);
    expect(t.frontMatter).toEqual({ permlink: 'p', tags: 'a' });
    expect(notices()).toContain(
      'The post was not published. "b.png" could not be uploaded. The image host refused it (Quota, HTTP status 200). These images are already public: "a.png".',
    );

    t.host.answer = answer;
    await t.open();
    expect(t.items()).toEqual(['a.png (uploaded before)', 'b.png']);
    await t.press();
    expect(t.contents()).toEqual(['A', 'B', 'B']);
    expect(bodyOf(t.posts[0])).toBe('![](https://host/A) ![](https://host/B)');
  });

  it('says once that the image may be public after a server error, and publishes nothing', async () => {
    const t = await setup('![[a.png]] ![[b.png]]', two);
    const { answer } = t.host;
    t.host.answer = async content =>
      content === 'B' ? { status: 503, text: '<html></html>' } : answer(content);
    await t.publish();
    expect(t.contents()).toEqual(['A', 'B']);
    expect(t.posts).toEqual([]);
    expect(notices()).toContain(
      'The post was not published. "b.png" could not be uploaded. The image host refused it (HTTP status 503). The image may already be public. These images are already public: "a.png".',
    );
  });

  it.each([
    [
      'is changed',
      'b.png',
      (t: Awaited<ReturnType<typeof setup>>) => {
        t.vault.get('b.png')!.content = 'other';
      },
      'was changed',
    ],
    [
      'is removed',
      'b.png',
      (t: Awaited<ReturnType<typeof setup>>) => {
        t.vault.delete('b.png');
      },
      'was removed or moved',
    ],
  ])(
    'uploads nothing when an image %s after it was listed',
    async (_case, path, change, reason) => {
      const t = await setup('![[a.png]] ![[b.png]]', two);
      await t.open();
      change(t);
      await t.press();
      expect(requestUrl).not.toHaveBeenCalled();
      expect(t.posts).toEqual([]);
      expect(notices()).toEqual([expect.stringContaining(`"${path}" ${reason}`)]);
    },
  );

  it('stops when an image is changed during the upload of another one', async () => {
    const t = await setup('![[a.png]] ![[b.png]]', two);
    const { answer } = t.host;
    t.host.answer = async content => {
      t.vault.get('b.png')!.content = 'other';
      return answer(content);
    };
    await t.publish();
    expect(t.contents()).toEqual(['A']);
    expect(t.posts).toEqual([]);
    expect(notices().at(-1)).toContain('already public: "a.png"');
  });

  it('stops when the key is changed between two uploads', async () => {
    const t = await setup('![[a.png]] ![[b.png]]', two);
    const { answer } = t.host;
    t.host.answer = async content => {
      t.secrets.set('key-tester', randomWif());
      return answer(content);
    };
    await t.publish();
    expect(t.contents()).toEqual(['A']);
    expect(t.posts).toEqual([]);
    expect(notices().at(-1)).toContain('its key was changed');
    expect(notices().at(-1)).toContain('already public: "a.png"');
  });

  it.each([
    [
      'the post appears on Steemit',
      (t: Awaited<ReturnType<typeof setup>>) => {
        const json_metadata = '{}';
        t.node.post = {
          author: 'tester',
          permlink: 'p',
          parent_author: '',
          parent_permlink: 'a',
          title: 'Other',
          body: 'Other',
          json_metadata,
        };
      },
    ],
    [
      'the note is published elsewhere',
      (t: Awaited<ReturnType<typeof setup>>) => {
        t.frontMatter['steemit-record'] = 'tester/p#0123456789abcdef';
      },
    ],
  ])('overwrites nothing when %s during the upload', async (_case, change) => {
    const t = await setup('![[a.png]]', two);
    const { answer } = t.host;
    t.host.answer = async content => {
      change(t);
      return answer(content);
    };
    await t.publish();
    expect(t.contents()).toEqual(['A']);
    expect(t.posts).toEqual([]);
    expect(notices().at(-1)).toContain('changed during the upload');
  });

  it.each([
    [
      'changed',
      (t: Awaited<ReturnType<typeof setup>>) => void (t.vault.get('a.png')!.content = 'x'),
    ],
    ['removed', (t: Awaited<ReturnType<typeof setup>>) => void t.vault.delete('a.png')],
  ])(
    'publishes nothing when an uploaded image is %s before the last one is done',
    async (_case, change) => {
      const t = await setup('![[a.png]] ![[b.png]]', two);
      const { answer } = t.host;
      t.host.answer = async content => {
        if (content === 'B') change(t);
        return answer(content);
      };
      await t.publish();
      expect(t.contents()).toEqual(['A', 'B']);
      expect(t.posts).toEqual([]);
      expect(notices().at(-1)).toContain('"a.png" was');
      expect(notices().at(-1)).toContain('already public: "a.png", "b.png"');
    },
  );

  describe('while the note is edited', () => {
    async function publishWith(change: (t: Awaited<ReturnType<typeof setup>>) => void) {
      const t = await setup('![[a.png]]', two);
      const { answer } = t.host;
      t.host.answer = async content => {
        change(t);
        return answer(content);
      };
      return t;
    }

    it.each(['![[a.png]] more', 'deleted'])('publishes nothing (%s)', async text => {
      const t = await publishWith(t => t.setBody(text));
      await t.publish();
      expect(t.contents()).toEqual(['A']);
      expect(t.posts).toEqual([]);
      expect(t.frontMatter).toEqual({ permlink: 'p', tags: 'a' });
      expect(notices().at(-1)).toContain('the note changed during the upload');
    });

    it('also sees a change that is not saved yet', async () => {
      let text = 'text';
      const t = await publishWith(() => (text = 'new text'));
      t.edit(() => text);
      await t.publish();
      expect(t.posts).toEqual([]);
    });

    it('goes on when a text that was not saved is saved', async () => {
      const t = await publishWith(t => t.setBody('new\r\ntext'));
      t.edit(() => 'new\ntext');
      await t.publish();
      expect(t.posts).toHaveLength(1);
    });

    it('goes on as before when nothing is uploaded', async () => {
      const t = await publishWith(() => undefined);
      await t.open();
      await t.turnOff();
      t.setBody('other');
      await t.press();
      expect(t.posts).toHaveLength(1);
    });
  });

  it('puts neither the key nor the signature in a notice or the console', async () => {
    const t = await setup('![[a.png]]', two);
    let signature = '';
    t.host.answer = async () => {
      const { url } = vi.mocked(requestUrl).mock.calls[0][0] as RequestUrlParam;
      signature = url.split('/').pop() ?? '';
      throw new Error(`failed: ${url}`);
    };
    await t.publish();
    expect(signature).toHaveLength(130);
    const logged = [...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.error).mock.calls]
      .flat()
      .flatMap(error => [error, (error as Error).stack, (error as Error).cause]);
    expect(logged.length).toBeGreaterThan(0);
    const all = [...notices(), ...logged].map(String).join('\n');
    expect(all).toContain('connection to the image host failed');
    expect(all).not.toContain(signature);
    expect(all).not.toContain(t.keys.tester);
  });
});

describe('publishing again', () => {
  it('uploads nothing twice and gives no false warning', async () => {
    const t = await setup('![[a.png]] ![[copy.png]]', { 'a.png': 'A', 'copy.png': 'A' });
    await t.publish();
    expect(t.contents()).toEqual(['A']);
    const record = t.frontMatter['steemit-record'];

    await t.open();
    expect(t.items()).toEqual(['a.png', 'copy.png']);
    expect(t.text()).toContain('not uploaded again');
    expect(t.button()).toBe('Update');
    await t.press();
    expect(t.contents()).toEqual(['A']);
    expect(t.posts.map(bodyOf)).toEqual(Array(2).fill('![](https://host/A) ![](https://host/A)'));
    expect(t.frontMatter['steemit-record']).toBe(record);
  });

  it('gives no warning when the post already has this text, although the record is old', async () => {
    const t = await setup('![[a.png]]', { 'a.png': 'A' });
    await t.publish();
    t.frontMatter['steemit-record'] = 'tester/p#0123456789abcdef';
    await t.open();
    expect(t.button()).toBe('Update');
    // Without the images the text would be another one.
    await t.turnOff();
    expect(t.button()).toBe('Update anyway');
  });

  it('goes on when the post turns out to have this text already', async () => {
    const t = await setup('![[a.png]]', { 'a.png': 'A' });
    await t.publish();
    // As on another device, which has neither the address nor the new record.
    t.frontMatter['steemit-record'] = 'tester/p#0123456789abcdef';
    t.local.delete('steemit-image-urls');
    Object.assign(t.plugin, { imageUrls: new ImageUrls({ load: () => null, save: () => {} }) });
    await t.open();
    expect(t.button()).toBe('Update anyway');
    await t.press();
    expect(t.contents()).toEqual(['A', 'A']);
    expect(t.posts).toHaveLength(2);
  });

  it('uploads a changed image again', async () => {
    const t = await setup('![[a.png]]', { 'a.png': 'A' });
    await t.publish();
    t.vault.get('a.png')!.content = 'A2';
    await t.publish();
    expect(t.contents()).toEqual(['A', 'A2']);
    expect(bodyOf(t.posts[1])).toBe('![](https://host/A2)');
  });
});

describe('the preview', () => {
  const body = 'x ![[a.png|My cat]] %% no %% ![[a.png]] ![[b.png]] ![[v.svg]]';
  const files = { 'a.png': 'A', 'b.png': 'B', 'v.svg': '<svg/>' };

  it('shows a placeholder for each address, and sends and uploads nothing', async () => {
    const t = await setup(body, files);
    await t.open();
    const calls = vi.mocked(request).mock.calls.length;
    const { source, text, rendered } = await t.preview();

    expect(source.split('\n\n<center>')[0]).toBe(
      'x ![My cat](⟨address of a.png⟩)  ![](⟨address of a.png⟩) ![](⟨address of b.png⟩) ![[v.svg]]',
    );
    expect(text).toContain('3 addresses are not known yet');
    expect(text).toContain('v.svg (');
    expect(rendered?.split('\n\n<center>')[0]).toBe(
      'x ![My cat](<app://id/a.png?1>)  ![](<app://id/a.png?1>) ![](<app://id/b.png?1>) ![[v.svg]]',
    );
    expect(request).toHaveBeenCalledTimes(calls);
    expect(requestUrl).not.toHaveBeenCalled();
    expect(t.posts).toEqual([]);

    await t.press();
    expect(t.posts[0].body).toBe(
      source.replace(
        /⟨address of (.)\.png⟩/g,
        (_, name: string) => `https://host/${name.toUpperCase()}`,
      ),
    );
  });

  it('is what an update sends, with the addresses that are known', async () => {
    const t = await setup(body, files);
    await t.publish();
    t.setBody(`${body} more`);
    await t.open();
    const { source, text, rendered } = await t.preview();
    expect(source).toContain('![My cat](https://host/A)');
    expect(rendered).toBe(source);
    expect(text).toContain('exactly the text that is sent');
    await t.press();
    expect(t.posts).toHaveLength(2);
    expect(t.posts[1].body).toBe(source);
  });

  // An image between the two ends of code must not make the code look like text.
  it.each([
    ['a code block', '```\n[[n]]\n```\n![[a.png]]\n```\n[[n]]\n```'],
    ['code that goes on after an image in a list', '- `[[n]]` ![[a.png]] `[[n]]`\n\n      [[n]]'],
    ['a line that an image starts', '![[a.png]]    [[m]] `[[n]]`'],
  ])('leaves the brackets in %s next to an image, as the post does', async (_case, text) => {
    const t = await setup(`[[n]]\n\n${text}\n\n[[n]]`, { 'a.png': 'A' });
    await t.open();
    const { source } = await t.preview();
    await t.press();
    const expected = `n\n\n${text.replace('[[m]]', 'm')}\n\nn`;
    expect(source.split('\n\n<center>')[0]).toBe(
      expected.replace('![[a.png]]', '![](⟨address of a.png⟩)'),
    );
    expect(bodyOf(t.posts[0])).toBe(expected.replace('![[a.png]]', '![](https://host/A)'));
  });

  it('is what is sent when nothing is uploaded', async () => {
    const t = await setup(body, files);
    await t.open();
    await t.turnOff();
    const { source, text } = await t.preview();
    expect(source).toContain('![[a.png|My cat]]');
    expect(text).toContain('a.png ("Upload images" is off)');
    await t.press();
    expect(t.posts[0].body).toBe(source);
    expect(t.uploads).toEqual([]);
  });
});

describe('a dataview block inside indented code', () => {
  const dataviewWindow = window as unknown as { DataviewAPI?: object };
  const tryQuery = vi.fn(async () => ({ type: 'list', values: [] }));
  let markdown = '';
  beforeEach(() => {
    markdown = '- result';
    tryQuery.mockClear();
    dataviewWindow.DataviewAPI = { tryQuery, markdownList: () => markdown };
  });
  afterEach(() => delete dataviewWindow.DataviewAPI);

  const fence = '```';
  const query = `${fence}dataview\nLIST\n${fence}`;
  const indent = (text: string, by = '    ') => text.replace(/^/gm, by);
  const example = indent(`${query}\n![[a.png]] [[missing|name]]`);
  const open = async (body: string) => {
    const t = await setup(body, { 'a.png': 'A' });
    const publisher = new Publisher(t.plugin);
    const post = await publisher.generate({ basename: 'note', path: 'note.md' } as TFile);
    return { post, publisher };
  };

  it.each([
    ['after text', `text\n\n${example}`],
    ['at the start of the note', example],
    ['with properties', `---\na: 1\n---\n${example}`],
    ['with tabs', `text\n\n${indent(`${query}\n![[a.png]]`, '\t')}`],
    ['with CRLF', `text\n\n${example}`.replace(/\n/g, '\r\n')],
    ['in a quote', `> text\n>\n${indent(`${query}\n![[a.png]]`, '>     ')}`],
    ['that is never closed', `text\n\n${indent(`${fence}dataview\nLIST\n![[a.png]]`)}`],
    ['twice in a row', `${indent(query)}\n${example}`],
  ])('stays as written %s', async (_case, note) => {
    const { post, publisher } = await open(note);
    expect(post.body).toBe(note.replace(/^---[^]*?---\n/, ''));
    expect(tryQuery).not.toHaveBeenCalled();
    expect(publisher.images.listed).toEqual([]);
    expect(publisher.warnings).toEqual([]);
    expect(mockNotice).not.toHaveBeenCalled();
  });

  it('runs only the real query of two equal blocks', async () => {
    const before = `text\n\n${indent(query)}\n\n`;
    const { post } = await open(`${before}${query}\n`);
    expect(post.body).toBe(`${before}- result\n`);
    expect(tryQuery).toHaveBeenCalledTimes(1);
  });

  it('runs a real query that follows an example that is never closed', async () => {
    const before = `text\n\n${indent(`${fence}dataview\nLIST`)}\n\ntext\n\n`;
    const { post } = await open(`${before}${query}\n`);
    expect(post.body).toBe(`${before}- result\n`);
    expect(tryQuery).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a list, then a blank line', '- item', '\n\n'],
    ['a table, with no blank line', '| a |\n| - |\n| b |', '\n'],
    ['text, with no blank line', 'shown', '\n'],
    ['a list, with no blank line', '- item', '\n'],
  ])('stays code when the query before it shows %s', async (_case, result, gap) => {
    markdown = result;
    const rest = `${example}\n\n    ![[a.png]]`;
    const { post, publisher } = await open(`${query}${gap}${rest}`);
    expect(post.body).toBe(`${result}${gap}${rest}`);
    expect(tryQuery).toHaveBeenCalledTimes(1);
    expect(publisher.images.listed).toEqual([]);
  });

  it.each([
    ['a list, then a blank line', '- item', '\n\n'],
    ['a list, with no blank line', '- item', '\n'],
    ['a table, with no blank line', '| a |\n| - |\n| b |', '\n'],
    ['text, with no blank line', 'shown', '\n'],
  ])(
    'keeps indented code without an example when the query shows %s',
    async (_case, result, gap) => {
      markdown = result;
      const code = indent('![[a.png]] [[missing|name]]');
      const { post, publisher } = await open(`${query}${gap}${code}\n\n[[missing|after]]`);
      expect(post.body).toBe(`${result}${gap}${code}\n\nafter`);
      expect(publisher.images.listed).toEqual([]);
    },
  );

  const inline = `${fence}dataview LIST${fence}`;

  it.each([
    ['a line after spaces and a tab', 'text\n\n  \t'],
    ['the line that follows it', 'text\n\n  \ta\n    '],
    ['spaces and a tab after indented code', 'text\n\n    a\n  \t'],
  ])('runs a query in %s, which is a paragraph', async (_case, before) => {
    const { post } = await open(`${before}${inline}`);
    expect(post.body).toBe(`${before}- result`);
  });

  it('does not run a query in code that follows a quote mark after spaces and a tab', async () => {
    const note = `text\n\n  \t> q\n    ${inline}`;
    const { post } = await open(note);
    expect(post.body).toBe(note);
    expect(tryQuery).not.toHaveBeenCalled();
  });

  it('runs the query after a fence in a quote after spaces and a tab', async () => {
    const before = `text\n\n  \t> ${fence}dataviewjs\nx\n\n`;
    const { post } = await open(`${before}${query}`);
    expect(post.body).toBe(`${before}- result`);
  });

  it('does not collect an image after spaces and a tab that follows a list result', async () => {
    const rest = '\n\n  \t![[a.png]] [[missing|name]]';
    const { post, publisher } = await open(`${query}${rest}`);
    expect(post.body).toBe(`- result${rest}`);
    expect(publisher.images.listed).toEqual([]);
  });

  it('collects the images of a query result and after it', async () => {
    markdown = '- ![[a.png]] [[missing|shown]]';
    const { post, publisher } = await open(`${query}\n\n![[a.png]]\n\n    code`);
    expect(post.body).toBe('- ![[a.png]] shown\n\n![[a.png]]\n\n    code');
    expect(publisher.images.parts.filter(part => typeof part !== 'string')).toHaveLength(2);
  });

  it.each([
    ['in a list', `- item\n\n${indent(query)}`, '- item\n\n    - result'],
    ['by spaces and a tab', `text\n\n${indent(query, '  \t')}`, 'text\n\n  \t- result'],
  ])('is still run when it is indented %s', async (_case, note, expected) => {
    const { post } = await open(note);
    expect(post.body).toBe(expected);
  });
});

describe('a dataview block that is indented or in a quote', () => {
  const dataviewWindow = window as unknown as { DataviewAPI?: object };
  const tryQuery = vi.fn(async (_query: string) => ({ type: 'list', values: [] }));
  let markdown = '';
  beforeEach(() => {
    markdown = '- a\n- b\n';
    tryQuery.mockClear();
    dataviewWindow.DataviewAPI = { tryQuery, markdownList: () => markdown };
  });
  afterEach(() => delete dataviewWindow.DataviewAPI);

  const fence = '```';
  const block = (by: string, first = by) =>
    `${first}${fence}dataview\n${by}LIST\n${by}FROM "data"\n${by}${fence}`;
  const open = async (body: string) => {
    const t = await setup(body, { 'a.png': 'A' });
    const publisher = new Publisher(t.plugin);
    const post = await publisher.generate({ basename: 'note', path: 'note.md' } as TFile);
    return { post, publisher };
  };

  it.each([
    ['below a paragraph with four spaces', `text\n${block('    ')}`],
    ['below a paragraph with a tab', `text\n${block('\t')}`],
    ['below a paragraph with spaces and a tab', `text\n${block('  \t')}`],
    ['below a list item with six spaces', `- item\n${block('      ')}`],
    ['below a task with six spaces', `- [ ] item\n${block('      ')}`],
    ['below a paragraph twice', `text\n${block('    ')}\n${block('    ')}`],
    ['below a paragraph in a quote', `> text\n${block('>     ')}`],
  ])('is not run %s', async (_case, note) => {
    const { post } = await open(`${note}\n![[missing|x]]`);
    expect(tryQuery).not.toHaveBeenCalled();
    expect(post.body.startsWith(note)).toBe(true);
    expect(mockNotice).not.toHaveBeenCalled();
  });

  it.each([
    ['closed by a fence that is not indented', `    LIST %% secret %%\n${fence}`],
    ['with a blank line', `    LIST\n\n    %% secret %%\n    ${fence}`],
    ['after a code span that takes its opening fence', `    LIST %% secret %%\n    ${fence}`],
  ])('publishes no comment of a block below a paragraph %s', async (_case, rest) => {
    const { post } = await open(`text ${fence}\n    ${fence}dataview\n${rest}`);
    expect(post.body).not.toContain('secret');
  });

  it('collects no image that a block below a paragraph turns into code', async () => {
    const note = `text\n    ${fence}dataview\n    LIST\n${fence}\n![[a.png]]`;
    const { post, publisher } = await open(note);
    expect(post.body).toBe(note);
    expect(publisher.images.listed).toEqual([]);
  });

  it.each([
    ['in a list item', '- item\n', '    '],
    ['with a tab', '- item\n', '\t'],
    ['with five spaces', '- item\n', '     '],
    ['in a numbered item', '10. item\n', '       '],
    ['in a nested item', '- a\n    - b\n\n', '      '],
  ])('keeps the indent of the result %s', async (_case, before, by) => {
    const { post } = await open(`${before}${block(by)}\nafter`);
    expect(post.body).toBe(`${before}${by}- a\n${by}- b\n${by}\nafter`);
  });

  it('keeps the result in the list item when the block follows the marker', async () => {
    const { post } = await open(block('  ', '- '));
    expect(post.body).toBe('- - a\n  - b\n  ');
  });

  it.each([
    ['a quote', '', '> '],
    ['a quote without a space', '', '>'],
    ['nested quotes', '', '> > '],
    ['a callout', '> [!note] T\n', '> '],
    ['a quote in a list', '- item\n\n', '  > '],
    ['a list in a quote', '> - item\n>\n', '>   '],
  ])('runs in %s, where the result stays', async (_case, before, marks) => {
    const { post } = await open(`${before}${block(marks)}\n\nafter`);
    // The indent in a list stays, as it does without a quote.
    expect(tryQuery.mock.calls[0][0].replace(/^ +/gm, '')).toBe('\nLIST\nFROM "data"\n');
    // The title of a callout is published in bold on a line of its own.
    const written = before.replace('[!note] T\n', '<b>T</b>\n>\n');
    expect(post.body).toBe(`${written}${marks}- a\n${marks}- b\n${marks}\n\nafter`);
  });

  it('takes a line without marks into the query of a quote', async () => {
    await open(`> ${fence}dataview\n> LIST\nFROM "data"\n> ${fence}`);
    expect(tryQuery.mock.calls[0][0]).toBe('\nLIST\nFROM "data"\n');
  });

  it('removes comments from a result before adding the marks', async () => {
    markdown = '- a %%secret\nmore%%\n- b';
    const { post } = await open(block('> '));
    expect(post.body).not.toContain('secret');
    expect(post.body.split('\n').every(line => line.startsWith('>'))).toBe(true);
  });

  it.each([
    ['that is never closed', `> ${fence}dataview\n> LIST`],
    ['closed by a line without marks', `> ${fence}dataview\n> LIST\n${fence}`],
    ['closed in a deeper quote', `> ${fence}dataview\n> LIST\n> > ${fence}`],
    ['that a list item ends', `> ${fence}dataview\n> LIST\n- x\n> ${fence}`],
    ['inside another block', `> ${fence}\`md\n${block('> ')}\n> ${fence}\``],
    ['in indented code', `> text\n>\n${block('>     ')}`],
  ])('stays as written in a quote %s', async (_case, note) => {
    const { post } = await open(note);
    expect(tryQuery).not.toHaveBeenCalled();
    expect(post.body).toBe(note);
  });

  it('does not take the next opening fence after a block that was passed over', async () => {
    const before = `> ${fence}dataview\n> LIST\n\n${fence}dataview\n`;
    const { post } = await open(`${before}${block('')}`);
    expect(post.body).toBe(`${before}- a\n- b\n`);
    expect(tryQuery).toHaveBeenCalledTimes(1);
  });

  it('runs the query that follows one that is never closed in a quote', async () => {
    const before = `> ${fence}dataview\n> LIST\n\n`;
    const { post } = await open(`${before}${block('')}`);
    expect(post.body).toBe(`${before}- a\n- b\n`);
    expect(tryQuery).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a language', '```js\n> const x = 1\n> ```'],
    ['text', '``` text'],
    ['a longer fence and a language', '````js'],
  ])('stays as written in a quote when the closing fence has %s after it', async (_case, end) => {
    const note = `> ${fence}dataview\n> LIST\n> ${end}`;
    for (const written of [note, note.replace(/\n/g, '\r\n')]) {
      const { post } = await open(written);
      expect(post.body).toBe(written);
    }
    expect(tryQuery).not.toHaveBeenCalled();
  });

  it('takes a longer closing fence in a quote as a whole', async () => {
    const { post } = await open(`> ${fence}dataview\n> LIST\n> ${fence}\`\` \nafter`);
    expect(post.body).toBe('> - a\n> - b\n>  \nafter');
  });

  it.each(['\n', '\r\n'])(
    'reads the links after the code that a skipped block opens, with %j',
    async end => {
      const lines = ['text', `    ${fence}dataview`, '    LIST', fence, 'code', fence, ''];
      const { post } = await open([...lines, '[[missing|shown]]'].join(end));
      expect(post.body).toBe([...lines, 'shown'].join(end));
    },
  );

  it('keeps the places of the code after emoji that follow a skipped block', async () => {
    const note = [
      ...['text', `    ${fence}dataview`, '    LIST', fence, 'code', fence, ''],
      ...['😀'.repeat(20), '', `${fence}dataview`, 'LIST', fence, '    ![[a.png]]'],
    ].join('\r\n');
    const { publisher } = await open(note);
    expect(publisher.images.listed).toEqual([]);
  });
});
