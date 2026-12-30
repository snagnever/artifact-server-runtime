import {Tooltip} from "@base-ui/react/tooltip";
import {useEffect, useRef, useState} from "react";

import {t} from "@/language/language";
import {errorText} from "@/lib/presentation";

import {ReviewHint} from "./review-hint.tsx";

/** The server has the same limit. */
export const maximumNameLength = 200;

/**
 * The name of the open artifact. A click changes it to a field in the same
 * place. Enter, or a click at another place, saves the new name.
 */
export function ArtifactName({name, onRename}: {
  readonly name: string;
  /** Null for a person who cannot change the artifact. */
  readonly onRename: ((name: string) => Promise<void>) | null;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const returnsFocus = useRef(false);
  const editing = draft !== null;

  useEffect(() => {
    if (editing) field.current?.select();
    else if (returnsFocus.current) {
      returnsFocus.current = false;
      button.current?.focus({preventScroll: true});
    }
  }, [editing]);

  if (onRename === null) return <span className="as-artifact-name" title={name}>{name}</span>;

  const close = (byKeyboard: boolean): void => {
    returnsFocus.current = byKeyboard;
    setError(null);
    setDraft(null);
  };
  const save = async (byKeyboard: boolean): Promise<void> => {
    if (draft === null || busy) return;
    const next = draft.trim();
    if (next === "" || next === name) {
      close(byKeyboard);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onRename(next);
      close(byKeyboard);
    } catch (caught) {
      setError(caught instanceof Error ? errorText(caught) : t("The name could not be changed."));
    } finally {
      setBusy(false);
    }
  };

  if (draft === null) {
    return (
      <ReviewHint hint={t("Rename “{name}”", {name})}>
        <button
          aria-description={t("Rename")}
          className="as-artifact-name as-artifact-name--button"
          onClick={() => setDraft(name)}
          ref={button}
          type="button"
        >
          {name}
        </button>
      </ReviewHint>
    );
  }
  return (
    <Tooltip.Root open={error !== null}>
      <Tooltip.Trigger
        render={(
          <input
            aria-busy={busy}
            aria-invalid={error !== null}
            aria-label={t("Name of the artifact")}
            autoComplete="off"
            className="as-artifact-name as-artifact-name--field"
            maxLength={maximumNameLength}
            onBlur={() => {
              // Another window took the keyboard. The person comes back to the field.
              if (document.activeElement !== field.current) void save(false);
            }}
            onChange={(event) => {
              setDraft(event.currentTarget.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                void save(true);
              } else if (event.key === "Escape") {
                event.preventDefault();
                if (!busy) close(true);
              }
            }}
            readOnly={busy}
            ref={field}
            value={draft}
          />
        )}
      />
      <Tooltip.Portal>
        <Tooltip.Positioner className="as-hint-positioner" sideOffset={6}>
          <Tooltip.Popup className="as-hint" role="alert">{error}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
