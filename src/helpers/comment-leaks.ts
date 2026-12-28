import type { Vault } from 'obsidian';
import { publishesCodeComment, stripFrontmatter, stripObsidianComments } from './utils';

// Dataview also indexes the fields, tags and links written inside %% comments, and its results do
// not say so. The names found in comments are therefore looked up in each query and its result.
// When in doubt, the user is warned.

export interface RenderedQuery {
  query: string;
  markdown: string;
}

export interface CommentData {
  note: string;
  fields: Set<string>;
  tags: Set<string>;
  links: Set<string>;
}

const NAME = String.raw`[0-9\p{L}_\-\p{Extended_Pictographic}\p{RI}\p{EMod}\uFE0F\u200D]+`;
const NAMES = new RegExp(NAME, 'gu');
// An object is written as `name: value`, or `<b>name</b>: value` in a table, so this finds the
// fields of a whole page or list item.
const LABELS = new RegExp(`${NAME}(?=(?:</b>)?\\s*:)`, 'gu');
const STRINGS = /"((?:\\.|[^"\\])*)"/g;
const TAGS = /#[^\s#,;.:!?'"`()[\]{}<>|\\]+/g;
const LINKS = /\[\[([^[\]|#]+)|\]\(([^()#]+)/g;

// Dataview reads these as fields of a task.
const TASK_DATES: Array<[RegExp, string]> = [
  [/\u{2795}/u, 'created'],
  [/[\u{1F4C5}\u{1F4C6}\u{1F5D3}]/u, 'due'],
  [/\u{2705}/u, 'completion'],
  [/[\u{23F3}\u{231B}]/u, 'scheduled'],
  [/\u{1F6EB}/u, 'start'],
];

/** The form of a field name that Dataview accepts in a query: `My Key` is `my-key`. */
function canonicalName(name: string) {
  return name
    .toLowerCase()
    .replace(/\s/g, '-')
    .replace(/[^0-9\p{L}_\-\p{Extended_Pictographic}\p{RI}]/gu, '');
}

function matchAll(text: string, pattern: RegExp) {
  return Array.from(text.matchAll(pattern), match => match.slice(1).find(Boolean) ?? match[0]);
}

function linkName(target: string) {
  const path = target.replace(/%20/g, ' ').trim();
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
}

export function parseCommentData(note: string, content: string): CommentData {
  const data: CommentData = { note, fields: new Set(), tags: new Set(), links: new Set() };
  if (!content.includes('%%')) return data;

  // A comment in code at the start of a note is still read as hidden, so that it is warned about.
  const body = publishesCodeComment(content) ? content.trimStart() : stripFrontmatter(content);
  for (const text of stripObsidianComments(body).hidden) {
    if (text.includes('::')) {
      const names = matchAll(text, /[[(]([^[\]()]*?)::/g);
      // A field that takes the whole line can start with list markers or other markdown.
      names.push(text.slice(0, text.indexOf('::')).replace(/^[^0-9\p{L}_]+/u, ''));
      for (const name of names) data.fields.add(canonicalName(name.trim()));
    }
    for (const [emoji, name] of TASK_DATES) {
      if (emoji.test(text)) data.fields.add(name);
    }
    for (const tag of matchAll(text, TAGS)) data.tags.add(tag.toLowerCase());
    for (const link of matchAll(text, LINKS)) data.links.add(linkName(link));
  }

  data.fields.delete('');
  data.links.delete('');
  // Dataview takes `file.day` from a field with one of these names.
  if (data.fields.has('date')) data.fields.add('day');
  return data;
}

/** Collects what the notes of the vault have inside comments. */
export async function readCommentData(vault: Vault) {
  const notes: CommentData[] = [];
  const unreadable: string[] = [];
  await Promise.all(
    vault.getMarkdownFiles().map(async file => {
      try {
        const data = parseCommentData(file.basename, await vault.cachedRead(file));
        if (data.fields.size || data.tags.size || data.links.size) notes.push(data);
      } catch (error) {
        console.error(error);
        unreadable.push(file.basename);
      }
    }),
  );
  return { notes, unreadable };
}

function describe(subject: string, notes: Set<string>) {
  const names = [...notes].sort().map(note => `"${note}"`);
  const shown = names.slice(0, 3).join(', ');
  const more = names.length > 3 ? ` and ${names.length - 3} more` : '';
  return `${subject} is written inside a %% comment in ${shown}${more}.`;
}

/** Describes what may come from a comment. A value is never part of the text. */
export function findCommentLeaks(rendered: RenderedQuery[], notes: CommentData[]) {
  const found = new Map<string, Set<string>>();
  const add = (subject: string, note: string) => {
    found.set(subject, (found.get(subject) ?? new Set()).add(note));
  };

  for (const { query, markdown } of rendered) {
    const used = new Set(
      [
        // `1-mood` is a subtraction, so the name is also looked up without its start.
        ...matchAll(query, NAMES).flatMap(name => [name, name.replace(/^[\d-]+/, '')]),
        ...matchAll(query, STRINGS),
        ...matchAll(markdown, LABELS),
      ].map(canonicalName),
    );
    const shownTags = new Set(matchAll(markdown, TAGS).map(tag => tag.toLowerCase()));

    // `FROM outgoing([[note]])` lists the links of a note as well.
    const showsLinks = used.has('outlinks') || used.has('outgoing');

    for (const { note, fields, tags, links } of notes) {
      for (const field of fields) if (used.has(field)) add(`"${field}"`, note);
      if ([...tags].some(tag => shownTags.has(tag))) add('A tag', note);
      if (showsLinks && [...links].some(link => markdown.includes(link))) {
        add('A link', note);
      }
    }
  }

  return [...found].map(([subject, names]) => describe(subject, names));
}
