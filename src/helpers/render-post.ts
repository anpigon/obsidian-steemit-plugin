import { App, Component, MarkdownPostProcessor, MarkdownRenderer } from 'obsidian';

// Obsidian's renderer also runs the code of other plugins, such as a `dataviewjs` block, and loads
// the notes that are embedded. Both start from the finished HTML. So it is taken out before that,
// and they find nothing. What is taken out is only shown.

/** What was taken out of the elements that a post is rendered into. */
const taken = new WeakMap<HTMLElement, DocumentFragment>();

/** Before the post processors of all other plugins. */
export const FIRST = -Number.MAX_VALUE;

/** Has to be registered as the first post processor. Leaves all other notes alone. */
export const takePost: MarkdownPostProcessor = el => {
  const post = taken.get(el);
  while (post && el.firstChild) post.append(el.firstChild);
};

/** Shows as text what Steemit does not show either, and makes the links safe to click. */
function disarm(post: DocumentFragment) {
  for (const el of post.querySelectorAll('.internal-embed, iframe, object, embed')) {
    const address = el.getAttribute('src') ?? el.getAttribute('data') ?? '';
    el.replaceWith(el.matches('.internal-embed') ? `![[${address}]]` : address);
  }
  for (const link of post.querySelectorAll('a, area')) {
    const href = link.getAttribute('data-href') ?? link.getAttribute('href') ?? '';
    // A link to a post on Steemit can be written without the host.
    const url = href.replace(/^\/(?=[^/])/, 'https://steemit.com/');
    link.classList.remove('internal-link');
    if (/^(?:https?:\/\/|mailto:)/i.test(url)) {
      link.setAttribute('href', url);
      link.setAttribute('target', '_blank');
    } else {
      link.removeAttribute('href');
    }
  }
  for (const input of post.querySelectorAll('input, button, select, textarea')) {
    input.setAttribute('disabled', '');
  }
}

/** Renders the text of a post with Obsidian's renderer, without running anything in it. */
export async function renderPost(app: App, text: string, sourcePath: string, component: Component) {
  const el = createDiv();
  const post = createFragment();
  taken.set(el, post);
  try {
    await MarkdownRenderer.render(app, text, el, sourcePath, component);
  } catch (error) {
    // Another plugin can fail on the empty element.
    console.warn(error);
  }
  if (!post.hasChildNodes()) throw new Error('The post could not be taken from the renderer.');
  disarm(post);
  return post;
}
