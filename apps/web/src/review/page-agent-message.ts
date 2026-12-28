import {api} from "@/api/client";
import {t} from "@/language/language";
import type {ReachableAgent} from "@/page-runtime/agent-message";
import type {PageConfirmations} from "@/page-runtime/confirmations";
import {PageRequestRefused} from "@/page-runtime/connection";
import type {PageResult} from "@/page-runtime/protocol";

import type {PageVersion} from "./page-publication.ts";

/** Describe an agent for the person who selects it. */
export function reachableAgent({displayName, evidence, id, workingDirectory}: {
  readonly displayName: string;
  readonly evidence: "channel" | "mailbox" | "native" | undefined;
  readonly id: string;
  readonly workingDirectory: string;
}): ReachableAgent {
  // An agent with a mailbox has no directory and does not get a text immediately.
  const isMailbox = evidence === "mailbox";
  return {
    detail: isMailbox ? t("gets it at its next check-in") : workingDirectory,
    id,
    isMailbox,
    name: displayName,
  };
}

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
      agents: agents.map(({capabilities, ...agent}) =>
        reachableAgent({...agent, evidence: capabilities?.evidence})
      ),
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
