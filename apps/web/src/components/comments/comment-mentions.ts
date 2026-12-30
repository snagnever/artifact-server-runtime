import {createContext, useCallback, useEffect, useMemo, useRef, useState} from "react";

import {api, type CommentThread} from "@/api/client";
import type {ArtifactMention, MentionCandidates} from "@/api/mentions";
import {useCommentPoll} from "@/components/comments/comment-poll";

/** Who and what the comments of the open artifact mention. */
export interface CommentMentionSession {
  readonly find: (text: string) => Promise<MentionCandidates>;
  readonly mentionsOf: (commentId: string) => readonly ArtifactMention[];
  readonly principalId: string;
}

/** Null where a comment mentions nobody, such as a text that a page wrote. */
export const CommentMentions = createContext<CommentMentionSession | null>(null);

const none: readonly ArtifactMention[] = [];

/** Read the mentions of an artifact again each time its comments change. */
export function useCommentMentions({artifactId, principalId, projectId, threads}: {
  readonly artifactId: string | null;
  readonly principalId: string;
  readonly projectId: string;
  readonly threads: readonly CommentThread[];
}): CommentMentionSession | null {
  const [loaded, setLoaded] = useState<{
    readonly artifactId: string;
    readonly mentions: readonly ArtifactMention[];
  } | null>(null);
  const request = useRef(0);
  const load = useCallback(async (): Promise<void> => {
    if (artifactId === null || projectId === "") return;
    const current = ++request.current;
    try {
      const mentions = await api.commentMentions(projectId, artifactId);
      if (request.current === current) setLoaded({artifactId, mentions});
    } catch {
      // The comments stay readable without the marks. The next change retries.
    }
  }, [artifactId, projectId]);
  useEffect(() => {
    if (threads.length > 0) void load();
    return () => { request.current += 1; };
  }, [load, threads]);

  const mentions = loaded !== null && loaded.artifactId === artifactId ? loaded.mentions : none;
  useCommentPoll(load, mentions.some(({agent}) =>
    agent?.state === "waiting" || agent?.state === "claimed"));

  return useMemo(() => artifactId === null || projectId === "" ? null : {
    find: (text) => api.findMentionCandidates(projectId, artifactId, text),
    mentionsOf: (commentId) => mentions.filter((mention) => mention.commentId === commentId),
    principalId,
  }, [artifactId, mentions, principalId, projectId]);
}
