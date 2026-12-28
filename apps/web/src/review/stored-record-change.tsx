import {type ReactNode, useEffect, useRef, useState} from "react";

import type {StoredRecord} from "@/api/client";
import {t} from "@/language/language";
import type {JsonValue} from "@/page-runtime/protocol";
import {visibleText} from "@/lib/visible-text";

import {
  changeDraft,
  draftFields,
  type FieldChange,
  type FieldDraft,
  readDraft,
  shownText,
} from "./stored-records.ts";

/** A text with more characters gets a field with several lines. */
const shortTextLength = 80;

function shownValue(value: JsonValue): string {
  const text = shownText(value);
  return text === "" ? t("(empty)") : text;
}

/** Change the fields of one record, and confirm each new value before it is saved. */
export function StoredRecordEditor({onCancel, onSave, record}: {
  readonly onCancel: () => void;
  readonly onSave: (value: StoredRecord["value"]) => Promise<void>;
  readonly record: StoredRecord;
}) {
  const [drafts, setDrafts] = useState(() => draftFields(record.value));
  const [checking, setChecking] = useState(false);
  const [wrongFields, setWrongFields] = useState<readonly string[]>([]);
  const result = readDraft(drafts);

  if (checking && "changes" in result) {
    return (
      <Confirmation
        action={t("Save")}
        onCancel={() => setChecking(false)}
        onConfirm={() => onSave(result.value)}
        returnLabel={t("Back")}
        title={t("Save these changes?")}
      >
        <p>{t("The page and the people who use it get the new values immediately.")}</p>
        <FieldChanges changes={result.changes} />
      </Confirmation>
    );
  }
  return (
    <form
      className="as-stored-data__form"
      onSubmit={(event) => {
        event.preventDefault();
        setWrongFields("wrongFields" in result ? result.wrongFields : []);
        if ("changes" in result) setChecking(true);
      }}
    >
      <FocusedHeading>{t("Edit record")}</FocusedHeading>
      {drafts.map((draft) => (
        <FieldEditor
          draft={draft}
          key={draft.field}
          onChange={(text) => setDrafts(changeDraft(drafts, draft.field, text))}
          wrong={wrongFields.includes(draft.field)}
        />
      ))}
      <div className="as-stored-data__buttons">
        <button
          className="as-button as-button--primary"
          disabled={"changes" in result && result.changes.length === 0}
          type="submit"
        >
          {t("Continue")}
        </button>
        <button className="as-button as-button--secondary" onClick={onCancel} type="button">{t("Cancel")}</button>
      </div>
    </form>
  );
}

function FieldEditor({draft: {field, kind, text}, onChange, wrong}: {
  readonly draft: FieldDraft;
  readonly onChange: (text: string) => void;
  readonly wrong: boolean;
}) {
  const [long] = useState(kind === "json" || text.length > shortTextLength || text.includes("\n"));
  const name = visibleText(field);
  if (kind === "choice") {
    return (
      <label>
        <span>{name}</span>
        <select onChange={(event) => onChange(event.currentTarget.value)} value={text}>
          <option value="true">{t("Yes")}</option>
          <option value="false">{t("No")}</option>
        </select>
      </label>
    );
  }
  return (
    <label>
      <span>{name}</span>
      {long ? (
        <textarea
          aria-invalid={wrong}
          dir="auto"
          onChange={(event) => onChange(event.currentTarget.value)}
          rows={Math.min(10, text.split("\n").length + 1)}
          spellCheck={kind === "text"}
          value={text}
        />
      ) : (
        <input
          aria-invalid={wrong}
          dir="auto"
          inputMode={kind === "number" ? "decimal" : undefined}
          onChange={(event) => onChange(event.currentTarget.value)}
          type="text"
          value={text}
        />
      )}
      {wrong ? (
        <small className="as-inspector-error" role="alert">
          {kind === "number" ? t("Write a number.") : t("This is not correct JSON.")}
        </small>
      ) : null}
    </label>
  );
}

function FieldChanges({changes}: {readonly changes: readonly FieldChange[]}) {
  return (
    <dl className="as-stored-data__values">
      {changes.map(({field, from, to}) => (
        <div key={field}>
          <dt>{visibleText(field)}</dt>
          <dd><del>{shownValue(from)}</del></dd>
          <dd><ins>{shownValue(to)}</ins></dd>
        </div>
      ))}
    </dl>
  );
}

/** Confirm the deletion of one record. */
export function StoredRecordDeletion({onCancel, onDelete, record}: {
  readonly onCancel: () => void;
  readonly onDelete: () => Promise<void>;
  readonly record: StoredRecord;
}) {
  return (
    <Confirmation
      action={t("Delete record")}
      danger
      onCancel={onCancel}
      onConfirm={onDelete}
      returnLabel={t("Cancel")}
      title={t("Delete this record?")}
    >
      <p>{t("The page loses it for everyone. You cannot undo this.")}</p>
      <dl className="as-stored-data__values">
        {Object.entries(record.value).map(([field, value]) => (
          <div key={field}>
            <dt>{visibleText(field)}</dt>
            <dd>{shownValue(value)}</dd>
          </div>
        ))}
      </dl>
    </Confirmation>
  );
}

function Confirmation({action, children, danger = false, onCancel, onConfirm, returnLabel, title}: {
  readonly action: string;
  readonly children: ReactNode;
  readonly danger?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly returnLabel: string;
  readonly title: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
    } catch (cause) {
      setPending(false);
      setError(cause instanceof Error ? cause.message : t("The record was not changed."));
    }
  };
  return (
    <div className="as-stored-data__form">
      <FocusedHeading>{title}</FocusedHeading>
      {children}
      {error === null ? null : <p className="as-inspector-error" role="alert">{error}</p>}
      <div className="as-stored-data__buttons">
        <button
          className={`as-button ${danger ? "as-button--danger" : "as-button--primary"}`}
          disabled={pending}
          onClick={() => void confirm()}
          type="button"
        >
          {action}
        </button>
        <button className="as-button as-button--secondary" disabled={pending} onClick={onCancel} type="button">
          {returnLabel}
        </button>
      </div>
    </div>
  );
}

/** The step replaces the one before it, so its heading gets the focus. */
function FocusedHeading({children}: {readonly children: string}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <h3 ref={heading} tabIndex={-1}>{children}</h3>;
}
