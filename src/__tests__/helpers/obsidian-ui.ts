/** The runtime parts of Obsidian that the publish window uses. The package ships types only. */
export function obsidianUi(notice: (message: string) => void) {
  class Text {
    inputEl = document.createElement('input');
    setValue(value: string) {
      this.inputEl.value = value;
      return this;
    }
    setPlaceholder() {
      return this;
    }
    setDisabled(disabled: boolean) {
      this.inputEl.disabled = disabled;
      return this;
    }
    onChange(listener: (value: string) => void) {
      this.inputEl.addEventListener('input', () => listener(this.inputEl.value));
      return this;
    }
  }
  class Dropdown {
    selectEl = document.createElement('select');
    addOption(value: string, text: string) {
      this.selectEl.add(new Option(text, value));
      return this;
    }
    addOptions(options: Record<string, string>) {
      for (const [value, text] of Object.entries(options)) this.addOption(value, text);
      return this;
    }
    setValue(value: string) {
      this.selectEl.value = value;
      return this;
    }
    setDisabled(disabled: boolean) {
      this.selectEl.disabled = disabled;
      return this;
    }
    onChange(listener: (value: string) => void) {
      this.selectEl.addEventListener('change', () => listener(this.selectEl.value));
      return this;
    }
  }
  class Toggle {
    toggleEl = document.createElement('input');
    constructor() {
      this.toggleEl.type = 'checkbox';
    }
    setValue(value: boolean) {
      this.toggleEl.checked = value;
      return this;
    }
    setDisabled(disabled: boolean) {
      this.toggleEl.disabled = disabled;
      return this;
    }
    onChange(listener: (value: boolean) => void) {
      this.toggleEl.addEventListener('change', () => listener(this.toggleEl.checked));
      return this;
    }
  }
  class Button {
    buttonEl = document.createElement('button');
    setButtonText(text: string) {
      this.buttonEl.textContent = text;
      return this;
    }
    setDisabled(disabled: boolean) {
      this.buttonEl.disabled = disabled;
      return this;
    }
    setCta() {
      this.buttonEl.classList.add('mod-cta');
      return this;
    }
    onClick(listener: () => void) {
      this.buttonEl.addEventListener('click', listener);
      return this;
    }
  }
  class Setting {
    el = document.createElement('div');
    settingEl = this.el;
    descEl = document.createElement('p');
    controlEl = document.createElement('div');
    components: { setDisabled?: (disabled: boolean) => unknown }[] = [];
    constructor(parent: HTMLElement) {
      parent.append(this.el);
      this.el.append(this.descEl, this.controlEl);
    }
    setName(name: string) {
      this.el.dataset.name = name;
      return this;
    }
    setDesc(text: string) {
      this.descEl.textContent = text;
      return this;
    }
    setClass() {
      return this;
    }
    setDisabled(disabled: boolean) {
      for (const component of this.components) component.setDisabled?.(disabled);
      return this;
    }
    addText(build: (text: Text) => void) {
      const text = new Text();
      this.controlEl.append(text.inputEl);
      build(text);
      return this;
    }
    addDropdown(build: (dropdown: Dropdown) => void) {
      const dropdown = new Dropdown();
      this.components.push(dropdown);
      this.controlEl.append(dropdown.selectEl);
      build(dropdown);
      return this;
    }
    addToggle(build: (toggle: Toggle) => void) {
      const toggle = new Toggle();
      this.controlEl.append(toggle.toggleEl);
      build(toggle);
      return this;
    }
    addButton(build: (button: Button) => void) {
      const button = new Button();
      this.controlEl.append(button.buttonEl);
      build(button);
      return this;
    }
  }
  return {
    Modal: class {
      modalEl = document.createElement('div');
      titleEl = document.createElement('div');
      contentEl = document.createElement('div');
      constructor(readonly app: object) {}
      onOpen() {}
      onClose() {}
      open() {
        this.onOpen();
      }
      close() {
        this.onClose();
      }
    },
    Setting,
    AbstractInputSuggest: class {},
    Component: class {
      load() {}
      unload() {}
    },
    MarkdownRenderer: { render: vi.fn() },
    Notice: class {
      constructor(message: string | DocumentFragment) {
        const text = typeof message === 'string' ? message : (message.textContent ?? '');
        if (text) notice(text);
      }
      setMessage(message: string) {
        notice(message);
      }
      hide() {}
    },
    request: vi.fn(),
    requestUrl: vi.fn(),
  };
}
