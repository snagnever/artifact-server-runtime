import {MessageSquarePlusIcon} from "lucide-react";
import {Icon} from "@/components/icon";
import {useContext, useRef, useState} from "react";

import type {MentionInput} from "@/api/mentions";
import {CommentComposer} from "@/components/comments/comment-composer";
import {useCommentDraft, type DraftContext} from "@/components/comments/comment-drafts";
import {maximumCommentBodyCharacters} from "@/components/comments/comment-limits";
import {t} from "@/language/language";

import {SingleKeyShortcuts} from "./review-shortcuts.tsx";

/** Whole-version notes and replies share recovery behavior, never storage keys. */
export function ReviewDraftComposer({
  context,
  onClose,
  submit,
}: {
  readonly context: DraftContext;
  /** The composer is alone in a card. It starts open, and the card leaves with it. */
  readonly onClose?: () => void;
  readonly submit: (
    value: string,
    key: string,
    mentions: readonly MentionInput[],
  ) => Promise<boolean>;
}) {
  const draft = useCommentDraft(context);
  const [body, setBody] = useState(draft.initialBody);
  const [state, setState] = useState<"closed" | "editing" | "restored">(
    onClose !== undefined ? "editing" : draft.restored ? "restored" : "closed",
  );
  const trigger = useRef<HTMLButtonElement>(null);
  const reply = context.threadId !== null;
  const shortcut = useContext(SingleKeyShortcuts) && !reply;
  const label = reply ? t("Reply") : t("Add a comment");
  const resume = reply ? t("Resume reply") : t("Resume draft");
  const collapse = () => {
    if (onClose !== undefined) {
      onClose();
      return;
    }
    setState("closed");
    window.requestAnimationFrame(() => {
      if (document.activeElement === document.body) trigger.current?.focus({preventScroll: true});
    });
  };

  return (
    <div
      className={reply ? "as-comment-reply-composer" : undefined}
      data-expanded={state !== "closed"}
      data-new-thread-composer={reply ? undefined : true}
    >
      {state === "closed" ? (
        <button
          aria-keyshortcuts={shortcut ? "C" : undefined}
          className={reply ? "as-button as-comment-reply-trigger" : "as-comments__start"}
          onClick={() => setState("editing")}
          ref={trigger}
          type="button"
        >
          {reply ? null : <Icon icon={MessageSquarePlusIcon} size={18} />}
          {body.trim() === "" ? label : resume}
          {shortcut ? <kbd aria-hidden="true">C</kbd> : null}
        </button>
      ) : (
        <CommentComposer
          autoFocus={state === "editing"}
          cancelLabel={reply || onClose !== undefined ? t("Cancel") : t("Minimize")}
          draftRestored={draft.restored}
          initialBody={body}
          inputId={reply ? `review-reply-${context.threadId}` : `review-new-thread-${context.versionId}`}
          label={label}
          maximumCharacters={maximumCommentBodyCharacters}
          onBodyChange={(value) => {
            setBody(value);
            draft.onBodyChange(value);
          }}
          onCancel={collapse}
          onDiscardDraft={() => {
            setBody("");
            draft.onDiscard();
            collapse();
          }}
          onSubmit={async (value, key, mentions) => {
            const posted = await draft.post(() => submit(value, key, mentions));
            if (posted) {
              setBody("");
              collapse();
            }
            return posted;
          }}
          placeholder={reply ? t("Write your reply.") : t("Describe what should change and why.")}
          submitLabel={reply ? t("Post reply") : t("Post comment")}
        />
      )}
    </div>
  );
}
