/**
 * Run inside the artifact's srcdoc sandbox, before the code of the page. The
 * sandbox blocks browser storage, the `submit` event, and the clipboard. A page
 * that uses one of them usually stops with an error. This script gives the page
 * replacements that need no more permissions:
 *
 * - `localStorage` and `sessionStorage` keep values until the document closes.
 * - A form checks its fields and sends its `submit` event. It never sends its
 *   data to an address.
 * - `navigator.clipboard` writes text with the copy command of the document. It
 *   does not read.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installBrowserFunctions(): void {
  /** A page without types gives also a number or null, and storage keeps its text. */
  type Text = string | number | boolean | null;
  const unsentForm =
    "A form does not send its data in Review. Use the submit event and the runtime of the server.";
  const refusedClipboard = "Review did not allow the clipboard.";
  /** The usual limit of a browser for one origin. */
  const maximumStorageLength = 5_000_000;

  const createStorage = (): Storage => {
    const values = new Map<string, string>();
    const write = (key: string, value: string): void => {
      let length = key.length + value.length;
      for (const [other, stored] of values) {
        if (other !== key) length += other.length + stored.length;
      }
      if (length > maximumStorageLength) {
        throw new DOMException("The storage of this page is full.", "QuotaExceededError");
      }
      values.set(key, value);
    };
    const functions = new Map<string, Storage["getItem" | "key" | "removeItem" | "setItem"] | Storage["clear"]>([
      ["clear", () => values.clear()],
      ["getItem", (key: Text) => values.get(String(key)) ?? null],
      ["key", (index: number) => [...values.keys()][index] ?? null],
      ["removeItem", (key: Text) => {
        values.delete(String(key));
      }],
      ["setItem", (key: Text, value: Text) => write(String(key), String(value))],
    ]);
    // A page can also use the names as properties, such as localStorage.theme.
    const target: Storage = Object.create(Storage.prototype);
    return new Proxy(target, {
      defineProperty: (_, key, {value}) => {
        write(String(key), String(value));
        return true;
      },
      deleteProperty: (_, key) => {
        values.delete(String(key));
        return true;
      },
      get: (_, key) => {
        if (key === "length") return values.size;
        if (key === Symbol.toStringTag) return "Storage";
        return functions.get(String(key)) ?? values.get(String(key));
      },
      getOwnPropertyDescriptor: (_, key) => {
        const value = values.get(String(key));
        return value === undefined
          ? undefined
          : {configurable: true, enumerable: true, value, writable: true};
      },
      has: (_, key) =>
        key === "length" || functions.has(String(key)) || values.has(String(key)),
      ownKeys: () => [...values.keys()],
      set: (_, key, value) => {
        write(String(key), String(value));
        return true;
      },
    });
  };
  for (const name of ["localStorage", "sessionStorage"]) {
    Object.defineProperty(window, name, {configurable: true, value: createStorage()});
  }

  const submit = (form: HTMLFormElement, submitter: HTMLElement | null): void => {
    const checks = !form.noValidate && submitter?.hasAttribute("formnovalidate") !== true;
    if (!form.isConnected || (checks && !form.reportValidity())) return;
    const event = new SubmitEvent("submit", {bubbles: true, cancelable: true, submitter});
    if (!form.dispatchEvent(event)) return;
    const method = submitter?.getAttribute("formmethod") ?? form.getAttribute("method") ?? "";
    const dialog = form.closest("dialog");
    if (method.toLowerCase() === "dialog" && dialog !== null) {
      dialog.close(submitter?.getAttribute("value") ?? undefined);
      return;
    }
    console.error(unsentForm);
  };
  // A page can stop a click before it reaches the window, so this listener is
  // the first one. It decides after all listeners of the page had the event.
  let submittedByBrowser: EventTarget | null = null;
  const later = (event: Event, form: HTMLFormElement, submitter: HTMLElement | null): void => {
    submittedByBrowser = null;
    window.setTimeout(() => {
      if (event.defaultPrevented || submittedByBrowser === form) return;
      submit(form, submitter);
    });
  };
  window.addEventListener("submit", (event) => {
    if (event.isTrusted) submittedByBrowser = event.target;
  }, {capture: true});
  window.addEventListener("click", (event) => {
    // The path also has the button of an open shadow tree.
    for (const element of event.composedPath()) {
      if (!(element instanceof HTMLButtonElement || element instanceof HTMLInputElement)) continue;
      const {disabled, form, type} = element;
      if (form !== null && !disabled && (type === "submit" || type === "image")) {
        later(event, form, element);
      }
      return;
    }
  }, {capture: true});
  const otherTypes = new Set([
    "button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit",
  ]);
  // With a submit button, the browser makes a click for the Enter key.
  window.addEventListener("keydown", (event) => {
    const [field] = event.composedPath();
    if (event.key !== "Enter" || event.isComposing || !(field instanceof HTMLInputElement)) return;
    const {form} = field;
    if (form === null || otherTypes.has(field.type)) return;
    const controls = [...form.elements];
    const hasButton = controls.some((control) =>
      (control instanceof HTMLButtonElement || control instanceof HTMLInputElement)
      && (control.type === "submit" || control.type === "image"));
    const textFields = controls.filter((control) =>
      control instanceof HTMLInputElement
      && control.type !== "hidden" && !otherTypes.has(control.type));
    if (!hasButton && textFields.length === 1) later(event, form, null);
  }, {capture: true});
  HTMLFormElement.prototype.requestSubmit = function requestSubmit(submitter = null) {
    submit(this, submitter);
  };

  const refused = (): DOMException =>
    new DOMException(refusedClipboard, "NotAllowedError");
  const writeText = async (text: Text): Promise<void> => {
    const focused = document.activeElement;
    const selection = document.getSelection();
    const ranges = Array.from(
      {length: selection?.rangeCount ?? 0},
      (_, index) => selection?.getRangeAt(index),
    );
    const area = document.createElement("textarea");
    area.value = String(text);
    area.readOnly = true;
    area.setAttribute("aria-hidden", "true");
    area.style.cssText = "position:fixed;inset-block-start:0;opacity:0;pointer-events:none";
    // The rest of the document cannot have the focus while a dialog is open.
    const dialogs = [...document.querySelectorAll("dialog:modal")];
    (focused?.closest("dialog:modal") ?? dialogs.at(-1) ?? document.body).append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (focused instanceof HTMLElement) focused.focus({preventScroll: true});
    if (selection !== null && ranges.length > 0) {
      selection.removeAllRanges();
      for (const range of ranges) if (range !== undefined) selection.addRange(range);
    }
    if (!copied) throw refused();
  };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      read: () => Promise.reject(refused()),
      readText: () => Promise.reject(refused()),
      write: async (items: readonly ClipboardItem[]) => {
        const item = items.find(({types}) => types.includes("text/plain"));
        if (item === undefined) throw refused();
        await writeText(await (await item.getType("text/plain")).text());
      },
      writeText,
    },
  });
}
