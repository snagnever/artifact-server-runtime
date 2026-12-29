/** The states of a workspace in the catalog of the workspace service. */
export const workspaceStatuses = {
  active: "active",
  removed: "removed",
} as const;

export type WorkspaceStatus =
  typeof workspaceStatuses[keyof typeof workspaceStatuses];

/** One customer of the workspace service. A workspace is one installation. */
export interface Workspace {
  readonly createdAt: string;
  readonly installationId: string;
  /** The first label of its host, such as `acme` in `acme.example.com`. */
  readonly name: string;
  /** The person with this address becomes the first owner at the first login. */
  readonly ownerEmail: string;
  readonly status: WorkspaceStatus;
}

/** Names that the service keeps for itself, also for a later version. */
const reservedWorkspaceNames: ReadonlySet<string> = new Set([
  "abuse",
  "account",
  "accounts",
  "admin",
  "api",
  "app",
  "assets",
  "auth",
  "billing",
  "blog",
  "cdn",
  "content",
  "docs",
  "email",
  "ftp",
  "help",
  "health",
  "login",
  "mail",
  "mcp",
  "news",
  "oauth",
  "pages",
  "postmaster",
  "root",
  "security",
  "signup",
  "smtp",
  "static",
  "status",
  "support",
  "webmaster",
  "workspace",
  "workspaces",
  "www",
]);

const workspaceNamePattern = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/u;

/** Why a name cannot be the address of a workspace. */
export type WorkspaceNameProblem = "invalid" | "reserved";

/** Check the form of a name. The catalog checks that nobody uses it. */
export function workspaceNameProblem(name: string): WorkspaceNameProblem | null {
  // A browser shows `xn--` names with other letters, which can imitate a name.
  if (!workspaceNamePattern.test(name) || name.startsWith("xn--")) return "invalid";
  return reservedWorkspaceNames.has(name) ? "reserved" : null;
}

/** What the host of a request names in the workspace service. */
export type WorkspaceHost =
  | {readonly kind: "content"; readonly token: string}
  | {readonly kind: "service"}
  | {readonly kind: "unknown"}
  | {readonly kind: "workspace"; readonly name: string};

/**
 * Read the host of a request. Only the host selects a workspace. A host below
 * one of the two domains is a workspace or a page, or it is unknown. Each other
 * host, such as the IP address that a health check uses, is the service itself.
 */
export function readWorkspaceHost(
  hostname: string,
  domains: {readonly content: string; readonly workspaces: string},
): WorkspaceHost {
  const host = hostname.toLowerCase();
  const token = labelBelow(host, domains.content);
  if (token !== null) {
    return token === "" ? {kind: "unknown"} : {kind: "content", token};
  }
  const name = labelBelow(host, domains.workspaces);
  if (name === null) return {kind: "service"};
  return workspaceNameProblem(name) === null
    ? {kind: "workspace", name}
    : {kind: "unknown"};
}

/** The part before a domain, or null when the host is not in this domain. */
function labelBelow(host: string, domain: string): string | null {
  const parent = domain.toLowerCase();
  if (host === parent) return "";
  return host.endsWith(`.${parent}`) ? host.slice(0, -parent.length - 1) : null;
}

/** Build the origin of one workspace from the origin of the service. */
export function workspaceOrigin(serviceOrigin: string, name: string): string {
  const url = new URL(serviceOrigin);
  url.hostname = `${name}.${url.hostname}`;
  return url.origin;
}
