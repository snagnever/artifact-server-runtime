import {useCallback, useEffect, useMemo, useRef, useState} from "react";

import type {ArtifactRuntime} from "@/api/client";
import {type OpenConfirmation, PageConfirmations} from "@/page-runtime/confirmations";
import {PageRequestRefused} from "@/page-runtime/connection";
import type {PagePanel} from "@/page-runtime/protocol";

import {PageMotion} from "./page-motion.ts";

/** What the page of the selected artifact can do in Review itself. */
export interface PageActions {
  /** The confirmation that Review shows, or null. */
  readonly confirmation: OpenConfirmation | null;
  /** Read the confirmations of the artifact that is open now. */
  readonly confirmations: () => PageConfirmations;
  readonly motion: PageMotion;
  /** Whether a page receives the movement of the device. */
  readonly motionActive: boolean;
  readonly openPanel: (panel: PagePanel) => void;
}

/** Which Review buttons the page replaces with its own. */
export interface HiddenPanelButtons {
  readonly comments: boolean;
  readonly people: boolean;
  readonly share: boolean;
  /** Show every Review button again until the person opens another artifact. */
  readonly showAgain: () => void;
}

/**
 * Hold the open confirmation of one artifact. The count of refusals stays until
 * the person opens another artifact, so a new preview does not reset it.
 */
export function usePageActions(
  artifactId: string | null,
  openPanel: (panel: PagePanel) => void,
): PageActions {
  const [confirmation, setConfirmation] = useState<OpenConfirmation | null>(null);
  const [motionActive, setMotionActive] = useState(false);
  const [motion] = useState(() => new PageMotion(setMotionActive));
  const current = useRef<PageConfirmations | null>(null);
  const open = useRef(openPanel);
  useEffect(() => {
    open.current = openPanel;
  });
  useEffect(() => () => {
    current.current?.withdraw();
    current.current = null;
    motion.stop();
  }, [artifactId, motion]);

  const confirmations = useCallback((): PageConfirmations => {
    current.current ??= new PageConfirmations(setConfirmation);
    return current.current;
  }, []);
  const openForPage = useCallback((panel: PagePanel): void => {
    // A panel could cover the question that the person must read.
    if (confirmations().isOpen) throw new PageRequestRefused("conflict");
    open.current(panel);
  }, [confirmations]);
  return useMemo(
    () => ({confirmation, confirmations, motion, motionActive, openPanel: openForPage}),
    [confirmation, confirmations, motion, motionActive, openForPage],
  );
}

/** Apply `interface.hide` of the declaration while Review shows a page. */
export function useHiddenPanelButtons(
  artifactId: string | null,
  runtime: ArtifactRuntime | null,
  showsPage: boolean,
): HiddenPanelButtons {
  const [shownFor, setShownFor] = useState<string | null>(null);
  const hide = !showsPage || shownFor === artifactId
    ? []
    : runtime?.declaration?.capabilities.interface?.hide ?? [];
  return {
    comments: hide.includes("comments"),
    people: hide.includes("people"),
    share: hide.includes("share"),
    showAgain: () => setShownFor(artifactId),
  };
}
