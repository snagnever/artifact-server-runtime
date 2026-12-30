import {CheckIcon, ListIcon, XIcon} from "lucide-react";
import {useRef, useState} from "react";

import type {CommentThread} from "@/api/client";
import {CommentText} from "@/components/comments/comment-text";
import {Icon} from "@/components/icon";
import {t} from "@/language/language";
import {reviewAnchorSchema} from "@/review-frame/protocol";

import {CommentHeader, CommentReplies, isOnOtherVersion, OpenOtherVersion, versionLabel} from "./review-comment-parts.tsx";
import {ReviewDraftComposer} from "./review-draft-composer.tsx";
import type {ReviewCommentSession} from "./use-review-comments.ts";

/** One comment in full screen: read it, answer it, and resolve it. */
export function PageCommentThread({
  canComment,
  canDeleteAny,
  onClose,
  onShowList,
  principalId,
  session,
  thread,
}: {
  readonly canComment: boolean;
  readonly canDeleteAny: boolean;
  readonly onClose: () => void;
  readonly onShowList: () => void;
  readonly principalId: string;
  readonly session: ReviewCommentSession;
  readonly thread: CommentThread;
}) {
  const [changing, setChanging] = useState(false);
  const card = useRef<HTMLElement>(null);
  const open = thread.state === "open";
  const lost = open && thread.path !== null && session.unanchoredIds.includes(thread.id);
  const other = isOnOtherVersion(session, thread);
  const byPage = reviewAnchorSchema.safeParse(thread.anchor).data?.proposedBy === "page";
  const changeState = async (): Promise<void> => {
    setChanging(true);
    await session.changeState(thread);
    setChanging(false);
    // The button was not available during the change, so it lost the focus.
    window.requestAnimationFrame(() => {
      if (document.activeElement === document.body) card.current?.focus({preventScroll: true});
    });
  };
  return (
    <article className="as-comment-card" ref={card} tabIndex={-1}>
      <div className="as-page-comment__top">
        <CommentHeader thread={thread} />
        <button aria-label={t("Show comments")} className="as-icon-button" onClick={onShowList} title={t("Show comments")} type="button">
          <Icon icon={ListIcon} />
        </button>
        <button aria-label={t("Close comment")} className="as-icon-button" onClick={onClose} title={t("Close comment")} type="button">
          <Icon icon={XIcon} />
        </button>
      </div>
      <div className="as-comment-card__body">
        <CommentText authorId={thread.author.principalId} body={thread.body} commentId={thread.id} />
        {thread.path === null || lost || byPage || other ? (
          <footer>
            {other ? <span>{versionLabel(session, thread)}</span> : null}
            {thread.path === null ? <span>{t("Whole version")}</span> : null}
            {byPage ? <span>{t("Proposed by the page")}</span> : null}
            {lost ? <small>{t("Location unavailable in this version. The saved selection could not be found.")}</small> : null}
          </footer>
        ) : null}
      </div>
      <CommentReplies
        canDeleteAny={canDeleteAny}
        canMutate={canComment}
        onDelete={session.deleteReply}
        onUpdate={session.updateReply}
        principalId={principalId}
        replies={session.repliesByThread.get(thread.id) ?? []}
      />
      {canComment || other ? (
        <div className="as-comment-card__actions">
          {canComment && open && session.artifactId !== null ? (
            <ReviewDraftComposer
              context={{artifactId: session.artifactId, principalId, threadId: thread.id, versionId: null}}
              submit={(body, key, mentions) => session.createReply(thread, body, key, mentions)}
            />
          ) : null}
          {other ? <OpenOtherVersion session={session} thread={thread} /> : null}
          {canComment ? (
            <button className="as-button" disabled={changing} onClick={() => void changeState()} type="button">
              {open ? <Icon icon={CheckIcon} size={15} /> : null}
              {changing ? open ? t("Resolving…") : t("Reopening…") : open ? t("Resolve") : t("Reopen")}
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
