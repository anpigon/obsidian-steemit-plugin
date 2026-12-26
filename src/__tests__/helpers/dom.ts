/** The parts of Obsidian's additions to HTMLElement that the publish window uses. */
interface ElementInfo {
  text?: string;
  cls?: string;
  href?: string;
  attr?: Record<string, string>;
}

export function addObsidianDom() {
  Object.assign(HTMLElement.prototype, {
    createEl(this: HTMLElement, tag: string, info: ElementInfo = {}) {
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
    setText(this: HTMLElement, text: string) {
      this.textContent = text;
    },
    empty(this: HTMLElement) {
      this.replaceChildren();
    },
    appendText(this: HTMLElement, text: string) {
      this.append(text);
    },
    toggleClass(this: HTMLElement, name: string, on: boolean) {
      this.classList.toggle(name, on);
    },
  });
}
