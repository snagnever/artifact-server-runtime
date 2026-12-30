import { useId, useLayoutEffect, useRef, useState } from "react";

import type {MentionInput} from "@/api/mentions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {formatNumber, plural, t} from "@/language/language";
import {listed} from "@/language/listed";

import {MentionList, mentionOptionId} from "./mention-list.tsx";
import {useMentionSearch} from "./use-mention-search.ts";

/**
 * Bounded comment body editor.
 *
 * A retry of the same text reuses the original key. Changing the text
 * after a failure starts a new request, as required by the API. An at sign
 * offers the people and the agents that the comment can mention.
 */
export function CommentComposer({
  autoFocus = false,
  cancelLabel,
  commentId,
  draftRestored = false,
  initialBody,
  inputId,
  label,
  maximumCharacters,
  onBodyChange,
  onCancel,
  onDiscardDraft,
  onSubmit,
  placeholder = t("Describe what should change and why."),
  submitDisabled = false,
  submitLabel,
}: {
  readonly autoFocus?: boolean;
  readonly cancelLabel: string | null;
  /** The stored comment that the person edits. */
  readonly commentId?: string;
  /** True when `initialBody` came out of the draft store, not the caller. */
  readonly draftRestored?: boolean;
  readonly initialBody: string;
  readonly inputId: string;
  readonly label: string;
  readonly maximumCharacters: number;
  /** Only direct edits belong here. The draft store owns successful posts and discards. */
  readonly onBodyChange?: (body: string) => void;
  readonly onCancel: (() => void) | null;
  readonly onDiscardDraft?: () => void;
  readonly onSubmit: (
    body: string,
    idempotencyKey: string,
    mentions: readonly MentionInput[],
  ) => Promise<boolean>;
  /** What to write in the empty field. */
  readonly placeholder?: string;
  /** The text can change, but a click or a key does not post it yet. */
  readonly submitDisabled?: boolean;
  readonly submitLabel: string;
}) {
  const [body, setBody] = useState(initialBody);
  const [pending, setPending] = useState(false);
  const [unchecked, setUnchecked] = useState(false);
  const attempt = useRef<{body: string; key: string} | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const nextCaret = useRef<number | null>(null);
  const listId = useId();
  const change = (next: string): void => {
    setBody(next);
    setUnchecked(false);
    onBodyChange?.(next);
  };
  const search = useMentionSearch({
    body,
    commentId,
    onInsert: (next, caret) => {
      nextCaret.current = caret;
      change(next);
    },
  });
  useLayoutEffect(() => {
    // The browser moves the caret to the end when the value changes.
    if (nextCaret.current === null) return;
    field.current?.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  }, [body]);
  const agents = search.mentions.flatMap(({input, label: name}) =>
    input.kind === "agent" ? [`@${name}`] : []);
  const noticed = search.newMembers.map(({label: name}) => name);
  const trimmed = body.trim();
  const tooLong = trimmed.length > maximumCharacters;

  const submit = async () => {
    if (pending || submitDisabled || trimmed === "" || tooLong) return;
    setPending(true);
    setUnchecked(false);
    try {
      const mentions = await search.resolve(trimmed).catch(() => null);
      if (mentions === null) {
        setUnchecked(true);
        return;
      }
      const written = JSON.stringify([trimmed, mentions]);
      if (attempt.current?.body !== written) {
        attempt.current = {body: written, key: crypto.randomUUID()};
      }
      if (await onSubmit(trimmed, attempt.current.key, mentions)) {
        attempt.current = null;
        setBody("");
      }
    } finally {
      setPending(false);
    }
  };

  const discardDraft = () => {
    attempt.current = null;
    setBody("");
    onDiscardDraft?.();
  };

  return (
    <div className="as-comment-composer grid gap-2">
      <div className="as-comment-composer__header flex items-baseline justify-between gap-2">
        <Label className="as-comment-composer__label" htmlFor={inputId}>
          {label}
        </Label>
        {(draftRestored || onDiscardDraft !== undefined) && trimmed !== "" ? (
          <span className="flex items-baseline gap-2">
            <span className="text-xs text-muted-foreground" data-draft-marker>
              {t("Draft")}
            </span>
            {onDiscardDraft === undefined ? null : (
              <button
                className="text-xs text-muted-foreground underline"
                disabled={pending}
                onClick={discardDraft}
                type="button"
              >
                {t("Discard")}
              </button>
            )}
          </span>
        ) : null}
      </div>
      <Textarea
        aria-activedescendant={search.highlighted === undefined
          ? undefined
          : mentionOptionId(listId, search.highlighted.key)}
        aria-autocomplete="list"
        aria-controls={search.highlighted === undefined ? undefined : listId}
        aria-describedby={tooLong ? `${inputId}-limit` : undefined}
        aria-invalid={tooLong}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        autoFocus={autoFocus}
        className="as-comment-composer__input"
        disabled={pending}
        id={inputId}
        onBlur={() => search.onCaret(body, null)}
        onChange={({currentTarget}) => {
          change(currentTarget.value);
          search.onCaret(currentTarget.value, caretOf(currentTarget));
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || pending) return;
          if (search.onKeyDown(event)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            // A key that the person holds down is not a new decision.
            if (!event.repeat) void submit();
          }
          if (event.key === "Escape" && onCancel !== null) {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        onSelect={({currentTarget}) => search.onCaret(currentTarget.value, caretOf(currentTarget))}
        placeholder={placeholder}
        ref={field}
        value={body}
      />
      <MentionList
        anchor={field}
        highlighted={search.highlighted}
        id={listId}
        onClose={search.close}
        onPoint={search.setActive}
        onSelect={search.select}
        options={search.options}
      />
      {agents.length === 0 && noticed.length === 0 ? null : (
        <p className="as-mention-summary text-xs text-muted-foreground" role="status">
          {noticed.length === 0 ? null : plural(
            noticed.length,
            "{names} will get a notice.##one person",
            "{names} will get a notice.",
            {names: listed(noticed)},
          )}
          {agents.length === 0 ? null : ` ${t("Mentions {names}.", {names: listed(agents)})}`}
          {search.waiting.length === 0 ? null : ` ${
            t("No connected agent answers to {names} now. The comment waits for up to 7 days.", {
              names: listed(search.waiting),
            })
          }`}
        </p>
      )}
      {unchecked ? (
        <p className="text-xs text-destructive" role="alert">
          {t("Couldn’t check who this comment mentions. Try again.")}
        </p>
      ) : null}
      {tooLong
        ? (
          <p className="text-xs text-destructive" id={`${inputId}-limit`} role="alert">
            {t("A comment holds at most {maximum} characters. Remove {excess}.", {
              excess: formatNumber(trimmed.length - maximumCharacters),
              maximum: formatNumber(maximumCharacters),
            })}
          </p>
        )
        : null}
      <div className="as-comment-composer__actions flex flex-wrap gap-2">
        <Button
          aria-keyshortcuts="Control+Enter Meta+Enter"
          disabled={pending || submitDisabled || trimmed === "" || tooLong}
          title={t("Post with Control or Command + Enter")}
          onClick={() => void submit()}
          size="xs"
          type="button"
        >
          {pending ? t("Saving…") : submitLabel}
        </Button>
        {onCancel === null || cancelLabel === null
          ? null
          : (
            <Button
              disabled={pending}
              onClick={onCancel}
              size="xs"
              type="button"
              variant="ghost"
            >
              {cancelLabel}
            </Button>
          )}
      </div>
    </div>
  );
}

/** The caret of a text field, or null while the person selects a text. */
function caretOf({selectionEnd, selectionStart}: HTMLTextAreaElement): number | null {
  return selectionStart === selectionEnd ? selectionStart : null;
}
