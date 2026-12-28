import {useId} from "react";

import {t} from "@/language/language";
import type {ReachableAgent} from "@/page-runtime/agent-message";

/** Select the only agent. With several agents, the person must select one. */
export function onlyAgent(agents: readonly ReachableAgent[]): string {
  return agents.length === 1 ? agents[0]?.id ?? "" : "";
}

/** The field for the agent that gets a text of a page. */
export function AgentField({agentId, agents, select}: {
  readonly agentId: string;
  readonly agents: readonly ReachableAgent[];
  readonly select: (agentId: string) => void;
}) {
  const selectId = useId();
  return (
    <div className="as-page-data__field">
      <label htmlFor={selectId}>{t("Agent")}</label>
      <select id={selectId} onChange={({target}) => select(target.value)} value={agentId}>
        {agentId === "" ? <option disabled value="">{t("Select an agent")}</option> : null}
        {agents.map(({detail, id, name}) => (
          <option key={id} value={id}>{`${name} · ${detail}`}</option>
        ))}
      </select>
    </div>
  );
}
