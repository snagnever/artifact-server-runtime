import type {ConfirmationAnswer} from "./confirmations.ts";

/** An agent that can receive a message now. */
export interface ReachableAgent {
  /** Tells apart two agents with the same name. */
  readonly detail: string;
  readonly id: string;
  /** True if the agent gets a message only when it reads its mailbox. */
  readonly isMailbox: boolean;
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

/** A question of a page that waits for the decision of the person. */
export interface ProposedAgentQuestion {
  /** The agents that work for the person. It can be empty. */
  readonly agents: readonly ReachableAgent[];
  /** Read the agents again. */
  readonly findAgents: () => Promise<readonly ReachableAgent[]>;
  /** The JSON Schema that the page requires for the answer. */
  readonly schema: string | null;
  /** Send the question. Null if the person can try again. */
  readonly send: (agentId: string) => Promise<ConfirmationAnswer | null>;
  readonly text: string;
}
