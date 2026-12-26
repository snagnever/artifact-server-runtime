/** An agent that can receive a message now. */
export interface ReachableAgent {
  /** Tells apart two agents with the same name. */
  readonly detail: string;
  readonly id: string;
  readonly name: string;
}

/** A text of a page that waits for the decision of the person. */
export interface ProposedAgentMessage {
  /** At least one agent. */
  readonly agents: readonly ReachableAgent[];
  /** Send the text to the agent. False if the agent did not get it. */
  readonly send: (agentId: string) => Promise<boolean>;
  readonly text: string;
}
