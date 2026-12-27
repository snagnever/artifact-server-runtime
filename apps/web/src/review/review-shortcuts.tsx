import {Dialog} from "@base-ui/react/dialog";
import {Cancel01Icon} from "@hugeicons/core-free-icons";
import {HugeiconsIcon} from "@hugeicons/react";
import {createContext, useEffect, useEffectEvent, useRef, useState} from "react";

import {t} from "@/language/language";

const storageKey = "artifact-review-single-key-shortcuts";

export const SingleKeyShortcuts = createContext(true);

function reviewShortcutBlocked(event: KeyboardEvent): boolean {
  if (
    event.defaultPrevented
    || event.isComposing
    || event.key === "Process"
    || event.altKey
    || event.ctrlKey
    || event.metaKey
    || (event.shiftKey && event.key !== "?")
  ) {
    return true;
  }

  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest([
    event.key === "Escape" ? "input:not([type=search])" : "input",
    "textarea",
    "select",
    "audio",
    "video",
    ".as-image-viewport",
    "[role='textbox']",
    "[role='combobox']",
    "[contenteditable]:not([contenteditable='false'])",
    "[role='dialog']",
    "[role='listbox']",
    "[role='menu']",
    "[role='radiogroup']",
    "[role='slider']",
    ...(event.key.startsWith("Arrow") ? ["[role='tablist']", "[role='separator']"] : []),
  ].join(", "))) {
    return true;
  }

  return document.querySelector([
    ".as-catalog-filter-popover[data-open]",
    "[data-slot='popover-content'][data-open]",
    "[role='dialog'][data-open]",
    "[role='listbox'][data-open]",
    "[role='menu'][data-open]",
  ].join(", ")) !== null;
}

type Command = "catalog" | "close" | "comment" | "focus" | "inspector" | "next" | "previous" | "search";

const commands = new Map<string, Command>([
  ["/", "search"], ["[", "catalog"], ["]", "inspector"], ["c", "comment"], ["f", "focus"],
  ["j", "next"], ["arrowdown", "next"], ["k", "previous"], ["arrowup", "previous"],
]);

/** The choice of the person for the shortcuts of one key, stored in the browser. */
export function useSingleKeyPreference() {
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem(storageKey) !== "off";
    } catch {
      return true;
    }
  });
  const change = (value: boolean): void => {
    setEnabled(value);
    try {
      localStorage.setItem(storageKey, value ? "on" : "off");
    } catch {
      // This tab still honours the user's choice when browser storage is unavailable.
    }
  };
  return {change, enabled};
}

/** Native controls and the document in the isolated frame keep their own keys. */
export function useReviewShortcuts(onCommand: (command: Command) => void) {
  const {change, enabled} = useSingleKeyPreference();
  const [open, setOpen] = useState(false);
  const origin = useRef<HTMLElement | null>(null);
  const show = (trigger: Element | null = document.activeElement): void => {
    origin.current = trigger instanceof HTMLElement ? trigger : null;
    setOpen(true);
  };
  const handle = useEffectEvent((event: KeyboardEvent) => {
    if (open || reviewShortcutBlocked(event)) return;
    const key = event.key.toLowerCase();
    if (key === "escape") {
      onCommand("close");
      return;
    }
    if (!enabled) return;
    if (key === "?") {
      event.preventDefault();
      show();
      return;
    }
    const command = commands.get(key);
    if (command === undefined) return;
    event.preventDefault();
    if (!event.repeat || command === "next" || command === "previous") onCommand(command);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handle(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  return {change, enabled, open, origin, setOpen, show};
}

export function ReviewKeyboardShortcuts({
  shortcuts: {change, enabled, open, origin, setOpen},
}: {
  readonly shortcuts: ReturnType<typeof useReviewShortcuts>;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(visible) => {
        // A preview with tabIndex -1 is a valid return point. The dialog's
        // automatic focus finder would go to its first tabbable child instead.
        if (!visible) origin.current?.focus({preventScroll: true});
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="as-confirm-dialog__backdrop" />
        <Dialog.Popup className="as-keyboard-shortcuts" finalFocus={false}>
          <header>
            <Dialog.Title className="as-keyboard-shortcuts__title">{t("Keyboard shortcuts")}</Dialog.Title>
            <Dialog.Close aria-label={t("Close shortcuts")} className="as-icon-button">
              <HugeiconsIcon aria-hidden="true" icon={Cancel01Icon} size={18} strokeWidth={1.8} />
            </Dialog.Close>
          </header>
          <div className="as-shortcut-list">
            <SingleKeyChoice change={change} enabled={enabled} />
            <ShortcutList />
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SingleKeyChoice({change, enabled}: ReturnType<typeof useSingleKeyPreference>) {
  return (
    <label>
      <input checked={enabled} onChange={(event) => change(event.currentTarget.checked)} type="checkbox" />
      {t("Enable single-key shortcuts")}
    </label>
  );
}

/** The keys of Review, for the dialog of the ? key and for Help in Settings. */
export function ShortcutList() {
  const apple = /Mac|iPhone|iPad/u.test(navigator.platform);
  return (
    <>
      <section aria-labelledby="review-shortcuts-navigation">
        <h3 id="review-shortcuts-navigation">{t("Navigate")}</h3>
        <dl>
          <div><dt>{t("Previous artifact")}</dt><dd><kbd>K</kbd><span>{t("or")}</span><kbd>↑</kbd></dd></div>
          <div><dt>{t("Next artifact")}</dt><dd><kbd>J</kbd><span>{t("or")}</span><kbd>↓</kbd></dd></div>
          <div><dt>{t("Search artifacts")}</dt><dd><kbd>/</kbd></dd></div>
          <div><dt>{t("Artifact catalog")}</dt><dd><kbd>[</kbd></dd></div>
          <div><dt>{t("Inspector or comments")}</dt><dd><kbd>]</kbd></dd></div>
          <div><dt>{t("Add a comment")}</dt><dd><kbd>C</kbd></dd></div>
          <div><dt>{t("Full screen")}</dt><dd><kbd>F</kbd></dd></div>
          <div><dt>{t("Keyboard shortcuts")}</dt><dd><kbd>?</kbd></dd></div>
        </dl>
      </section>
      <section aria-labelledby="review-shortcuts-always">
        <h3 id="review-shortcuts-always">{t("Always available")}</h3>
        <dl>
          <div><dt>{t("Back or close current layer")}</dt><dd><kbd>Esc</kbd></dd></div>
          <div><dt>{t("Reset focused panel width")}</dt><dd><kbd>Shift</kbd><span>+</span><kbd>Enter</kbd></dd></div>
          <div><dt>{t("Reveal hidden viewer controls")}</dt><dd><kbd>{apple ? "⌘" : "Ctrl"}</kbd><span>+</span><kbd>\</kbd></dd></div>
        </dl>
      </section>
    </>
  );
}
