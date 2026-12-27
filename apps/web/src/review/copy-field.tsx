import {Copy01Icon, Link01Icon, Tick02Icon} from "@hugeicons/core-free-icons";
import {HugeiconsIcon} from "@hugeicons/react";
import {useEffect, useId, useRef, useState} from "react";

import {t} from "@/language/language";

interface CopyFieldProps {
  readonly label: string;
  readonly value: string;
  readonly action?: string;
  /** The browser already refused the clipboard, so select the value at once. */
  readonly denied?: boolean;
  readonly format?: "line" | "prompt" | "code";
}

/** Copy a value that the page does not show, such as the link of one row in a list. */
export function CopyButton({label, value}: {readonly label: string; readonly value: string}) {
  const [state, setState] = useState<"ready" | "copied" | "blocked">("ready");
  useEffect(() => {
    if (state !== "copied") return undefined;
    const timer = setTimeout(() => setState("ready"), 1_800);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("blocked");
    }
  };
  if (state === "blocked") return <CopyField label={label} value={value} />;
  const copied = state === "copied";
  return (
    <>
      <button
        aria-label={t("Copy {name}", {name: label})}
        className="as-icon-button"
        onClick={() => void copy()}
        title={copied ? t("Copied") : t("Copy {name}", {name: label})}
        type="button"
      >
        <HugeiconsIcon aria-hidden="true" icon={copied ? Tick02Icon : Link01Icon} size={16} strokeWidth={1.8} />
      </button>
      <span className="as-visually-hidden" role="status">{copied ? t("{name} copied", {name: label}) : null}</span>
    </>
  );
}

function selectValue(container: HTMLElement | null): void {
  const field = container?.querySelector("input, textarea, code");
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    field.focus();
    field.select();
  } else if (field instanceof HTMLElement) {
    window.getSelection()?.selectAllChildren(field);
  }
}

/** Keep the original value available for native copy, including on denial. */
export function CopyField(props: CopyFieldProps) {
  return <CopyValue key={props.value} {...props} />;
}

function CopyValue({label, value, action, denied = false, format = "line"}: CopyFieldProps) {
  const [state, setState] = useState<"ready" | "copying" | "copied" | "blocked">(denied ? "blocked" : "ready");
  const id = useId();
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state !== "copied") return undefined;
    const timer = setTimeout(() => setState("ready"), 1_800);
    return () => clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (denied) selectValue(container.current);
  }, [denied]);

  const copy = async (): Promise<void> => {
    if (state === "copying") return;
    setState("copying");
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("blocked");
      selectValue(container.current);
    }
  };

  const copied = state === "copied";
  const attributes = {
    "aria-describedby": state === "blocked" ? id : undefined,
    "aria-label": label,
    readOnly: true,
    spellCheck: false,
    value,
  };
  const button = action ?? (format === "code" && copied
    ? t("Copied {name}", {name: label})
    : t("Copy {name}", {name: label}));
  const success = format === "prompt" ? t("Prompt copied") : t("Copied");
  const text = format === "code" ? t("Copy") : action;
  const buttonClass = format === "code" ? "as-button as-button--secondary" : "as-icon-button";
  return (
    <div className="as-copy" data-format={format} ref={container}>
      {format === "code" ? (
        <code>{value}</code>
      ) : format === "prompt" ? (
        <textarea {...attributes} onFocus={(event) => event.currentTarget.select()} rows={6} />
      ) : (
        <input {...attributes} onFocus={(event) => event.currentTarget.select()} type="text" />
      )}
      <button
        aria-disabled={state === "copying" || undefined}
        aria-label={action === undefined ? button : undefined}
        className={buttonClass}
        onClick={() => void copy()}
        title={copied ? success : button}
        type="button"
      >
        <HugeiconsIcon aria-hidden="true" icon={copied ? Tick02Icon : Copy01Icon} size={16} strokeWidth={1.8} />
        {text === undefined ? null : copied ? success : text}
      </button>
      <span className="as-visually-hidden" role="status">{copied ? t("{name} copied", {name: label}) : null}</span>
      {state === "blocked" ? (
        <p className="as-copy__error" id={id} role="alert">
          {t("Clipboard unavailable. Copy the selected text manually.")}
        </p>
      ) : null}
    </div>
  );
}
