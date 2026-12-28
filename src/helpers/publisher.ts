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
import { CODE, maskCode, maskIndentedCode } from './comments';
import { type RenderedQuery, findCommentLeaks, readCommentData } from './comment-leaks';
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

/**
 * `CODE` in the indented code that has a dataview example, spaces elsewhere. `indented` is what
 * `maskIndentedCode` gives for the text. Blank lines do not end the code.
 */
function maskExampleCode(text: string, indented: string) {
  let result = '';
  let start = 0;
  let end = 0;
  const endCode = () => {
    const code = text.slice(start, end);
    result += code.includes('```dataview') ? CODE.repeat(code.length) : ' '.repeat(code.length);
  };
  for (const line of indented.split(/(?<=\n)/)) {
    const next = end + line.length;
    if (!line.includes(CODE) && !/^[\s>]*$/.test(line)) {
      endCode();
      result += ' '.repeat(line.length);
      start = next;
    }
    end = next;
  }
  endCode();
  return result;
}

export class Publisher {
  /** What the user should know before publishing. Kept apart from the post, which is sent to Steem. */
  warnings: string[] = [];
  /** The images of the generated post, whose own text still has the embeds. */
  images: PostImages = { parts: [], listed: [], skipped: [] };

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
    // A query result before an example can make its code read as text, but it stays code.
    const mask = Array.from(maskCode(body).split(''), (char, index) =>
      rendered.examples[index] === CODE ? CODE : char,
    ).join('');
    this.images = await this.findImages(body, file, mask);
    body = await this.renderLinksToFullPath(body, file, mask);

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
   * Runs the queries, except those in indented code. `examples` is what `maskExampleCode` gives for
   * the note, moved along with its text.
   */
  async renderDataViews(text: string, file: TFile) {
    const dataViewRegex = /```dataview(.+?)```/gms;
    const code = maskIndentedCode(text);
    const examples = maskExampleCode(text, code);

    const rendered: RenderedQuery[] = [];
    let result = '';
    let kept = '';
    let position = 0;
    let match: RegExpExecArray | null;
    while ((match = dataViewRegex.exec(text))) {
      const [block, query] = match;
      const { index } = match;
      // The example can end at the opening fence of a real query, which is looked for again.
      if (code[index] === CODE) {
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
          result += text.slice(position, index) + content;
          kept += examples.slice(position, index) + ' '.repeat(content.length);
          position = index + block.length;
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
    return {
      text: result + text.slice(position),
      examples: kept + examples.slice(position),
    };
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
  async renderLinksToFullPath(text: string, file: TFile, mask = maskCode(text)): Promise<string> {
    let result = '';
    let position = 0;

    const linkedFileRegex = /\[\[(.*?)\]\]/g;
    // Brackets in code open no link. The mask itself would also hide escaped characters.
    const visible = text.replace(/\[/g, (char, index: number) =>
      mask[index] === CODE ? CODE : char,
    );
    const linkedFileMatches = [...visible.matchAll(linkedFileRegex)];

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
          if (linkedFile?.extension === 'md') {
            const frontmatter = this.plugin.app.metadataCache.getFileCache(linkedFile)?.frontmatter;
            if (frontmatter && 'permlink' in frontmatter) {
              const { permlink, title, url } = frontmatter;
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
        } catch (err) {
          console.error(err);
          continue;
        }
      }
    }

    return result + text.slice(position);
  }
}
