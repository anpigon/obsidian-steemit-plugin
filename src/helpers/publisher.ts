import { FrontMatterCache, Notice, TFile, getLinkpath } from 'obsidian';
import type SteemitPlugin from '../main';
import { accountOf } from './note-account';
import {
  makeDefaultPermlink,
  publishesCodeComment,
  stripFrontmatter,
  stripObsidianComments,
} from './utils';
import { stripValueComments } from './dataview';
import { CODE, ENDS_BLOCK, findLinesWithoutBlock, maskCode, maskIndentedCode } from './comments';
import { type RenderedQuery, findCommentLeaks, readCommentData } from './comment-leaks';
import { convertCalloutsAndHighlights } from './callouts';
import { readImage } from './image-upload';
import {
  BodyPart,
  extensionOf,
  findEmbeds,
  isImage,
  ListedImage,
  namesFile,
  PostImages,
} from './images';
import { linkHinter, LinkHints, noLinkHints } from './link-hints';
import { SteemitPost } from '../types';

type DataviewResult =
  | { type: 'list'; values: unknown[] }
  | { type: 'table'; headers: string[]; values: unknown[][] }
  | { type: 'task'; values: unknown }
  | { type: 'calendar'; values: unknown };

interface DataviewApi {
  tryQuery(query: string, originFile: string): Promise<DataviewResult>;
  markdownList(values: unknown[]): string;
  markdownTable(headers: string[], values: unknown[][]): string;
  markdownTaskList(values: unknown): string;
}

interface DataviewWindow {
  DataviewAPI?: DataviewApi;
}

// What can be before a block on its line: indent, quote marks and list markers.
const CONTAINER = /^(?:[ \t]|>|(?:[-*+]|\d+[.)])[ \t])*$/;
// The end of a block whose closing fence is indented by three at most.
const SHALLOW_END = /\n(?: {0,3}> ?)* {0,3}```$/;

// What can follow the backticks that end a block in a quote: more of them, and blank space.
const CLOSING_REST = /^(`*)[ \t\r]*(?=\n|$)/;

const QUOTE_MARK = /^[ \t]*>[ \t]?/;

/**
 * The query of a block in a quote, without the quote marks. Undefined if the block is not closed
 * in its quote, which ends at a line that does not only go on with the text before.
 */
function unquoteQuery(query: string, depth: number) {
  const [first, ...rest] = query.split('\n');
  const lines = [first];
  for (const [index, line] of rest.entries()) {
    let text = line;
    let marks = 0;
    for (; marks < depth && QUOTE_MARK.test(text); marks++) text = text.replace(QUOTE_MARK, '');
    // The last line is what is before the closing fence.
    const stays =
      index === rest.length - 1
        ? marks === depth && !text.trim()
        : marks === depth || (!!text.trim() && !ENDS_BLOCK.test(text));
    if (!stays) return;
    lines.push(text);
  }
  return lines.join('\n');
}

// Values are cleaned before rendering: a marker inside a rendered row can pair with another value's.
async function queryMarkdown(dataview: DataviewApi, query: string, originFile: string) {
  const result = await dataview.tryQuery(query, originFile);
  switch (result.type) {
    case 'list':
      return dataview.markdownList(stripValueComments(result.values));
    case 'table':
      return dataview.markdownTable(
        stripValueComments(result.headers),
        stripValueComments(result.values),
      );
    case 'task':
      return dataview.markdownTaskList(stripValueComments(result.values));
    default:
      throw new Error(`A ${result.type} query cannot be written as markdown.`);
  }
}

export class Publisher {
  /** What the user should know before publishing. Kept apart from the post, which is sent to Steem. */
  warnings: string[] = [];
  /** The images of the generated post, whose own text still has the embeds. */
  images: PostImages = { parts: [], listed: [], skipped: [] };
  /** The links and embeds of the post that lose something. */
  hints: LinkHints = noLinkHints();

  constructor(private readonly plugin: SteemitPlugin) {}

  async generate(file: TFile): Promise<SteemitPost> {
    const frontMatter = this.getFrontMatter(file);

    let body = await this.plugin.app.vault.read(file);
    this.warnings = publishesCodeComment(body)
      ? ['A %% comment inside code at the start of the note will be public.']
      : [];
    body = stripFrontmatter(body);
    const { content, unclosed } = stripObsidianComments(body);
    if (unclosed) {
      new Notice('A %% comment is never closed, so everything after it is left out of the post.');
    }
    const rendered = await this.renderDataViews(content, file);
    body = rendered.text;
    // A query result before indented code can make it read as text, but it stays code.
    const masked = Array.from(maskCode(body).split(''), (char, index) =>
      rendered.indented[index] === CODE ? CODE : char,
    ).join('');
    // From here on the text is what Steemit shows: the preview, the images and the post use it.
    const { text: converted, mask } = convertCalloutsAndHighlights(body, masked);
    body = converted;
    this.images = await this.findImages(body, file, mask);
    this.hints = noLinkHints();
    body = await this.renderLinksToFullPath(body, file, mask, this.hints);

    const text = (key: string) => {
      const value = frontMatter?.[key] as string | number | string[] | null | undefined;
      return value?.toString() ?? '';
    };
    const results = {
      category: text('category'),
      permlink: text('permlink') || makeDefaultPermlink(),
      title: text('title') || file.basename,
      tags: text('tags'),
      body,
    };
    return results;
  }

  getFrontMatter(file: TFile): FrontMatterCache | undefined {
    return this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
  }

  /**
   * Runs the queries that Obsidian runs. `indented` is what `maskIndentedCode` gives for the note
   * with its paragraphs, moved along with its text, and marks the code that a skipped block opens.
   */
  async renderDataViews(text: string, file: TFile) {
    const dataViewRegex = /```dataview(.+?)```/gms;
    const code = maskIndentedCode(text);
    const kept = maskIndentedCode(text, true);
    const { continuations, fenced } = findLinesWithoutBlock(text);
    /** Where a skipped block opens code in the result. */
    const reopened: number[] = [];

    const rendered: RenderedQuery[] = [];
    let result = '';
    let indented = '';
    let position = 0;
    // Set once a block in a paragraph or a quote is passed over, which the text used to be paired by.
    let passedOver = false;
    let match: RegExpExecArray | null;
    while ((match = dataViewRegex.exec(text))) {
      const [block, rawQuery] = match;
      const { index } = match;
      const lineStart = text.lastIndexOf('\n', index) + 1;
      const prefix = text.slice(lineStart, index);
      // Empty when the block follows other text.
      const container = CONTAINER.test(prefix) ? prefix : '';
      // Where Obsidian takes a %% there for a comment, running the query is what leaves it out.
      const continued = !!container && continuations.has(lineStart) && !block.includes('%%');
      const quoteDepth = container.split('>').length - 1;
      let query: string | undefined = rawQuery;
      let end = index + block.length;
      if (quoteDepth) {
        // A block on one line is inline code, which other text can follow.
        const rest = rawQuery.includes('\n') ? CLOSING_REST.exec(text.slice(end)) : undefined;
        end += rest?.[1].length ?? 0;
        query =
          rest === null || fenced.has(lineStart) ? undefined : unquoteQuery(rawQuery, quoteDepth);
      }
      // The end of an example or of an unclosed block can be the opening fence of a real query.
      passedOver ||= continued || query === undefined;
      // From then on, a block does not take the opening fence of the next one for its end.
      const takesNext = passedOver && text.startsWith('dataview', index + block.length);
      if (code[index] === CODE || continued || query === undefined || takesNext) {
        // In a paragraph, a closing fence that is not indented far opens a block of its own.
        if (
          continued &&
          SHALLOW_END.test(block) &&
          /^[ \t\r]*(\n|$)/.test(text.slice(index + block.length))
        ) {
          // A line feed right after the block is not where its last line starts.
          const closing = text.lastIndexOf('\n', index + block.length - 1) + 1;
          reopened.push(result.length + closing - position);
        }
        dataViewRegex.lastIndex = index + 1;
        continue;
      }
      try {
        // Another language, such as `dataviewjs`.
        if (/^\S/.test(query)) continue;
        const dataview = (window as DataviewWindow).DataviewAPI;
        if (dataview) {
          const markdown = await queryMarkdown(dataview, query, file.path);
          const { content } = stripObsidianComments(markdown);
          // Each line of the result gets the quote marks and the indent of the block, without
          // another list marker.
          const indent = container.replace(/[-*+]|\d+[.)]/g, marker => ' '.repeat(marker.length));
          const placed = content.replace(/\n/g, `\n${indent}`);
          result += text.slice(position, index) + placed;
          indented += kept.slice(position, index) + ' '.repeat(placed.length);
          position = end;
          rendered.push({ query, markdown: content });
        }
      } catch (err) {
        console.error(err);
        new Notice(
          'Unable to render dataview query. Please update the dataview plugin to the latest version.',
        );
      }
    }
    if (rendered.length) {
      const { notes, unreadable } = await readCommentData(this.plugin.app.vault);
      this.warnings = [
        ...this.warnings,
        ...findCommentLeaks(rendered, notes),
        ...unreadable.map(name => `"${name}" could not be checked for private text.`),
      ];
    }
    const output = result + text.slice(position);
    indented += kept.slice(position);
    for (const from of reopened) {
      const opened = maskCode(output.slice(from));
      indented =
        indented.slice(0, from) +
        // By UTF-16 units, as positions are counted. `Array.from` alone would go by characters.
        Array.from(opened.split(''), (char, i) => (char === CODE ? CODE : indented[from + i])).join(
          '',
        );
    }
    return { text: output, indented };
  }

  /** Also finds the images that a Dataview query shows. Nothing is uploaded here. */
  private async findImages(text: string, file: TFile, mask: string): Promise<PostImages> {
    const { vault, metadataCache } = this.plugin.app;
    const parts: BodyPart[] = [];
    const listed = new Map<string, ListedImage>();
    const skipped = new Map<string, string>();
    let position = 0;
    const textUntil = (end?: number) =>
      this.renderLinksToFullPath(text.slice(position, end), file, mask.slice(position, end));

    for (const { start, end, path, alt } of findEmbeds(text, mask)) {
      const target = metadataCache.getFirstLinkpathDest(getLinkpath(path), file.path);
      const extension = target ? target.extension.toLowerCase() : extensionOf(path);
      if (!isImage(extension)) continue;
      if (!target) {
        skipped.set(path, 'not found');
        continue;
      }

      let image = listed.get(target.path);
      if (!image) {
        try {
          const { type, hash } = await readImage(vault, target);
          image = { path: target.path, type, hash, url: this.plugin.imageUrls.get(hash) };
        } catch (error) {
          console.warn(error);
          skipped.set(target.path, (error as Error).message);
          continue;
        }
        listed.set(image.path, image);
      }
      parts.push(await textUntil(start));
      parts.push({ alt: namesFile(alt, target.path) ? '' : alt, image });
      position = end;
    }
    parts.push(await textUntil());

    return {
      parts,
      listed: [...listed.values()],
      skipped: Array.from(skipped, ([path, reason]) => ({ path, reason })),
    };
  }

  /** Leaves code as it is. `mask` is what `maskCode` gives for the text. */
  async renderLinksToFullPath(
    text: string,
    file: TFile,
    mask = maskCode(text),
    hints?: LinkHints,
  ): Promise<string> {
    let result = '';
    let position = 0;

    const linkedFileRegex = /\[\[(.*?)\]\]/g;
    // Brackets in code open no link. The mask itself would also hide escaped characters.
    const visible = text.replace(/\[/g, (char, index: number) =>
      mask[index] === CODE ? CODE : char,
    );
    const linkedFileMatches = [...visible.matchAll(linkedFileRegex)];
    const addHint = hints && linkHinter(hints, text, mask);

    if (linkedFileMatches.length) {
      for (const { index, 0: match } of linkedFileMatches) {
        const end = index + match.length;
        if (mask[end - 1] === CODE) continue;
        const linkMatch = text.slice(index, end);
        const replaceWith = (link: string) => {
          result += text.slice(position, index) + link;
          position = end;
        };
        try {
          const textInsideBrackets = linkMatch.substring(
            linkMatch.indexOf('[') + 2,
            linkMatch.lastIndexOf(']') - 1,
          );
          // Only the first pipe ends the name of the note.
          const [target, ...label] = textInsideBrackets.split('|');
          const prettyName = label.join('|') || target;
          let linkedFileName = target;

          if (linkedFileName.includes('#')) {
            const headerSplit = linkedFileName.split('#');
            linkedFileName = headerSplit[0];
          }
          const linkedFile = this.plugin.app.metadataCache.getFirstLinkpathDest(
            getLinkpath(linkedFileName),
            file.path,
          );
          if (!linkedFile) {
            // 내부 파일 링크가 없는 경우 prettyName만 표시한다.
            replaceWith(prettyName);
          }
          let published = false;
          if (linkedFile?.extension === 'md') {
            const frontmatter = this.plugin.app.metadataCache.getFileCache(linkedFile)?.frontmatter;
            const { permlink, title, url } = frontmatter ?? {};
            // A note template can leave `permlink` empty, and such a note is not published.
            if (frontmatter && 'permlink' in frontmatter && (url || (permlink ?? '') !== '')) {
              published = true;
              if (url) {
                replaceWith(`[${title || prettyName}](${url})`);
              } else {
                // The account of the linked note, whichever account publishes this one.
                const account = accountOf(frontmatter, this.plugin.settings);
                replaceWith(`[${title || prettyName}](/@${account}/${permlink})`);
              }
            } else {
              // 내부 파일 링크가 tistoryPostUrl이 없는 경우 prettyName만 표시한다.
              replaceWith(prettyName);
            }
          }
          addHint?.({ index, target, name: linkedFileName, file: linkedFile, published });
        } catch (err) {
          console.error(err);
          continue;
        }
      }
    }

    return result + text.slice(position);
  }
}
