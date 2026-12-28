import {useCallback, useEffect, useMemo, useRef, useState} from "react";

import {api, ApiError, type ArtifactRuntime} from "@/api/client";
import {t} from "@/language/language";

/** What Review knows about the data of the selected artifact. */
export interface PageDataSession {
  /** Store the answer of the person to the declaration that Review shows. */
  readonly answer: (granted: boolean, shareEmail?: boolean) => Promise<void>;
  /** A manager uses the page with the rules of a member. */
  readonly asMember: boolean;
  /** A page waits for the first answer of the person. */
  readonly asking: boolean;
  /** Close a question that the person opened, and keep the stored answer. */
  readonly closeQuestion: () => void;
  readonly error: Error | null;
  /** Read the declaration and the answer again. */
  readonly load: () => Promise<ArtifactRuntime>;
  readonly pending: boolean;
  /** The person opened the question again to change the stored answer. */
  readonly reopened: boolean;
  /** Show the question of an answered declaration again. */
  readonly reopenQuestion: () => void;
  /**
   * Resolve when the person accepted the declaration, or with null if the
   * person refused it. Every page request of one preview shares one question.
   */
  readonly requireConsent: () => Promise<ArtifactRuntime | null>;
  /** The last declaration and answer that Review read, or null before that. */
  readonly runtime: ArtifactRuntime | null;
  /** Start or end the use of the page as a member. The page opens again. */
  readonly viewAsMember: (asMember: boolean) => void;
  /** Remove the question of a preview that closed. */
  readonly withdraw: () => void;
}

interface PageDataState {
  readonly asking: boolean;
  readonly error: Error | null;
  readonly pending: boolean;
  readonly reopened: boolean;
  readonly runtime: ArtifactRuntime | null;
}

const initialState: PageDataState = {
  asking: false, error: null, pending: false, reopened: false, runtime: null,
};

type Accepted = ArtifactRuntime | null;

/**
 * Hold the runtime declaration of one artifact and the answer of the person.
 * The server stores the answer, so this state is only what Review shows.
 */
export function usePageData(
  projectId: string,
  artifactId: string | null,
): PageDataSession {
  const [state, setState] = useState(initialState);
  const [asMember, viewAsMember] = useState(false);
  const generation = useRef(0);
  const questionGeneration = useRef(0);
  const question = useRef<Promise<Accepted> | null>(null);
  const settle = useRef<((accepted: Accepted) => void) | null>(null);

  const withdraw = useCallback((): void => {
    questionGeneration.current += 1;
    settle.current?.(null);
    question.current = null;
  }, []);

  useEffect(() => {
    setState(initialState);
    viewAsMember(false);
    return () => {
      generation.current += 1;
      withdraw();
    };
  }, [artifactId, projectId, withdraw]);

  const load = useCallback(async (): Promise<ArtifactRuntime> => {
    if (artifactId === null) throw new Error(t("No artifact is selected."));
    const current = generation.current;
    const runtime = await api.artifactRuntime(projectId, artifactId);
    if (current === generation.current) {
      setState((previous) => ({...previous, runtime}));
      // The person can answer in Details while the preview shows the question.
      if (runtime.consent !== "required") {
        settle.current?.(runtime.consent === "refused" ? null : runtime);
      }
    }
    return runtime;
  }, [artifactId, projectId]);

  const requireConsent = useCallback((): Promise<Accepted> => {
    const current = questionGeneration.current;
    const ask = async (): Promise<Accepted> => {
      const runtime = await load();
      if (runtime.consent === "refused" || current !== questionGeneration.current) return null;
      if (runtime.consent !== "required") return runtime;
      setState((previous) => ({...previous, asking: true}));
      const accepted = await new Promise<Accepted>((resolve) => {
        settle.current = resolve;
      });
      settle.current = null;
      setState((previous) => ({...previous, asking: false}));
      return accepted;
    };
    if (question.current !== null) return question.current;
    const asked = ask().finally(() => {
      if (question.current === asked) question.current = null;
    });
    question.current = asked;
    return asked;
  }, [load]);

  const {runtime} = state;
  const answer = useCallback(async (granted: boolean, shareEmail = false): Promise<void> => {
    const declarationHash = runtime?.declarationHash ?? null;
    if (artifactId === null || declarationHash === null) return;
    const current = generation.current;
    setState((previous) => ({...previous, error: null, pending: true}));
    let error: Error | null = null;
    try {
      try {
        await api.answerDataConsent(projectId, artifactId, declarationHash, granted, shareEmail);
      } catch (cause) {
        // The declaration changed after Review showed it. The next read shows
        // the current one, and the person answers that one.
        if (!(cause instanceof ApiError) || cause.code !== "CONSENT_REQUIRED") throw cause;
        error = new Error(t("The artifact changed its data. Read the list again."));
      }
      await load();
    } catch (cause) {
      error = cause instanceof Error ? cause : new Error(t("Your answer was not saved."));
    }
    if (current === generation.current) {
      setState((previous) => ({
        ...previous, error, pending: false, reopened: previous.reopened && error !== null,
      }));
    }
  }, [artifactId, load, projectId, runtime]);

  const closeQuestion = useCallback((): void => {
    setState((previous) => ({...previous, error: null, reopened: false}));
  }, []);
  const reopenQuestion = useCallback((): void => {
    setState((previous) => ({...previous, error: null, reopened: true}));
  }, []);

  return useMemo(
    () => ({
      ...state, answer, asMember, closeQuestion, load, reopenQuestion, requireConsent,
      viewAsMember, withdraw,
    }),
    [answer, asMember, closeQuestion, load, reopenQuestion, requireConsent, state, withdraw],
  );
}
