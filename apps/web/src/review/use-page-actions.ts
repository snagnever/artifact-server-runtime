import {useCallback, useEffect, useMemo, useRef, useState} from "react";

import type {ArtifactRuntime} from "@/api/client";
import {type OpenConfirmation, PageConfirmations} from "@/page-runtime/confirmations";
import {PageRequestRefused} from "@/page-runtime/connection";
import type {CommentTarget, PagePanel, PageResult} from "@/page-runtime/protocol";

import {PageMotion} from "./page-motion.ts";

/** What the page of the selected artifact can do in Review itself. */
export interface PageActions {
  readonly comments: PageComments;
  /** The confirmation that Review shows, or null. */
  readonly confirmation: OpenConfirmation | null;
  /** Read the confirmations of the artifact that is open now. */
  readonly confirmations: () => PageConfirmations;
  readonly motion: PageMotion;
  /** Whether a page receives the movement of the device. */
  readonly motionActive: boolean;
  readonly openPanel: (panel: PagePanel) => void;
  readonly publications: PagePublications;
}

/** What Review does with the versions that a page publishes. */
export interface PublicationActions {
  /** Whether the person can publish a version of this artifact. */
  readonly allowed: boolean;
  /** Show the version that is current now. */
  readonly open: () => void;
}

/** The versions that a page publishes for the person. */
interface PagePublications {
  readonly allowed: () => boolean;
  readonly open: () => void;
}

/** The comments that a page can start. It can read none of them. */
export interface PageComments {
  /** Open the comment field, for one element or for the whole version. */
  readonly open: (target: CommentTarget | null) => void;
  /** Show a text of the page to the person, who can change and post it. */
  readonly propose: (body: string, target: CommentTarget | null) => Promise<PageResult>;
}

/** What Review does with the comments of the person who uses it. */
export interface CommentActions {
  /** Whether the person can comment on this version. */
  readonly allowed: boolean;
  readonly open: (target: CommentTarget | null) => void;
  readonly post: (
    body: string,
    target: CommentTarget | null,
    idempotencyKey: string,
  ) => Promise<boolean>;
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
  commentActions: CommentActions,
  publicationActions: PublicationActions,
): PageActions {
  const [confirmation, setConfirmation] = useState<OpenConfirmation | null>(null);
  const [motionActive, setMotionActive] = useState(false);
  const [motion] = useState(() => new PageMotion(setMotionActive));
  const current = useRef<PageConfirmations | null>(null);
  const open = useRef(openPanel);
  const commenting = useRef(commentActions);
  const publishing = useRef(publicationActions);
  useEffect(() => {
    commenting.current = commentActions;
    publishing.current = publicationActions;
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
  const comments = useMemo((): PageComments => ({
    open: (target) => {
      if (!commenting.current.allowed) throw new PageRequestRefused("access_denied");
      if (confirmations().isOpen) throw new PageRequestRefused("conflict");
      commenting.current.open(target);
    },
    propose: async (body, target) => {
      const {allowed, post} = commenting.current;
      if (!allowed) throw new PageRequestRefused("access_denied");
      return confirmations().confirm("comments", {
        comment: {body, post: (text, key) => post(text, target, key), target},
        kind: "comment",
      });
    },
  }), [confirmations]);
  const publications = useMemo((): PagePublications => ({
    allowed: () => publishing.current.allowed,
    open: () => publishing.current.open(),
  }), []);
  return useMemo(
    () => ({
      comments, confirmation, confirmations, motion, motionActive, openPanel: openForPage, publications,
    }),
    [comments, confirmation, confirmations, motion, motionActive, openForPage, publications],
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
