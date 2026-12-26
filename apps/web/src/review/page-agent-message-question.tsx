import {useId, useState} from "react";

import {visibleText} from "@/lib/visible-text";
import type {ProposedAgentMessage} from "@/page-runtime/agent-message";
import type {ConfirmationAnswer} from "@/page-runtime/confirmations";

/** Show the complete text, and let the person select the agent that gets it. */
export function AgentMessageQuestion({answer, message}: {
  readonly answer: (answer: ConfirmationAnswer) => void;
  readonly message: ProposedAgentMessage;
}) {
  const {agents, send, text} = message;
  const [agentId, setAgentId] = useState(agents.length === 1 ? agents[0]?.id ?? "" : "");
  const [state, setState] = useState<"failed" | "ready" | "sending">("ready");
  const selectId = useId();
  const submit = async (): Promise<void> => {
    setState("sending");
    if (await send(agentId)) answer({result: {sent: true}});
    else setState("failed");
  };
  return (
    <>
      <h2>Send this message to an agent?</h2>
      <p>The page wrote this text. The agent receives it as a request from you.</p>
      <pre className="as-page-data__message" dir="auto" tabIndex={0}>{visibleText(text)}</pre>
      <div className="as-page-data__field">
        <label htmlFor={selectId}>Agent</label>
        <select id={selectId} onChange={({target}) => setAgentId(target.value)} value={agentId}>
          {agents.length === 1 ? null : <option disabled value="">Select an agent</option>}
          {agents.map(({detail, id, name}) => (
            <option key={id} value={id}>{`${name} · ${detail}`}</option>
          ))}
        </select>
      </div>
      {state === "failed"
        ? <p role="alert">The message was not sent. The agent can be disconnected. Try again.</p>
        : null}
      <div className="as-page-data__actions">
        <button
          className="as-button as-button--primary"
          disabled={agentId === "" || state === "sending"}
          onClick={() => void submit()}
          type="button"
        >
          Send message
        </button>
        <button className="as-button" onClick={() => answer({code: "declined"})} type="button">
          Don’t send
        </button>
      </div>
    </>
  );
}
