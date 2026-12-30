import {Popover} from "@base-ui/react/popover";
import {BellIcon} from "lucide-react";
import {useCallback, useEffect, useRef, useState} from "react";

import {authorName} from "@/api/author-name";
import {api} from "@/api/client";
import type {OwnMention, OwnMentions} from "@/api/mentions";
import {useCommentPoll} from "@/components/comments/comment-poll";
import {Icon} from "@/components/icon";
import {formatNumber, plural, t} from "@/language/language";
import {Text} from "@/language/text";
import {errorText, formatTimestamp} from "@/lib/presentation";

import {ReviewHint} from "./review-hint.tsx";

const pollIntervalMilliseconds = 30_000;

/** The comments that mention or answer the person, with the number that they did not read. */
export function ReviewMentions({hasMembers, onOpen}: {
  /** Without other people, nobody mentions or answers this person, and an empty list has no use. */
  readonly hasMembers: boolean;
  readonly onOpen: (mention: OwnMention) => void;
}) {
  const [mentions, setMentions] = useState<OwnMentions | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [open, setOpen] = useState(false);
  const request = useRef(0);
  const update = useCallback(async (read: () => Promise<OwnMentions>): Promise<void> => {
    const current = ++request.current;
    try {
      const answer = await read();
      if (request.current !== current) return;
      setMentions(answer);
      setError(null);
    } catch (caught) {
      if (request.current !== current) return;
      setError(caught instanceof Error ? caught : new Error(t("Couldn’t load the mentions.")));
    }
  }, []);
  const load = useCallback(() => update(api.ownMentions), [update]);
  useEffect(() => {
    void load();
    return () => { request.current += 1; };
  }, [load]);
  useCommentPoll(load, true, pollIntervalMilliseconds);

  const unread = mentions?.unread ?? 0;
  const items = mentions?.items ?? [];
  const label = unread === 0
    ? t("Mentions and replies")
    : plural(unread, "Mentions and replies, {count} unread##one comment", "Mentions and replies, {count} unread");
  if (!hasMembers && items.length === 0) return null;
  return (
    <Popover.Root
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void load();
      }}
      open={open}
    >
      <ReviewHint hint={t("Mentions and replies")}>
        <Popover.Trigger aria-label={label} className="as-icon-button">
          <Icon icon={BellIcon} />
          {unread === 0 ? null : (
            <span aria-hidden="true" className="as-icon-button__badge">
              {unread > 99 ? "99+" : formatNumber(unread)}
            </span>
          )}
        </Popover.Trigger>
      </ReviewHint>
      <Popover.Portal>
        <Popover.Positioner align="end" className="as-focus-options" sideOffset={6}>
          <Popover.Popup className="as-own-mentions">
            <header>
              <Popover.Title>{t("Mentions and replies")}</Popover.Title>
              {unread === 0 ? null : (
                <button
                  className="as-button"
                  onClick={() => void update(() => api.readOwnMentions(null))}
                  type="button"
                >
                  {t("Mark all as read")}
                </button>
              )}
            </header>
            {error === null ? null : <p role="alert">{errorText(error)}</p>}
            {items.length > 0 || error !== null ? null : (
              <p>{mentions === null ? t("Loading…") : t("When a person answers your comment or writes @ and your name, it appears here.")}</p>
            )}
            {items.length === 0 ? null : (
              <ul>
                {items.map((mention) => (
                  <li key={mention.commentId}>
                    <button
                      data-unread={mention.readAt === null}
                      onClick={() => {
                        setOpen(false);
                        if (mention.readAt === null) {
                          void update(() => api.readOwnMentions(mention.commentId));
                        }
                        onOpen(mention);
                      }}
                      type="button"
                    >
                      <span>
                        {mention.readAt === null
                          ? <span className="as-visually-hidden">{t("Unread")}{" "}</span> : null}
                        <Text
                          message={mention.reason === "reply"
                            ? "{author} replied to you in {artifact}"
                            : "{author} mentioned you in {artifact}"}
                          values={{
                            artifact: <strong>{mention.artifactName}</strong>,
                            author: <strong>{authorName(mention.authorId, mention.authorName)}</strong>,
                          }}
                        />
                      </span>
                      <q>{mention.body}</q>
                      <time dateTime={mention.createdAt}>{formatTimestamp(mention.createdAt)}</time>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
