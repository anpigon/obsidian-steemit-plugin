import { FrontMatterCache, Notice, TFile, getLinkpath } from 'obsidian';
import type SteemitPlugin from '../main';
import { makeDefaultPermlink, stripFrontmatter, stripObsidianComments } from './utils';
import { SteemitPost } from '../types';

interface DataviewWindow {
  DataviewAPI?: { tryQueryMarkdown(query: string, originFile: string): Promise<string> };
}

export class Publisher {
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

    let result = text.toString();
    for (const queryBlock of matches) {
      try {
        const block = queryBlock[0];
        const query = queryBlock[1];
        const dataview = (window as DataviewWindow).DataviewAPI;
        if (dataview) {
          const markdown = await dataview.tryQueryMarkdown(query, file.path);
          const { content } = stripObsidianComments(markdown);
          result = result.replace(block, () => content);
        }
      } catch (err) {
        console.error(err);
        new Notice(
          'Unable to render dataview query. Please update the dataview plugin to the latest version.',
        );
      }
    }
    return result;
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
                result = result.replace(
                  linkMatch,
                  () =>
                    `[${title || prettyName}](/@${this.plugin.settings?.username ?? ''}/${permlink})`,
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
