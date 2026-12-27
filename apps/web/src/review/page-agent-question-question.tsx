import {useState} from "react";

import {t} from "@/language/language";
import {visibleText} from "@/lib/visible-text";
import type {ProposedAgentQuestion} from "@/page-runtime/agent-message";
import type {ConfirmationAnswer} from "@/page-runtime/confirmations";

import {AgentField, onlyAgent} from "./page-agent-field.tsx";

/** Show the complete question, and let the person select the agent that answers it. */
export function AgentQuestionQuestion({answer, question}: {
  readonly answer: (answer: ConfirmationAnswer) => void;
  readonly question: ProposedAgentQuestion;
}) {
  const {findAgents, schema, send, text} = question;
  const [agents, setAgents] = useState(question.agents);
  const [agentId, setAgentId] = useState(onlyAgent(question.agents));
  const [state, setState] = useState<"busy" | "failed" | "ready">("ready");
  const lookAgain = async (): Promise<void> => {
    setState("busy");
    try {
      const found = await findAgents();
      setAgents(found);
      setAgentId((selected) =>
        found.some(({id}) => id === selected) ? selected : onlyAgent(found)
      );
    } finally {
      setState("ready");
    }
  };
  const submit = async (): Promise<void> => {
    setState("busy");
    const sent = await send(agentId);
    if (sent === null) setState("failed");
    else answer(sent);
  };
  const selected = agents.find(({id}) => id === agentId);
  return (
    <>
      <h2>{t("Ask this question to your agent?")}</h2>
      <p>
        {t("The page wrote this question. The page gets the answer, and other people can read what the page stores.")}
      </p>
      <pre className="as-page-data__message" dir="auto" tabIndex={0}>{visibleText(text)}</pre>
      {schema === null ? null : (
        <details className="as-page-data__details">
          <summary>{t("The page requires a form for the answer")}</summary>
          <pre className="as-page-data__message" tabIndex={0}>{visibleText(schema)}</pre>
        </details>
      )}
      {agents.length === 0
        ? (
          <p role="status">
            {t("No agent of yours is connected. Open your agent, for example Claude Code or Codex, and write: “Read my Artifact Server inbox each minute, and answer the questions there.” Then select “Look again”.")}
          </p>
        )
        : <AgentField agentId={agentId} agents={agents} select={setAgentId} />}
      {selected?.isMailbox === true
        ? (
          <p>
            {t("This agent gets the question when it reads its inbox. If it does not do this itself, write to it: “Read my Artifact Server inbox.”")}
          </p>
        )
        : null}
      {state === "failed"
        ? <p role="alert">{t("The question was not sent. The agent can be disconnected. Try again.")}</p>
        : null}
      <div className="as-page-data__actions">
        {agents.length === 0 ? null : (
          <button
            className="as-button as-button--primary"
            disabled={agentId === "" || state === "busy"}
            onClick={() => void submit()}
            type="button"
          >
            {t("Send question")}
          </button>
        )}
        <button
          className={agents.length === 0 ? "as-button as-button--primary" : "as-button"}
          disabled={state === "busy"}
          onClick={() => void lookAgain()}
          type="button"
        >
          {t("Look again")}
        </button>
        <button
          className="as-button"
          onClick={() => answer({code: agents.length === 0 ? "unavailable" : "declined"})}
          type="button"
        >
          {t("Don’t send")}
        </button>
      </div>
    </>
  );
}
