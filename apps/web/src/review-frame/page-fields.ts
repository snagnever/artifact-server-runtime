import type {TypedField} from "./protocol.ts";

/** The message with which Review asks a page for the fields of the person. */
export const readFieldsMessageType = "as-page-read-fields";

/**
 * Run inside the artifact's srcdoc sandbox. When Review opens a new version of
 * a page, the document starts again and loses what the person typed. This
 * script gives those values to Review, and puts the values of the earlier
 * version in the controls of the new one.
 *
 * It reports only controls that the person changed. It never reads a password,
 * a code, the number of a card, a file, or a hidden field.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installPageFields(
  readMessageType: string,
  restored: readonly TypedField[],
): void {
  type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const controls = "input, select, textarea";
  const choiceTypes = new Set(["checkbox", "radio"]);
  const unreadTypes = new Set([
    "button", "file", "hidden", "image", "password", "reset", "submit",
  ]);
  const secretHints = /password|one-time-code|\bcc-/u;
  /** How long a page can take to create the controls that wait for a value. */
  const waitMilliseconds = 10_000;
  const changed = new Set<Control>();
  /** A page can show the text of a password, so its field stays secret. */
  const secrets = new WeakSet<Control>();

  const isControl = (target: EventTarget | null): target is Control =>
    target instanceof Element && target.matches(controls);
  const isReadable = (control: Control): boolean => {
    if (control.type === "password") secrets.add(control);
    return !secrets.has(control)
      && !unreadTypes.has(control.type)
      && !secretHints.test(control.getAttribute("autocomplete") ?? "");
  };
  const isChoice = (control: Control): control is HTMLInputElement =>
    choiceTypes.has(control.type);
  const nameOf = (control: Control): string => {
    if (control.id !== "") return `id ${control.id}`;
    const choice = isChoice(control) ? ` ${control.value}` : "";
    if (control.name !== "") return `name ${control.type} ${control.name}${choice}`;
    const text = control.getAttribute("aria-label")
      ?? control.labels?.[0]?.textContent.trim()
      ?? control.getAttribute("placeholder")
      ?? "";
    return text === "" ? "" : `text ${control.type} ${text}${choice}`;
  };
  /** Find each control. Controls with the same name differ in their order. */
  const controlsByKey = (): Map<string, Control> => {
    const found = new Map<string, Control>();
    const counts = new Map<string, number>();
    for (const control of document.querySelectorAll(controls)) {
      if (!isControl(control) || !isReadable(control)) continue;
      const name = nameOf(control).slice(0, 400);
      if (name === "") continue;
      const count = counts.get(name) ?? 0;
      counts.set(name, count + 1);
      found.set(`${name} ${count}`, control);
    }
    return found;
  };
  const read = (): TypedField[] => {
    const fields: TypedField[] = [];
    for (const [key, control] of controlsByKey()) {
      if (!changed.has(control)) continue;
      fields.push({
        checked: isChoice(control) ? control.checked : null,
        key,
        values: control instanceof HTMLSelectElement
          ? Array.from(control.selectedOptions, (option) => option.value)
          : [control.value],
      });
    }
    return fields;
  };
  /** Return whether the control has the value now. */
  const write = (control: Control, field: TypedField): boolean => {
    let differs = false;
    if (control instanceof HTMLSelectElement) {
      const options = Array.from(control.options);
      if (!field.values.every((value) => options.some((option) => option.value === value))) {
        return false;
      }
      for (const option of options) {
        const selected = field.values.includes(option.value);
        if (option.selected === selected) continue;
        option.selected = selected;
        differs = true;
      }
    } else if (isChoice(control)) {
      if (field.checked === null) return false;
      differs = control.checked !== field.checked;
      control.checked = field.checked;
    } else {
      const [value = ""] = field.values;
      differs = control.value !== value;
      control.value = value;
    }
    changed.add(control);
    if (differs) {
      // The code of the page reads the value as it does after a key.
      control.dispatchEvent(new Event("input", {bubbles: true}));
      control.dispatchEvent(new Event("change", {bubbles: true}));
    }
    return true;
  };

  const remember = (event: Event): void => {
    if (!event.isTrusted || !isControl(event.target)) return;
    // This call also remembers a password field before its type changes.
    if (isReadable(event.target)) changed.add(event.target);
  };
  window.addEventListener("focusin", (event) => {
    if (isControl(event.target)) isReadable(event.target);
  }, {capture: true});
  window.addEventListener("input", remember, {capture: true});
  window.addEventListener("change", remember, {capture: true});

  window.addEventListener("message", (event: MessageEvent<unknown>): void => {
    const [port] = event.ports;
    if (event.source !== window.parent || port === undefined) return;
    if (event.data !== readMessageType) return;
    port.postMessage(read());
    port.close();
  });

  const waiting = new Map(restored.map((field) => [field.key, field]));
  const restore = (): void => {
    if (waiting.size === 0) return;
    const found = controlsByKey();
    for (const [key, field] of waiting) {
      const control = found.get(key);
      if (control === undefined) continue;
      if (changed.has(control) || write(control, field)) waiting.delete(key);
    }
  };
  if (waiting.size === 0) return;
  const start = (): void => {
    restore();
    const observer = new MutationObserver(restore);
    observer.observe(document.documentElement, {childList: true, subtree: true});
    window.setTimeout(() => observer.disconnect(), waitMilliseconds);
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", () => window.setTimeout(start), {once: true});
}
