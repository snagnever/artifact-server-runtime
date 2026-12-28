import {ArrowRight01Icon} from "@hugeicons/core-free-icons";
import {HugeiconsIcon} from "@hugeicons/react";
import {type ReactNode, useId, useState} from "react";

import {t} from "@/language/language";

const storageKey = "artifact-review-advanced";

function readStoredChoice(): boolean {
  try {
    return window.localStorage.getItem(storageKey) === "open";
  } catch {
    return false;
  }
}

function storeChoice(open: boolean): void {
  try {
    if (open) window.localStorage.setItem(storageKey, "open");
    else window.localStorage.removeItem(storageKey);
  } catch {
    // The choice applies until the reload if the browser blocks the storage.
  }
}

/**
 * The technical items of one screen. The section is closed at first, and the
 * browser keeps the last choice for each screen that has this section.
 */
export function AdvancedSection({children, inUse = false}: {
  readonly children: ReactNode;
  /** An item in the section has an effect now, so the section opens. */
  readonly inUse?: boolean;
}) {
  const [open, setOpen] = useState(() => inUse || readStoredChoice());
  // A section that is open from the start does not move.
  const [toggled, setToggled] = useState(false);
  const contentId = useId();
  const toggle = (): void => {
    storeChoice(!open);
    setOpen(!open);
    setToggled(true);
  };
  return (
    <div className="as-advanced">
      <button
        aria-controls={contentId}
        aria-expanded={open}
        className="as-advanced__toggle"
        onClick={toggle}
        type="button"
      >
        {t("Advanced")}
        <HugeiconsIcon aria-hidden="true" icon={ArrowRight01Icon} size={17} />
      </button>
      <div className="as-advanced__content" data-toggled={toggled} hidden={!open} id={contentId}>{open ? children : null}</div>
    </div>
  );
}
