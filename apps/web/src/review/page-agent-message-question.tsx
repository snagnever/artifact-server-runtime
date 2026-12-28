import {useState} from "react";

import {t} from "@/language/language";
import {visibleText} from "@/lib/visible-text";
import type {ProposedAgentMessage} from "@/page-runtime/agent-message";
import type {ConfirmationAnswer} from "@/page-runtime/confirmations";

import {AcceptButton} from "./accept-button.tsx";
import {AgentField, onlyAgent} from "./page-agent-field.tsx";

/** Show the complete text, and let the person select the agent that gets it. */
export function AgentMessageQuestion({answer, message}: {
  readonly answer: (answer: ConfirmationAnswer) => void;
  readonly message: ProposedAgentMessage;
}) {
  const {agents, send, text} = message;
  const [agentId, setAgentId] = useState(onlyAgent(agents));
  const [state, setState] = useState<"failed" | "ready" | "sending">("ready");
  const submit = async (): Promise<void> => {
    setState("sending");
    if (await send(agentId)) answer({result: {sent: true}});
    else setState("failed");
  };
  return (
    <>
      <h2>{t("Send this message to an agent?")}</h2>
      <p>{t("The page wrote this text. The agent receives it as a request from you.")}</p>
      <pre className="as-page-data__message" dir="auto" tabIndex={0}>{visibleText(text)}</pre>
      <AgentField agentId={agentId} agents={agents} select={setAgentId} />
      {state === "failed"
        ? <p role="alert">{t("The message was not sent. The agent can be disconnected. Try again.")}</p>
        : null}
      <div className="as-page-data__actions">
        <AcceptButton
          disabled={agentId === "" || state === "sending"}
          onClick={() => void submit()}
        >
          {t("Send message")}
        </AcceptButton>
        <button className="as-button" onClick={() => answer({code: "declined"})} type="button">
          {t("Don’t send")}
        </button>
      </div>
    </>
  );
}
