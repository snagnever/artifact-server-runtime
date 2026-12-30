import {
  api,
  type CommentThread,
  type CommentThreadDetails,
  type CommentThreadQuery,
} from "@/api/client";

const threadPageSize = 100;
const conversationLoadConcurrency = 6;

/** The threads to read. Without a value, a property does not limit the list. */
export type ThreadFilter = Partial<Pick<CommentThreadQuery, "dispatched" | "since" | "state" | "versionId">>;

/** The threads of a list, and the current version of the artifact. */
interface ListedThreads {
  readonly currentVersionId: string;
  readonly threads: readonly CommentThread[];
}

export async function loadAllThreads(
  projectId: string,
  artifactId: string,
  filter: ThreadFilter,
  cursor: string | null = null,
  collected: readonly CommentThread[] = [],
): Promise<ListedThreads> {
  const page = await api.comments(projectId, artifactId, {
    dispatched: null,
    since: null,
    state: null,
    versionId: null,
    ...filter,
    cursor,
    limit: threadPageSize,
  });
  const next = [...collected, ...page.items];
  return page.nextCursor === null
    ? {currentVersionId: page.currentVersionId, threads: next}
    : loadAllThreads(projectId, artifactId, filter, page.nextCursor, next);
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
