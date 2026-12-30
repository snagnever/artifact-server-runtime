import {useContext} from "react";

import type {ArtifactMention} from "@/api/mentions";
import {plural, t} from "@/language/language";
import {listed} from "@/language/listed";

import {CommentMentions} from "./comment-mentions.ts";
import {commentParts} from "./mention-text.ts";

/** What happened to a comment that mentions an agent. */
function agentNotice({agent, label}: ArtifactMention): string | null {
  if (agent === null) return null;
  const name = agent.displayName ?? label;
  switch (agent.state) {
    // The answer is in the thread, below the comment.
    case "answered":
      return null;
    case "waiting":
      return t("Waiting for an agent that answers to @{name}.", {name: label});
    case "claimed":
      return t("{name} is getting this comment.", {name});
    case "delivered":
      return t("{name} got this comment.", {name});
    case "failed":
      return t("{name} could not get this comment. Mention it again in a reply.", {name});
    case "expired":
      return t("No agent got this comment in 7 days. Mention it again in a reply.");
  }
  return null;
}

/** The text of a comment with a mark on each mention. */
export function MarkedText({body, commentId}: {
  readonly body: string;
  readonly commentId: string;
}) {
  const session = useContext(CommentMentions);
  return commentParts(body, session?.mentionsOf(commentId) ?? []).map(({mention, text}, index) =>
    mention === null ? text : (
      <span
        className="as-mention"
        data-own={mention.kind === "member" && mention.target === session?.principalId}
        // The parts of one text keep their order.
        key={index}
      >
        {text}
      </span>
    ));
}

/**
 * A comment with its mentions and what the agents did with them. The person who
 * wrote it also reads which members got a notice.
 */
export function CommentText({authorId, body, commentId}: {
  readonly authorId: string;
  readonly body: string;
  readonly commentId: string;
}) {
  const session = useContext(CommentMentions);
  const mentions = session?.mentionsOf(commentId) ?? [];
  const text = body.toLowerCase();
  const noticed = session?.principalId !== authorId ? [] : mentions
    .flatMap(({kind, label}) => kind === "member" ? [{label, place: text.indexOf(`@${label.toLowerCase()}`)}] : [])
    .toSorted((a, b) => a.place - b.place)
    .map(({label}) => label);
  const notices = mentions.flatMap((mention) => {
    const notice = agentNotice(mention);
    return notice === null ? [] : [{notice, state: mention.agent?.state, target: mention.target}];
  });
  return (
    <>
      <p><MarkedText body={body} commentId={commentId} /></p>
      {noticed.length === 0 ? null : (
        <p className="as-mention-notice">
          {plural(noticed.length, "{names} got a notice.##one person", "{names} got a notice.", {
            names: listed(noticed),
          })}
        </p>
      )}
      {notices.length === 0 ? null : (
        <ul aria-label={t("Mentioned agents")} className="as-mention-states">
          {notices.map(({notice, state, target}) => <li data-state={state} key={target}>{notice}</li>)}
        </ul>
      )}
    </>
  );
}
