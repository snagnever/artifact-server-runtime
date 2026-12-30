import {useCallback, useEffect, useRef, useState} from "react";

import type {CommentReply, CommentThread} from "@/api/client";
import {useCommentPoll} from "@/components/comments/comment-poll";
import {t} from "@/language/language";

import {loadAllThreads, loadConversations} from "./load-comments.ts";

interface Listed {
  readonly repliesByThread: ReadonlyMap<string, readonly CommentReply[]>;
  readonly threads: readonly CommentThread[];
}

const nothing: Listed = {repliesByThread: new Map(), threads: []};

function openCount({threads}: Listed): number {
  return threads.filter(({state}) => state === "open").length;
}

/**
 * Read the open comments of each version other than the one on the screen. A
 * new version of the page thus does not hide the comments of the last one, or
 * the answers to them.
 */
export function useOtherVersionComments({artifactId, onOpenChanged, projectId, versionId}: {
  /** Null reads nothing. */
  readonly artifactId: string | null;
  /** Receives how many more open comments the artifact has, or fewer with a negative number. */
  readonly onOpenChanged: (artifactId: string, difference: number) => void;
  readonly projectId: string;
  readonly versionId: string | null;
}) {
  const [listed, setListed] = useState(nothing);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** The same list as on the screen, for the next answer. Null before the first answer. */
  const latest = useRef<Listed | null>(null);
  const request = useRef(0);
  const active = artifactId !== null && projectId !== "" && versionId !== null;

  const show = useCallback((next: Listed): void => {
    const difference = latest.current === null ? 0 : openCount(next) - openCount(latest.current);
    latest.current = next;
    setListed(next);
    if (difference !== 0 && artifactId !== null) onOpenChanged(artifactId, difference);
  }, [artifactId, onOpenChanged]);

  const read = useCallback(async (everyReply: boolean): Promise<void> => {
    if (artifactId === null || projectId === "" || versionId === null) return;
    const current = ++request.current;
    try {
      const {threads} = await loadAllThreads(projectId, artifactId, {state: "open"});
      const others = threads.filter((thread) => thread.versionId !== versionId);
      const known = new Map(latest.current?.threads.map(({id, updatedAt}) => [id, updatedAt]));
      const conversations = await loadConversations(
        projectId,
        artifactId,
        everyReply ? others : others.filter(({id, updatedAt}) => known.get(id) !== updatedAt),
      );
      if (current !== request.current) return;
      const before = latest.current ?? nothing;
      const loaded = new Map(conversations.map((conversation) => [conversation.thread.id, conversation]));
      const ids = new Set(others.map(({id}) => id));
      // A comment that the person resolved here stays, so the person can undo it.
      const resolved = before.threads.filter(({id, state}) => state === "resolved" && !ids.has(id));
      const next = [...others.map((thread) => loaded.get(thread.id)?.thread ?? thread), ...resolved];
      setError(null);
      show({
        repliesByThread: new Map(next.map(({id}) =>
          [id, loaded.get(id)?.replies ?? before.repliesByThread.get(id) ?? []]
        )),
        threads: next,
      });
    } catch (caught) {
      if (current !== request.current) return;
      setError(caught instanceof Error ? caught : new Error(t("Comments could not be loaded.")));
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [artifactId, projectId, show, versionId]);

  useEffect(() => {
    latest.current = null;
    setListed(nothing);
    setError(null);
    setLoading(active);
    void read(true);
    return () => { request.current += 1; };
  }, [active, read]);

  useCommentPoll(() => read(false), active);

  /** Take the state that the server gave after a change. An answer on its way is older. */
  const keep = useCallback((thread: CommentThread): void => {
    const before = latest.current;
    if (before === null || !before.threads.some(({id}) => id === thread.id)) return;
    request.current += 1;
    show({...before, threads: before.threads.map((item) => item.id === thread.id ? thread : item)});
  }, [show]);
  const reload = useCallback(() => read(true), [read]);

  return {error, keep, loading, reload, ...listed};
}
