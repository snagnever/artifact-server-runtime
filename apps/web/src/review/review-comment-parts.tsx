import type {CommentReply, CommentThread} from "@/api/client";
import {currentLocale, plural, t} from "@/language/language";
import {formatTimestamp} from "@/lib/presentation";

import {ReviewReply} from "./review-reply.tsx";
import type {ReviewCommentSession} from "./use-review-comments.ts";

/** Who wrote a comment, when that person wrote it, and its state. */
export function CommentHeader({thread}: {readonly thread: CommentThread}) {
  const {displayName} = thread.author;
  return (
    <header>
      <span aria-hidden="true" className="as-comment-initials">
        {displayName.trim().split(/\s+/u).slice(0, 2).map((word) => word[0]).join("").toUpperCase()}
      </span>
      <strong title={displayName}>{displayName}</strong>
      <time dateTime={thread.createdAt} title={formatTimestamp(thread.createdAt)}>
        {new Date(thread.createdAt).toLocaleTimeString(currentLocale(), {hour: "numeric", minute: "2-digit"})}
      </time>
      <span className={thread.state === "open" ? "as-visually-hidden" : undefined} data-state={thread.state}>
        {thread.state === "open" ? t("open##a comment that is not resolved") : t("resolved##a comment")}
      </span>
    </header>
  );
}

/** The version of a comment that is not on the version on the screen. */
export function versionLabel({versionNumber}: ReviewCommentSession, thread: CommentThread): string {
  const number = versionNumber(thread);
  return number === null ? t("Another version") : t("Version {number}", {number});
}

/** Whether the comment is on another version than the one on the screen. */
export function isOnOtherVersion(session: ReviewCommentSession, {versionId}: CommentThread): boolean {
  return versionId !== session.versionId;
}

/** Show a comment of another version beside the page that it is about. */
export function OpenOtherVersion({session, thread}: {
  readonly session: ReviewCommentSession;
  readonly thread: CommentThread;
}) {
  const number = session.versionNumber(thread);
  return (
    <button className="as-button" onClick={() => session.openOther(thread)} type="button">
      {number === null ? t("Open its version") : t("Open version {number}", {number})}
    </button>
  );
}

/** The answers to a comment, which their authors can change. */
export function CommentReplies({canDeleteAny, canMutate, onDelete, onUpdate, principalId, replies}: {
  readonly canDeleteAny: boolean;
  readonly canMutate: boolean;
  readonly onDelete: (reply: CommentReply) => Promise<boolean>;
  readonly onUpdate: ReviewCommentSession["updateReply"];
  readonly principalId: string;
  readonly replies: readonly CommentReply[];
}) {
  if (replies.length === 0) return null;
  const count = plural(replies.length, "{count} reply", "{count} replies");
  return (
    <section aria-label={count} className="as-comment-card__conversation">
      <p className="as-comment-card__conversation-label">{count}</p>
      <ol className="as-comment-replies">
        {replies.map((reply) => (
          <ReviewReply
            canDeleteAny={canDeleteAny}
            canMutate={canMutate}
            key={reply.id}
            onDelete={onDelete}
            onUpdate={onUpdate}
            principalId={principalId}
            reply={reply}
          />
        ))}
      </ol>
    </section>
  );
}
