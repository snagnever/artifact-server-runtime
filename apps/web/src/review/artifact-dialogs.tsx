import {Dialog} from "@base-ui/react/dialog";
import {type RefObject, useRef, useState} from "react";

import type {Artifact} from "@/api/client";
import {t} from "@/language/language";
import {errorText} from "@/lib/presentation";

import {maximumNameLength} from "./artifact-name.tsx";

/** The dialog that an item of the ⋯ menu opens. */
export type ArtifactDialog = "delete" | "rename";

interface DialogProps {
  readonly artifact: Artifact;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  /** The button that gets the focus when the dialog closes. */
  readonly opener: RefObject<HTMLButtonElement | null>;
}

/** Change the name of the artifact from the ⋯ menu. The bar of a phone does not show the name. */
export function RenameArtifactDialog({artifact, onOpenChange, onRename, open, opener}: DialogProps & {
  /** Rejects with a message fit to show as is. */
  readonly onRename: (name: string) => Promise<void>;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Portal>
        <Dialog.Backdrop className="as-confirm-dialog__backdrop" />
        <Dialog.Popup className="as-confirm-dialog" finalFocus={opener} initialFocus={field}>
          <Dialog.Title>{t("Rename artifact")}</Dialog.Title>
          <RenameForm field={field} name={artifact.name} onClose={() => onOpenChange(false)} onRename={onRename} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Each opening of the dialog starts with the name that the artifact has now. */
function RenameForm({field, name, onClose, onRename}: {
  readonly field: RefObject<HTMLInputElement | null>;
  readonly name: string;
  readonly onClose: () => void;
  readonly onRename: (name: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(name);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = draft.trim();
  const save = async (): Promise<void> => {
    if (pending || next === "") return;
    if (next === name) {
      onClose();
      return;
    }
    setPending(true);
    setError(null);
    try {
      await onRename(next);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? errorText(caught) : t("The name could not be changed."));
    } finally {
      setPending(false);
    }
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label>
        <span>{t("Name of the artifact")}</span>
        <input
          autoComplete="off"
          disabled={pending}
          maxLength={maximumNameLength}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setError(null);
          }}
          onFocus={(event) => event.currentTarget.select()}
          ref={field}
          value={draft}
        />
      </label>
      {error === null ? null : <p className="as-confirm-dialog__error" role="alert">{error}</p>}
      <div className="as-confirm-dialog__actions">
        <Dialog.Close className="as-button" disabled={pending}>{t("Cancel")}</Dialog.Close>
        <button className="as-button as-button--primary" disabled={pending || next === ""} type="submit">
          {pending ? t("Saving…") : t("Save")}
        </button>
      </div>
    </form>
  );
}

/** The question before Review deletes the artifact, for the ⋯ menu and for Details. */
export function DeleteArtifactDialog({artifact, onConfirm, onOpenChange, open, opener}: DialogProps & {
  /** Resolves to false when the server refused the deletion. */
  readonly onConfirm: () => Promise<boolean>;
}) {
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const change = (next: boolean): void => {
    if (pending) return;
    setValue("");
    onOpenChange(next);
  };
  const confirm = async (): Promise<void> => {
    if (pending || value !== artifact.name) return;
    setPending(true);
    const removed = await onConfirm();
    setPending(false);
    if (!removed) return;
    setValue("");
    onOpenChange(false);
  };
  return (
    <Dialog.Root onOpenChange={change} open={open}>
      <Dialog.Portal>
        <Dialog.Backdrop className="as-confirm-dialog__backdrop" />
        <Dialog.Popup className="as-confirm-dialog" finalFocus={opener}>
          <Dialog.Title>{t("Delete {name}?", {name: artifact.name})}</Dialog.Title>
          <Dialog.Description>
            {t("People can no longer open the artifact, and its links stop. The server keeps a record of its versions. Type the artifact name to confirm.")}
          </Dialog.Description>
          <label>
            <span className="as-visually-hidden">{t("Artifact name")}</span>
            <input autoFocus disabled={pending} onChange={(event) => setValue(event.currentTarget.value)} value={value} />
          </label>
          <div className="as-confirm-dialog__actions">
            <Dialog.Close className="as-button" disabled={pending}>{t("Cancel")}</Dialog.Close>
            <button
              className="as-button as-button--danger"
              disabled={pending || value !== artifact.name}
              onClick={() => void confirm()}
              type="button"
            >
              {pending ? t("Deleting…") : t("Delete artifact")}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
