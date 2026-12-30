import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {z} from "zod";

import {
  api,
  type CommentAnchor,
  type CommentReply,
  type CommentThread,
  type CommentThreadDetails,
  type CommentThreadQuery,
} from "@/api/client";
import type {MentionInput} from "@/api/mentions";
import {
  mergeThreads,
  threadWatermark,
  useCommentListOwnership,
  useCommentPoll,
} from "@/components/comments/comment-poll";
import {t} from "@/language/language";
import {reviewAnchorSchema, type ReviewAnchor, type ReviewAnnotation} from "@/review-frame/protocol";

const threadPageSize = 100;
const conversationLoadConcurrency = 6;

function threadQuery(
  versionId: string,
  since: string | null,
  cursor: string | null,
  dispatched: "exclude" | "include" | "only" | null = null,
): CommentThreadQuery {
  return {
    cursor,
    dispatched,
    limit: threadPageSize,
    since,
    state: null,
    versionId,
  };
}

/** The threads of one version, and the current version of the artifact. */
interface ListedThreads {
  readonly currentVersionId: string;
  readonly threads: readonly CommentThread[];
}

export async function loadAllThreads(
  projectId: string,
  artifactId: string,
  versionId: string,
  since: string | null,
  dispatched: "exclude" | "include" | "only" | null = null,
  cursor: string | null = null,
  collected: readonly CommentThread[] = [],
): Promise<ListedThreads> {
  const page = await api.comments(
    projectId,
    artifactId,
    threadQuery(versionId, since, cursor, dispatched),
  );
  const next = [...collected, ...page.items];
  return page.nextCursor === null
    ? {currentVersionId: page.currentVersionId, threads: next}
    : loadAllThreads(
      projectId,
      artifactId,
      versionId,
      since,
      dispatched,
      page.nextCursor,
      next,
    );
}

function toAnnotation(thread: CommentThread, activePath: string | null): ReviewAnnotation {
  const parsed = reviewAnchorSchema.safeParse(thread.anchor);
  return {
    anchor: parsed.success && thread.state === "open" && thread.path !== null && thread.path === activePath
      ? parsed.data : null,
    body: thread.body,
    state: thread.state,
    threadId: thread.id,
  };
}

export async function loadConversations(
  projectId: string,
  artifactId: string,
  threads: readonly CommentThread[],
): Promise<readonly CommentThreadDetails[]> {
  // The listing already has the entire conversation for roots without replies.
  const withReplies = threads.filter((thread) => thread.replyCount > 0);
  const conversations = new Map<string, CommentThreadDetails>();
  const worker = async (index: number): Promise<void> => {
    const thread = withReplies[index];
    if (thread === undefined) return;
    const details = await api.comment(projectId, artifactId, thread.id);
    conversations.set(thread.id, details);
    await worker(index + conversationLoadConcurrency);
  };
  await Promise.all(
    Array.from(
      {length: Math.min(conversationLoadConcurrency, withReplies.length)},
      (_, index) => worker(index),
    ),
  );
  return threads.map((thread) => conversations.get(thread.id) ?? {thread, replies: []});
}

export interface ReviewCommentSession {
  readonly artifactId: string | null;
  readonly activePath: string | null;
  readonly openPath: (path: string) => void;
  readonly annotations: readonly ReviewAnnotation[];
  readonly changeState: (thread: CommentThread) => Promise<CommentThread | null>;
  readonly createReply: (
    thread: CommentThread,
    body: string,
    idempotencyKey: string,
    mentions: readonly MentionInput[],
  ) => Promise<boolean>;
  readonly deleteReply: (reply: CommentReply) => Promise<boolean>;
  readonly error: Error | null;
  readonly loadError: Error | null;
  readonly loading: boolean;
  readonly projectId: string;
  readonly reload: () => Promise<void>;
  readonly repliesByThread: ReadonlyMap<string, readonly CommentReply[]>;
  readonly selectedThreadId: string | null;
  readonly selectionRequest: number;
  readonly selectThread: (threadId: string | null) => void;
  readonly submit: (
    body: string,
    anchor: ReviewAnchor | null,
    path: string | null,
    idempotencyKey?: string,
    mentions?: readonly MentionInput[],
  ) => Promise<boolean>;
  readonly threads: readonly CommentThread[];
  readonly unanchoredIds: readonly string[];
  readonly updateUnanchored: (threadIds: readonly string[]) => void;
  readonly updateReply: (
    reply: CommentReply,
    body: string,
    mentions: readonly MentionInput[],
  ) => Promise<boolean>;
}

/** Keep one Review version's saved threads and Plannotator projections in sync. */
export function useReviewComments({
  activePath,
  artifactId,
  openPath,
  onCurrentVersion,
  onOpenChanged,
  onVersionChanged,
  projectId,
  versionId,
}: {
  readonly artifactId: string | null;
  readonly activePath: string | null;
  readonly openPath: (path: string) => void;
  /** Receives the current version of the artifact with each poll. */
  readonly onCurrentVersion: (versionId: string) => void;
  /** Receives how many more open comments the artifact has, or fewer with a negative number. */
  readonly onOpenChanged: (artifactId: string, difference: number) => void;
  readonly onVersionChanged: (versionId: string) => void;
  readonly projectId: string;
  readonly versionId: string | null;
}): ReviewCommentSession {
  const [threads, setThreads] = useState<readonly CommentThread[]>([]);
  /** The version that `threads` belongs to, or null before the first answer. */
  const [loadedVersionId, setLoadedVersionId] = useState<string | null>(null);
  const openTotal = useRef<number | null>(null);
  const [repliesByThread, setRepliesByThread] = useState<ReadonlyMap<
    string,
    readonly CommentReply[]
  >>(new Map());
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [selectionRequest, setSelectionRequest] = useState(0);
  const [unanchoredIds, setUnanchoredIds] = useState<readonly string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [pollError, setPollError] = useState<Error | null>(null);
  const watermarkRef = useRef<string | null>(null);
  const reloadGenerationRef = useRef(0);
  // A post can finish after navigation. It still owns its original draft,
  // but must never refresh or select a thread in the new discussion.
  const visibleVersion = useRef(versionId);
  const isCurrent = useCallback(() => visibleVersion.current === versionId, [versionId]);
  const threadUpdatedAtRef = useRef<ReadonlyMap<string, string>>(new Map());
  const ownership = useCommentListOwnership();
  const active = artifactId !== null && projectId !== "" && versionId !== null;

  const reload = useCallback(async (): Promise<void> => {
    if (!isCurrent()) return;
    const generation = reloadGenerationRef.current + 1;
    reloadGenerationRef.current = generation;
    if (artifactId === null || projectId === "" || versionId === null) {
      setThreads([]);
      setRepliesByThread(new Map());
      setSelectedThreadId(null);
      setUnanchoredIds([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await ownership.own(async () => {
        const {threads: listedThreads} = await loadAllThreads(
          projectId,
          artifactId,
          versionId,
          null,
        );
        const conversations = await loadConversations(
          projectId,
          artifactId,
          listedThreads,
        );
        if (reloadGenerationRef.current !== generation) return;
        setPollError(null);
        setLoadError(null);
        setLoadedVersionId(versionId);
        setThreads(conversations.map(({thread}) => thread));
        setRepliesByThread(new Map(
          conversations.map(({replies, thread}) => [thread.id, replies]),
        ));
      });
    } catch (caught) {
      if (reloadGenerationRef.current !== generation) return;
      setLoadError(caught instanceof Error ? caught : new Error(t("Comments could not be loaded.")));
    } finally {
      if (reloadGenerationRef.current === generation) setLoading(false);
    }
  }, [artifactId, isCurrent, ownership, projectId, versionId]);

  useEffect(() => {
    visibleVersion.current = versionId;
    setLoadError(null);
    setPollError(null);
    setLoadedVersionId(null);
    setThreads([]);
    setRepliesByThread(new Map());
    setSelectedThreadId(null);
    setUnanchoredIds([]);
    void reload();
    return () => {
      visibleVersion.current = null;
      reloadGenerationRef.current += 1;
    };
  }, [reload, versionId]);

  useEffect(() => {
    watermarkRef.current = threadWatermark(threads);
    threadUpdatedAtRef.current = new Map(
      threads.map((thread) => [thread.id, thread.updatedAt]),
    );
    if (
      selectedThreadId !== null
      && !threads.some((thread) => thread.id === selectedThreadId)
    ) {
      setSelectedThreadId(null);
    }
  }, [selectedThreadId, threads]);

  // The list of artifacts shows the open comments. Each change of this list also
  // changes that number: a new, resolved, reopened, or sent comment, and the
  // changes of other people.
  useEffect(() => {
    if (artifactId === null || loadedVersionId === null || loadedVersionId !== versionId) {
      openTotal.current = null;
      return;
    }
    const before = openTotal.current;
    const open = threads.filter(({state}) => state === "open").length;
    openTotal.current = open;
    if (before !== null && before !== open) onOpenChanged(artifactId, open - before);
  }, [artifactId, loadedVersionId, onOpenChanged, threads, versionId]);

  const poll = useCallback(async (): Promise<void> => {
    if (artifactId === null || projectId === "" || versionId === null) return;
    const token = ownership.open();
    if (token < 0) return;
    try {
      const {currentVersionId, threads: listedThreads} = await loadAllThreads(
        projectId,
        artifactId,
        versionId,
        watermarkRef.current,
      );
      if (!ownership.settled(token) || !isCurrent()) return;
      onCurrentVersion(currentVersionId);
      const changedThreads = listedThreads.filter((thread) =>
        threadUpdatedAtRef.current.get(thread.id) !== thread.updatedAt
      );
      if (changedThreads.length === 0) {
        setPollError(null);
        return;
      }
      const conversations = await loadConversations(
        projectId,
        artifactId,
        changedThreads,
      );
      if (!ownership.settled(token) || !isCurrent()) return;
      setPollError(null);
      setThreads((current) => mergeThreads(
        current,
        conversations.map(({thread}) => thread),
      ));
      setRepliesByThread((current) => {
        const nextReplies = new Map(current);
        for (const conversation of conversations) {
          nextReplies.set(conversation.thread.id, conversation.replies);
        }
        return nextReplies;
      });
    } catch (caught) {
      if (ownership.settled(token) && isCurrent()) {
        setPollError(caught instanceof Error ? caught : new Error(t("Comments could not be refreshed.")));
      }
    }
  }, [artifactId, isCurrent, onCurrentVersion, ownership, projectId, versionId]);

  useCommentPoll(poll, active);

  const submit = useCallback(async (
    body: string,
    anchor: ReviewAnchor | null,
    path: string | null,
    idempotencyKey: string = crypto.randomUUID(),
    mentions: readonly MentionInput[] = [],
  ): Promise<boolean> => {
    if (artifactId === null || projectId === "" || versionId === null) return false;
    setError(null);
    try {
      const storedAnchor: CommentAnchor = z.json().parse(anchor);
      const created = await ownership.own(() =>
        api.createComment(
          projectId,
          artifactId,
          versionId,
          {anchor: storedAnchor, body, mentions, path},
          idempotencyKey,
        )
      );
      // The list on the screen counts its own new comments.
      if (!created.replayed && (!isCurrent() || created.thread.versionId !== versionId)) {
        onOpenChanged(artifactId, 1);
      }
      if (!isCurrent()) return true;
      if (created.thread.versionId !== versionId) {
        onVersionChanged(created.thread.versionId);
      } else {
        await reload();
        if (isCurrent()) setSelectedThreadId(created.thread.id);
      }
      return true;
    } catch (caught) {
      if (isCurrent()) setError(caught instanceof Error ? caught : new Error(t("Comment creation failed.")));
      return false;
    }
  }, [artifactId, isCurrent, onOpenChanged, onVersionChanged, ownership, projectId, reload, versionId]);

  const changeState = useCallback(async (thread: CommentThread): Promise<CommentThread | null> => {
    if (artifactId === null || projectId === "" || versionId !== thread.versionId || !isCurrent()) return null;
    setError(null);
    try {
      const updated = await ownership.own(() =>
        api.updateComment(projectId, artifactId, thread.id, {
          state: thread.state === "open" ? "resolved" : "open",
        })
      );
      if (!isCurrent()) return null;
      // The write response is authoritative even if the subsequent read fails.
      setThreads((current) => current.map((item) => item.id === updated.id ? updated : item));
      await reload();
      return isCurrent() ? updated : null;
    } catch (caught) {
      if (isCurrent()) setError(caught instanceof Error ? caught : new Error(t("The comment could not be updated.")));
      return null;
    }
  }, [artifactId, isCurrent, ownership, projectId, reload, versionId]);

  const createReply = useCallback(async (
    thread: CommentThread,
    body: string,
    idempotencyKey: string,
    mentions: readonly MentionInput[],
  ): Promise<boolean> => {
    if (artifactId === null || projectId === "" || thread.state !== "open") return false;
    setError(null);
    try {
      await ownership.own(() => api.createCommentReply(
        projectId,
        artifactId,
        thread.id,
        body,
        idempotencyKey,
        mentions,
      ));
      await reload();
      return true;
    } catch (caught) {
      if (isCurrent()) setError(caught instanceof Error ? caught : new Error(t("Reply creation failed.")));
      return false;
    }
  }, [artifactId, isCurrent, ownership, projectId, reload]);

  const updateReply = useCallback(async (
    reply: CommentReply,
    body: string,
    mentions: readonly MentionInput[],
  ): Promise<boolean> => {
    if (artifactId === null || projectId === "") return false;
    setError(null);
    try {
      await ownership.own(() => api.updateCommentReply(
        projectId,
        artifactId,
        reply.threadId,
        reply.id,
        body,
        mentions,
      ));
      await reload();
      return true;
    } catch (caught) {
      if (isCurrent()) setError(caught instanceof Error ? caught : new Error(t("Reply edit failed.")));
      return false;
    }
  }, [artifactId, isCurrent, ownership, projectId, reload]);

  const deleteReply = useCallback(async (reply: CommentReply): Promise<boolean> => {
    if (artifactId === null || projectId === "") return false;
    setError(null);
    try {
      await ownership.own(() => api.deleteCommentReply(
        projectId,
        artifactId,
        reply.threadId,
        reply.id,
      ));
      await reload();
      return true;
    } catch (caught) {
      if (isCurrent()) setError(caught instanceof Error ? caught : new Error(t("Reply deletion failed.")));
      return false;
    }
  }, [artifactId, isCurrent, ownership, projectId, reload]);

  // The isolated viewer numbers by array position. Reserve a slot for every
  // thread, even when its target is on a different file or has been resolved.
  const annotations = useMemo(
    () => threads.filter((thread) => thread.versionId === versionId)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((thread) => toAnnotation(thread, activePath)),
    [activePath, threads, versionId],
  );
  useEffect(() => setUnanchoredIds([]), [activePath]);

  return {
    activePath,
    annotations,
    openPath,
    artifactId,
    changeState,
    createReply,
    deleteReply,
    error,
    loadError: loadError ?? pollError,
    loading,
    projectId,
    reload,
    repliesByThread,
    selectedThreadId,
    selectionRequest,
    selectThread: (threadId) => {
      setSelectedThreadId(threadId);
      setSelectionRequest((current) => current + 1);
    },
    submit,
    threads,
    unanchoredIds,
    updateUnanchored: setUnanchoredIds,
    updateReply,
  };
}

/** The new-thread composer, drafted per artifact and version. */
