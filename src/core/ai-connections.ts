import {replaceHiddenText} from "./hidden-text.js";

/** The part of the name of an app that the server keeps. */
const keptName = /^.{1,64}/u;

/** The most apps that the server keeps for one person. An app chooses its name. */
export const maximumConnectedApps = 20;

/** The commands of this product connect too, and they are not the AI of a person. */
const ownToolPrefix = "artifact-server-";

/**
 * The header with which the local bridge names the app that uses it. The bridge
 * has one connection to the server, and its own name says nothing about the app.
 */
export const bridgedAppHeader = "artifact-server-app";

/** Read the name that an app gives itself. Null for an empty name and for our own tools. */
export function readAppName(name: string): string | null {
  const plain = replaceHiddenText(name, () => "").replaceAll(/\s+/gu, " ").trim();
  if (plain.startsWith(ownToolPrefix)) return null;
  return keptName.exec(plain)?.[0] ?? null;
}

/** One AI app that used the MCP server for a person. */
export interface AiConnection {
  /** The name that the app gives itself, such as `claude-code`. */
  readonly app: string;
  readonly firstConnectedAt: string;
  /** Exact to five minutes, because the server does not write each request. */
  readonly lastConnectedAt: string;
}

/** Values used to record that an app reached the server. */
export interface RecordAiConnection {
  readonly app: string;
  readonly connectedAt: string;
  readonly maximumApps: number;
  readonly principalId: string;
}

/** Persistent capabilities required by the connections of AI apps. */
export interface AiConnectionRepository {
  /** The apps of these principals, with the last connection first. */
  listAiConnections(principalIds: readonly string[]): Promise<readonly AiConnection[]>;
  /** Add the app, or change its last connection. A new app over the limit changes nothing. */
  recordAiConnection(command: RecordAiConnection): Promise<void>;
}
