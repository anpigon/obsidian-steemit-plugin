import { FrontMatterCache, Notice, TFile, getLinkpath } from 'obsidian';
import type SteemitPlugin from '../main';
import { accountOf } from './note-account';
import { makeDefaultPermlink, stripFrontmatter, stripObsidianComments } from './utils';
import { stripValueComments } from './dataview';
import { type RenderedQuery, findCommentLeaks, readCommentData } from './comment-leaks';
import { hashOf } from './image-upload';
import {
  BodyPart,
  extensionOf,
  findEmbeds,
  IMAGE_TYPES,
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

export class Publisher {
  /** What the user should know before publishing. Kept apart from the post, which is sent to Steem. */
  warnings: string[] = [];
  /** The images of the generated post, whose own text still has the embeds. */
  images: PostImages = { parts: [], listed: [], skipped: [] };

  constructor(private readonly plugin: SteemitPlugin) {}

  async generate(file: TFile): Promise<SteemitPost> {
    const frontMatter = this.getFrontMatter(file);

    let body = await this.plugin.app.vault.read(file);
    body = stripFrontmatter(body);
    const { content, unclosed } = stripObsidianComments(body);
    if (unclosed) {
      new Notice('A %% comment is never closed, so everything after it is left out of the post.');
    }
    body = content;
    body = await this.renderDataViews(body, file);
    this.images = await this.findImages(body, file);
    body = await this.renderLinksToFullPath(body, file);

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

  async renderDataViews(text: string, file: TFile) {
    const dataViewRegex = /```dataview(.+?)```/gms;
    const matches = text.matchAll(dataViewRegex);
    if (!matches) return text;

    const rendered: RenderedQuery[] = [];
    let result = text.toString();
    for (const queryBlock of matches) {
      try {
        const block = queryBlock[0];
        const query = queryBlock[1];
        const dataview = (window as DataviewWindow).DataviewAPI;
        if (dataview) {
          const markdown = await queryMarkdown(dataview, query, file.path);
          const { content } = stripObsidianComments(markdown);
          result = result.replace(block, () => content);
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
        ...findCommentLeaks(rendered, notes),
        ...unreadable.map(name => `"${name}" could not be checked for private text.`),
      ];
    }
    return result;
  }

  /** Also finds the images that a Dataview query shows. Nothing is uploaded here. */
  private async findImages(text: string, file: TFile): Promise<PostImages> {
    const { vault, metadataCache } = this.plugin.app;
    const parts: BodyPart[] = [];
    const listed = new Map<string, ListedImage>();
    const skipped = new Map<string, string>();
    let position = 0;

    for (const { start, end, path, alt } of findEmbeds(text)) {
      const target = metadataCache.getFirstLinkpathDest(getLinkpath(path), file.path);
      const extension = target ? target.extension.toLowerCase() : extensionOf(path);
      if (!isImage(extension)) continue;
      if (!target) {
        skipped.set(path, 'not found');
        continue;
      }
      if (!Object.hasOwn(IMAGE_TYPES, extension)) {
        skipped.set(target.path, 'this type is not supported');
        continue;
      }

      let image = listed.get(target.path);
      if (!image) {
        try {
          const hash = hashOf(new Uint8Array(await vault.readBinary(target)));
          image = { path: target.path, extension, hash, url: this.plugin.imageUrls.get(hash) };
        } catch (error) {
          console.error(error);
          skipped.set(target.path, 'could not be read');
          continue;
        }
        listed.set(image.path, image);
      }
      parts.push(await this.renderLinksToFullPath(text.slice(position, start), file));
      parts.push({ alt: namesFile(alt, target.path) ? '' : alt, image });
      position = end;
    }
    parts.push(await this.renderLinksToFullPath(text.slice(position), file));

    return {
      parts,
      listed: [...listed.values()],
      skipped: Array.from(skipped, ([path, reason]) => ({ path, reason })),
    };
  }

  async renderLinksToFullPath(text: string, file: TFile): Promise<string> {
    let result = text.toString();

    const linkedFileRegex = /\[\[(.*?)\]\]/g;
    const linkedFileMatches = result.match(linkedFileRegex);

    if (linkedFileMatches) {
      for (const linkMatch of linkedFileMatches) {
        try {
          const textInsideBrackets = linkMatch.substring(
            linkMatch.indexOf('[') + 2,
            linkMatch.lastIndexOf(']') - 1,
          );
          let [linkedFileName, prettyName] = textInsideBrackets.split('|');

          prettyName = prettyName || linkedFileName;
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
            result = result.replace(linkMatch, () => prettyName);
          }
          if (linkedFile?.extension === 'md') {
            const frontmatter = this.plugin.app.metadataCache.getFileCache(linkedFile)?.frontmatter;
            if (frontmatter && 'permlink' in frontmatter) {
              const { permlink, title, url } = frontmatter;
              if (url) {
                result = result.replace(linkMatch, () => `[${title || prettyName}](${url})`);
              } else {
                // The account of the linked note, whichever account publishes this one.
                const account = accountOf(frontmatter, this.plugin.settings);
                result = result.replace(
                  linkMatch,
                  () => `[${title || prettyName}](/@${account}/${permlink})`,
                );
              }
            } else {
              // 내부 파일 링크가 tistoryPostUrl이 없는 경우 prettyName만 표시한다.
              result = result.replace(linkMatch, () => prettyName);
            }
          }
        } catch (err) {
          console.error(err);
          continue;
        }
      }
    }

    return result;
  }
}
