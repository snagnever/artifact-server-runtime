import type {
  RegisteredTool,
  StandardSchemaWithJSON,
  ToolAnnotations,
  ToolCallback,
} from "@modelcontextprotocol/server";
import type {Effect} from "effect";

import type {ApplicationServices} from "../application/application-runtime.js";
import type {Principal} from "../core/identity.js";

/** What a group of tools needs from the MCP server that registers it. */
export interface ToolGroupContext {
  readonly applicationUrl: URL;
  readonly contentDomain: string;
  readonly principal: Principal;
  readonly register: <
    InputArgs extends StandardSchemaWithJSON | undefined = undefined,
  >(
    name: string,
    config: {
      title?: string;
      description?: string;
      inputSchema?: InputArgs;
      outputSchema?: StandardSchemaWithJSON;
      annotations?: ToolAnnotations;
    },
    callback: ToolCallback<InputArgs>,
  ) => RegisteredTool;
  readonly run: <Value, Failure>(
    effect: Effect.Effect<Value, Failure, ApplicationServices>,
  ) => Promise<Value>;
}
