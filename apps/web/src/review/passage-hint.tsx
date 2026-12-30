import {useCallback, useEffect, useRef, useState} from "react";

import {t} from "@/language/language";

import type {PageSelection} from "./review-document-frame.tsx";

import "./passage-hint.css";

type PassageInput = "keyboard" | "pointer";

/** How the person chooses the passage of the next comment. */
export interface PassageChoice {
  /** What the hint explains, or null when no hint is on the screen. */
  readonly hint: PassageInput | null;
  /** Each new number moves the keyboard to a passage of the page. */
  readonly request: number;
  /** Receives each selection in the page. */
  readonly select: (selection: PageSelection) => void;
  /** The person started Comment mode. */
  readonly start: (input: PassageInput) => void;
}

/**
 * Explain Comment mode from its start to the first passage. For a comment from
 * the keyboard, the focus goes to the page and returns to the same passage when
 * the editor closes.
 */
export function usePassageChoice(commentMode: boolean, editing: boolean): PassageChoice {
  const [hint, setHint] = useState<PassageInput | null>(null);
  const [request, setRequest] = useState(0);
  const byKeyboard = useRef(false);
  useEffect(() => {
    if (!commentMode) setHint(null);
  }, [commentMode]);
  useEffect(() => {
    if (!editing) return undefined;
    return () => {
      if (!byKeyboard.current) return;
      byKeyboard.current = false;
      window.requestAnimationFrame(() => {
        const {activeElement} = document;
        // Another control can have the focus already, such as the new comment.
        if (activeElement === document.body || activeElement?.matches(".as-preview-panel") === true) {
          setRequest((current) => current + 1);
        }
      });
    };
  }, [editing]);
  return {
    hint,
    request,
    select: useCallback((selection) => {
      byKeyboard.current = selection.byKeyboard === true;
      setHint(null);
    }, []),
    start: useCallback((input) => {
      setHint(input);
      if (input === "keyboard") setRequest((current) => current + 1);
    }, []),
  };
}

/** What the person does next in Comment mode. */
export function passageHintText(input: PassageInput): string {
  if (input === "keyboard") {
    return t("Press Tab to choose a passage and Enter to comment on it. Press Escape to use the page.");
  }
  return window.matchMedia("(pointer: coarse)").matches
    ? t("Tap the passage that you want to comment on.")
    : t("Click the passage that you want to comment on.");
}

/** The hint over the page. The status of the Comment button has the same text. */
export function PassageHint({input}: {readonly input: PassageInput}) {
  return <p aria-hidden="true" className="as-passage-hint">{passageHintText(input)}</p>;
}
