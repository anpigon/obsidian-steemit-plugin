/** The parts of Obsidian's additions to the DOM that the plugin uses. */
interface ElementInfo {
  text?: string;
  cls?: string;
  href?: string;
  attr?: Record<string, string>;
}

export function addObsidianDom() {
  Object.assign(globalThis, {
    createDiv: () => document.createElement('div'),
    createFragment(build?: (el: DocumentFragment) => void) {
      const fragment = document.createDocumentFragment();
      build?.(fragment);
      return fragment;
    },
  });
  Object.assign(Node.prototype, {
    createEl(this: Node, tag: string, info: ElementInfo = {}) {
      const el = document.createElement(tag);
      if (info.text) el.textContent = info.text;
      if (info.cls) el.className = info.cls;
      if (info.href) el.setAttribute('href', info.href);
      for (const [name, value] of Object.entries(info.attr ?? {})) el.setAttribute(name, value);
      this.appendChild(el);
      return el;
    },
    createDiv(this: HTMLElement, info?: ElementInfo) {
      return this.createEl('div', info);
    },
    createSpan(this: HTMLElement, info?: ElementInfo) {
      return this.createEl('span', info);
    },
    setText(this: HTMLElement, text: string) {
      this.textContent = text;
    },
    empty(this: HTMLElement) {
      this.replaceChildren();
    },
    appendText(this: Node, text: string) {
      this.appendChild(document.createTextNode(text));
    },
    toggleClass(this: HTMLElement, name: string, on: boolean) {
      this.classList.toggle(name, on);
    },
  });
}
