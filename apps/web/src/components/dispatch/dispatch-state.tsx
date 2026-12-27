import type {AgentDispatch, AgentDispatchState, AgentPresence} from "@/api/client";
import {currentLocale, type PlainMessage, t} from "@/language/language";
import {formatTimestamp} from "@/lib/presentation";

import {PresenceGlyph, presenceRing} from "./presence-avatar";

const stateLabels = {
  addressed: "Addressed",
  canceled: "Canceled",
  claimed: "Claimed",
  delivered: "Delivered",
  failed: "Failed",
  queued: "Queued",
} as const satisfies Record<AgentDispatchState, PlainMessage>;

/** True while a send can still be called back from its agent. */
export function dispatchIsCancelable(state: AgentDispatchState): boolean {
  return state === "queued" || state === "claimed";
}

function unknownState(state: never): never {
  throw new Error(`Unsupported delivery state: ${String(state)}`);
}

function receiptDescription(dispatch: AgentDispatch, agent: AgentPresence | undefined): string {
  switch (dispatch.state) {
    case "queued":
      return agent?.capabilities?.evidence === "mailbox"
        ? t("Waiting for the agent’s next check-in.")
        : t("Waiting for the agent to pick this up.");
    case "claimed":
      return t("The agent picked this up. You can still cancel.");
    case "delivered":
      return t("The agent received the comments. You can no longer cancel.");
    case "addressed":
      return t("All comments in this send were resolved.");
    case "canceled":
      return t("This comment is available to review again.");
    case "failed":
      return dispatch.failureReason === "agent_unavailable"
        ? t("The agent stopped checking in. Choose a connected agent to try again.")
        : t("Delivery failed. You can send this comment again.");
  }
  return unknownState(dispatch.state);
}

/** The recorded recipient and time belong to the send. Live activity is
 * separate and only applies if the agent identifies this exact dispatch. */
export function DispatchReceipt({
  agent,
  directory,
  dispatch,
  hasReplies,
}: {
  readonly agent: AgentPresence | undefined;
  readonly directory: string | null;
  readonly dispatch: AgentDispatch;
  readonly hasReplies: boolean;
}) {
  const date = new Date(dispatch.updatedAt);
  const live = agent?.activeDispatchId === dispatch.id && !hasReplies &&
    (dispatch.state === "claimed" || dispatch.state === "delivered");
  const activity = live && agent !== undefined ? presenceRing(agent) : null;
  return (
    <div className="as-dispatch-receipt" data-state={dispatch.state}>
      <div className="as-dispatch-receipt__heading">
        {agent === undefined ? null : <PresenceGlyph kind={agent.kind} ring={presenceRing(agent)} />}
        <strong><bdi>{dispatch.agentDisplayName}</bdi></strong>
        <span>{t(stateLabels[dispatch.state])}</span>
        <time dateTime={dispatch.updatedAt} title={formatTimestamp(dispatch.updatedAt)}>
          {date.toLocaleString(currentLocale(), {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"})}
        </time>
      </div>
      {directory === null ? null : <div className="as-agent-folder" dir="auto">{directory}</div>}
      <p>{receiptDescription(dispatch, agent)}</p>
      {activity === "working" || activity === "replying" ? (
        <p>{activity === "working" ? t("Working on this feedback…") : t("Writing a reply…")}</p>
      ) : null}
    </div>
  );
}
