import {MessageSquareIcon, MessageSquarePlusIcon, PanelRightIcon, XIcon} from "lucide-react";

import type {CommentThread} from "@/api/client";
import {MarkedText} from "@/components/comments/comment-text";
import {Icon} from "@/components/icon";
import {plural, t} from "@/language/language";
import {errorText} from "@/lib/presentation";

import {versionLabel} from "./review-comment-parts.tsx";
import type {ReviewCommentSession} from "./use-review-comments.ts";

/** The open comments in full screen. Each row goes to the place of its comment. */
export function PageCommentList({onClose, onCompose, onOpenPanel, onSelect, session}: {
  readonly onClose: () => void;
  /** Null for a person who can only read. */
  readonly onCompose: (() => void) | null;
  readonly onOpenPanel: () => void;
  readonly onSelect: (thread: CommentThread) => void;
  readonly session: ReviewCommentSession;
}) {
  // The marks in the page have the same numbers and the same order.
  const threads = session.annotations.flatMap(({threadId}, index) => {
    const thread = session.threads.find(({id}) => id === threadId);
    return thread?.state === "open" ? [{number: index + 1, thread}] : [];
  });
  const others = session.otherThreads.filter(({state}) => state === "open")
    .map((thread) => ({number: null, thread}));
  return (
    <div className="as-page-comments" tabIndex={-1}>
      <div className="as-page-comment__top">
        <h2>{t("Comments")}</h2>
        <button aria-label={t("Open the comments panel")} className="as-icon-button" onClick={onOpenPanel} title={t("Open the comments panel")} type="button">
          <Icon icon={PanelRightIcon} />
        </button>
        <button aria-label={t("Close comments")} className="as-icon-button" onClick={onClose} title={t("Close comments")} type="button">
          <Icon icon={XIcon} />
        </button>
      </div>
      {session.loadError === null ? null : (
        <p className="as-comments__error" role="alert">
          {t("Couldn’t load comments.")} {errorText(session.loadError)}{" "}
          <button disabled={session.loading} onClick={() => void session.reload()} type="button">
            {session.loading ? t("Retrying…") : t("Retry comments")}
          </button>
        </p>
      )}
      {threads.length === 0 && others.length === 0 ? session.loadError !== null ? null : (
        <p className="as-inspector-empty">
          {session.loading ? t("Loading comments…")
            : session.threads.length > 0 ? t("All comments on this version are resolved.")
            : t("No open comments on this version.")}
        </p>
      ) : (
        <ol>
          {[...threads, ...others].map(({number, thread}) => (
            <li key={thread.id}>
              <button data-comment-row onClick={() => onSelect(thread)} type="button">
                {thread.path === null || number === null
                  ? <Icon icon={MessageSquareIcon} size={18} />
                  : <span className="as-comment-pin">{number}</span>}
                <span className="as-page-comments__text">
                  <span className="as-page-comments__body"><MarkedText body={thread.body} commentId={thread.id} /></span>
                  <small>
                    {[
                      thread.author.displayName,
                      number === null ? versionLabel(session, thread) : null,
                      thread.path !== null && thread.path !== session.activePath ? thread.path : null,
                      thread.replyCount === 0 ? null : plural(thread.replyCount, "{count} reply", "{count} replies"),
                    ].filter((part) => part !== null).join(" · ")}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {onCompose === null ? null : (
        <button className="as-button as-page-comments__add" onClick={onCompose} type="button">
          <Icon icon={MessageSquarePlusIcon} />
          {t("Add a comment")}
        </button>
      )}
    </div>
  );
}
