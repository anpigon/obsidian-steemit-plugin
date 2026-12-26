/** A vault in memory, with the parts of Obsidian that reading and creating notes use. */
export class TFile {
  constructor(
    public path: string,
    public content = '',
  ) {}
  get name() {
    return this.path.slice(this.path.lastIndexOf('/') + 1);
  }
  get extension() {
    return this.name.includes('.') ? this.name.slice(this.name.lastIndexOf('.') + 1) : '';
  }
}

export class TFolder {
  children: (TFile | TFolder)[] = [];
  constructor(public path: string) {}
  get name() {
    return this.path.slice(this.path.lastIndexOf('/') + 1);
  }
}

const normalizePath = (path: string) =>
  path
    .replace(/[\\/]+/g, '/')
    .replace(/^\/|\/$/g, '')
    .normalize('NFC') || '/';

function getFrontMatterInfo(content: string) {
  const match = /^---\n([\s\S]*?)\n?---(\n|$)/.exec(content);
  return { exists: !!match, frontmatter: match?.[1] ?? '' };
}

/** JSON is also YAML. What Obsidian writes and reads is checked in the app. */
const parseYaml = (yaml: string) => (yaml.trim() ? (JSON.parse(yaml) as unknown) : null);

export function vaultModule() {
  return {
    TFile,
    TFolder,
    normalizePath,
    getFrontMatterInfo,
    parseYaml,
    stringifyYaml: (value: unknown) => `${JSON.stringify(value)}\n`,
  };
}

export class FakeVault {
  private readonly root = new TFolder('/');
  /** Whether Obsidian has read the properties of the notes. */
  cacheReady = true;
  /** Names of notes that cannot be created. */
  readonly failing = new Set<string>();

  private all(folder = this.root): (TFile | TFolder)[] {
    return folder.children.flatMap(child =>
      child instanceof TFolder ? [child, ...this.all(child)] : [child],
    );
  }

  folder(path: string) {
    return this.all().find(
      (item): item is TFolder => item instanceof TFolder && item.path === path,
    );
  }

  files() {
    return this.all().flatMap(item => (item instanceof TFile ? [item.path] : []));
  }

  read(path: string) {
    const file = this.all().find(item => item.path === path);
    if (!(file instanceof TFile)) throw new Error(`No file ${path}`);
    return file.content;
  }

  snapshot() {
    return Object.fromEntries(this.files().map(path => [path, this.read(path)]));
  }

  add(path: string, content: string) {
    const names = path.split('/').slice(0, -1);
    let folder = this.root;
    for (let index = 1; index <= names.length; index++) {
      const at = names.slice(0, index).join('/');
      folder = this.folder(at) ?? this.addFolder(folder, at);
    }
    folder.children.push(new TFile(path, content));
  }

  private addFolder(parent: TFolder, path: string) {
    const folder = new TFolder(path);
    parent.children.push(folder);
    return folder;
  }

  readonly app = {
    vault: {
      getRoot: () => this.root,
      createFolder: (path: string) => {
        const parent = path.slice(0, Math.max(path.lastIndexOf('/'), 0));
        const folder = this.addFolder(parent ? this.folder(parent)! : this.root, path);
        return Promise.resolve(folder);
      },
      create: (path: string, content: string) => {
        const name = path.slice(path.lastIndexOf('/') + 1, -'.md'.length);
        if (this.failing.has(name)) return Promise.reject(new Error('Disk full'));
        this.add(path, content);
        return Promise.resolve(new TFile(path, content));
      },
      cachedRead: (file: TFile) => Promise.resolve(file.content),
      adapter: { exists: () => Promise.resolve(false) },
    },
    metadataCache: {
      getFileCache: (file: TFile) => {
        if (!this.cacheReady) return null;
        const { exists, frontmatter } = getFrontMatterInfo(file.content);
        try {
          return { frontmatter: exists ? (parseYaml(frontmatter) ?? undefined) : undefined };
        } catch {
          return { frontmatter: undefined };
        }
      },
    },
  } as never;
}
