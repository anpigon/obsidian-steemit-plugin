import type { App, TFile, TFolder } from 'obsidian';
import { createNote, noteName } from '../helpers/import-post';

vi.mock('obsidian', () => ({
  normalizePath: (path: string) => path.replace(/\/+/g, '/').replace(/^\//, '').normalize('NFC'),
  stringifyYaml: JSON.stringify,
  request: vi.fn(),
}));

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe('noteName', () => {
  it.each([
    ['A title', 'A title'],
    ['한글 제목 🎉', '한글 제목 🎉'],
    ['a\\b/c:d*e?f"g<h>i|j#k^l[m]n', 'abcdefghijklmn'],
    ['한글: "인용" [태그] #1 / 🚀?', '한글 인용 태그 1 🚀'],
    ['line\nbreaks\r\nand\ttabs', 'line breaks and tabs'],
    ['bell\u0007 nul\u0000 del\u007f c1\u0085 end', 'bell nul del c1 end'],
    ['lone \ud800 surrogate', 'lone surrogate'],
    ['.hidden', 'hidden'],
    [' . ..hidden', 'hidden'],
    ['dots and spaces . . ', 'dots and spaces'],
    ['../../etc/passwd', 'etcpasswd'],
    ['CON', 'CON_'],
    ['nul', 'nul_'],
    ['Aux.txt', 'Aux_.txt'],
    ['PRN .log', 'PRN_ .log'],
    ['COM1', 'COM1_'],
    ['LPT9', 'LPT9_'],
    ['COM¹', 'COM¹_'],
    ['CONIN$', 'CONIN$_'],
    ['console', 'console'],
    ['COM10', 'COM10'],
    ['가족 👨‍👩‍👧', '가족 👨‍👩‍👧'],
  ])('turns %j into %j', (title, expected) => {
    expect(noteName(title, 'link')).toBe(expected);
  });

  it('writes Korean in the composed form', () => {
    expect(noteName('한글'.normalize('NFD'), 'link')).toBe('한글');
  });

  it.each(['', '   ', '...', '///???', '[[]]'])('uses the permlink for the title %j', title => {
    expect(noteName(title, 'my-permlink')).toBe('my-permlink');
  });

  it('has a name when neither the title nor the permlink gives one', () => {
    expect(noteName('?', '..')).toBe('Untitled');
  });

  it.each([
    ['a', 200],
    ['한', 66],
    ['🎉', 50],
    ['👨‍👩‍👧', 11],
    ['🇰🇷', 25],
  ])('cuts a long title of %s between characters', (character, count) => {
    const name = noteName(character.repeat(300), 'link');
    expect(name).toBe(character.repeat(count));
    expect(bytes(name)).toBeLessThanOrEqual(200);
  });

  it.each([
    ['a dot', `CON.${'a'.repeat(196)}`, `CON_.${'a'.repeat(195)}`],
    ['an emoji at the end', `nul.${'a'.repeat(192)}🎉`, `nul_.${'a'.repeat(192)}`],
    ['a dot at the end', `aux.${'a'.repeat(194)}.bc`, `aux_.${'a'.repeat(194)}`],
    ['a character that does not fit', `CON x${'\u0301'.repeat(100)}`, 'CON_'],
  ])('keeps a reserved name with %s within the limit', (_case, title, expected) => {
    const name = noteName(title, 'link');
    expect(name).toBe(expected);
    expect(bytes(name)).toBeLessThanOrEqual(200);
  });

  it('leaves no dot or space at the end of a cut name', () => {
    expect(noteName(`${'a'.repeat(198)}. b`, 'link')).toBe('a'.repeat(198));
  });
});

/** A folder on a disk that takes names that differ only in case or Unicode form as the same. */
function vaultWith(files: Record<string, string>, folderPath = 'Notes') {
  const disk = new Map(Object.entries(files));
  const same = (path: string) => path.normalize('NFC').toLowerCase();
  const exists = async (path: string) => [...disk.keys()].some(key => same(key) === same(path));
  const listed = Object.keys(files).map(path => ({ name: path.split('/').pop()! }));
  const folder = { path: folderPath, children: listed } as unknown as TFolder;
  const create = vi.fn(async (path: string, content: string) => {
    if (await exists(path)) throw new Error('File already exists.');
    disk.set(path, content);
    listed.push({ name: path.split('/').pop()! });
    return { path } as TFile;
  });
  const app = { vault: { create, adapter: { exists } } } as unknown as App;
  return { app, folder, disk, listed, create };
}

describe('createNote', () => {
  it('creates the note in the folder', async () => {
    const { app, folder, disk } = vaultWith({});
    const file = await createNote(app, folder, 'Title', 'new');
    expect(file?.path).toBe('Notes/Title.md');
    expect(disk.get('Notes/Title.md')).toBe('new');
  });

  it('creates the note in the root folder', async () => {
    const { app, folder } = vaultWith({}, '/');
    expect((await createNote(app, folder, 'Title', 'new'))?.path).toBe('Title.md');
  });

  it('adds numbers for names that exist, and changes none of those files', async () => {
    const files = { 'Notes/Title.md': 'first', 'Notes/Title 1.md': 'second' };
    const { app, folder, disk, create } = vaultWith(files);
    expect((await createNote(app, folder, 'Title', 'new'))?.path).toBe('Notes/Title 2.md');
    expect((await createNote(app, folder, 'Title', 'again'))?.path).toBe('Notes/Title 3.md');
    expect(Object.fromEntries(disk)).toMatchObject(files);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['upper and lower case', 'title.MD', 'Title'],
    ['the Unicode form of the file', '한글.md'.normalize('NFD'), '한글'],
    ['the Unicode form of the name', 'Café.md', 'Café'.normalize('NFD')],
    ['a letter with two capitals', 'STRASSE.md', 'straße'],
  ])('counts a name that differs only in %s as taken', async (_case, existing, name) => {
    const { app, folder, disk, create } = vaultWith({ [`Notes/${existing}`]: 'old' });
    const file = await createNote(app, folder, name, 'new');
    expect(file?.path).toBe(`Notes/${name.normalize('NFC')} 1.md`);
    expect(create).toHaveBeenCalledTimes(1);
    expect(disk.get(`Notes/${existing}`)).toBe('old');
  });

  it('takes the next number when the file appears just before it is created', async () => {
    const { app, folder, disk } = vaultWith({});
    disk.set('Notes/title.md', 'synced');
    const file = await createNote(app, folder, 'Title', 'new');
    expect(file?.path).toBe('Notes/Title 1.md');
    expect(disk.get('Notes/title.md')).toBe('synced');
  });

  it('passes on an error that is not about an existing file', async () => {
    const { app, folder, create } = vaultWith({});
    create.mockRejectedValue(new Error('No space left.'));
    await expect(createNote(app, folder, 'Title', 'new')).rejects.toThrow('No space left.');
    expect(create).toHaveBeenCalledTimes(1);
  });
});
