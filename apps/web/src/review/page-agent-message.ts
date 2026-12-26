import {api} from "@/api/client";
import type {PageConfirmations} from "@/page-runtime/confirmations";
import {PageRequestRefused} from "@/page-runtime/connection";
import type {PageResult} from "@/page-runtime/protocol";

import type {PageVersion} from "./page-publication.ts";

/** Show the text of a page, and send it to the agent that the person selects. */
export async function sendAgentMessage(
  {artifactId, projectId, versionId}: PageVersion,
  confirmations: PageConfirmations,
  text: string,
): Promise<PageResult> {
  // A second question is refused before Review reads the agents.
  if (confirmations.isOpen) throw new PageRequestRefused("conflict");
  const agents = (await api.agentPresence()).filter(({connected}) => connected);
  if (agents.length === 0) throw new PageRequestRefused("unavailable");
  // A second attempt after a lost answer must not send the text again.
  const idempotencyKeys = new Map<string, string>();
  return confirmations.confirm("agent", {
    kind: "agentMessage",
    message: {
      agents: agents.map(({capabilities, displayName, id, workingDirectory}) => ({
        // An agent with a mailbox has no directory and does not get the message immediately.
        detail: capabilities?.evidence === "mailbox"
          ? "gets it at its next check-in"
          : workingDirectory,
        id,
        name: displayName,
      })),
      send: async (agentId) => {
        const key = idempotencyKeys.get(agentId) ?? crypto.randomUUID();
        idempotencyKeys.set(agentId, key);
        try {
          await api.sendPageMessage(projectId, artifactId, {agentId, text, versionId}, key);
          return true;
        } catch {
          return false;
        }
      },
      text,
    },
  });
}
