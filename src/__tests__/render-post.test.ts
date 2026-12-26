import { App, Component, MarkdownPostProcessorContext, MarkdownRenderer } from 'obsidian';
import { renderPost, takePost } from '../helpers/render-post';
import { addObsidianDom } from './helpers/dom';

vi.mock('obsidian', () => ({ MarkdownRenderer: { render: vi.fn() } }));

addObsidianDom();

const context = {} as MarkdownPostProcessorContext;
/** What the code of other plugins finds in the elements that it gets. */
const others = vi.fn<(html: string) => void>();

/** Does what Obsidian does: makes the HTML, and hands it to the post processors in their order. */
const answer = (html: string, processors = [takePost]) =>
  vi.mocked(MarkdownRenderer.render).mockImplementation(async (_app, _text, el) => {
    el.append(new DOMParser().parseFromString(html, 'text/html').body);
    for (const process of processors) void process(el, context);
    others(el.innerHTML);
  });

async function render(html: string) {
  answer(html);
  const body = (await renderPost({} as App, 'text', 'n.md', {} as Component)).firstElementChild;
  return body?.innerHTML;
}

beforeEach(() => others.mockClear());

describe('renderPost', () => {
  it('leaves nothing for the code of other plugins', async () => {
    const html = '<pre><code class="language-dataviewjs">run()</code></pre><code>$= run()</code>';
    expect(await render(html)).toBe(html);
    expect(others.mock.calls).toEqual([['']]);
  });

  it('refuses a post that other plugins could see', async () => {
    answer('<p>a</p>', []);
    await expect(renderPost({} as App, 'text', 'n.md', {} as Component)).rejects.toThrow('taken');
  });

  it('goes on when another plugin fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fail = () => {
      throw new Error('other');
    };
    answer('<p>a</p>', [takePost, fail]);
    const post = await renderPost({} as App, 'text', 'n.md', {} as Component);
    expect(post.textContent).toBe('a');
    expect(warn).toHaveBeenCalled();
  });

  it.each([
    ['<span class="internal-embed" src="Other.md"></span>', '![[Other.md]]'],
    ['<iframe src="https://a/b"></iframe>', 'https://a/b'],
    ['<object data="https://a/b"></object>', 'https://a/b'],
  ])('shows %s as text', async (html, text) => expect(await render(html)).toBe(text));

  it.each([
    ['https://a/b', 'https://a/b'],
    ['mailto:a@b', 'mailto:a@b'],
    ['/@me/post', 'https://steemit.com/@me/post'],
    ['//a/b', null],
    ['Other.md', null],
    ['#part', null],
    ['obsidian://open?vault=x', null],
    ['file:///etc', null],
  ])('links %s to %s', async (href, expected) => {
    answer(`<a class="internal-link" data-href="${href}" href="${href}">x</a>`);
    const link = (await renderPost({} as App, 'text', 'n.md', {} as Component)).querySelector('a');
    expect(link?.getAttribute('href')).toBe(expected);
    expect(link?.className).toBe('');
  });

  it('does not touch another note', () => {
    const el = document.createElement('div');
    el.textContent = 'a';
    void takePost(el, context);
    expect(el.textContent).toBe('a');
  });
});
