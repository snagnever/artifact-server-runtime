import type {Artifact, Principal} from "@/api/client";
import type {PlainMessage} from "@/language/language";

/**
 * The browser's copy of the server's ownership rules (decision 0035, in
 * `src/core/artifact-visibility.ts`). The server stays the authority; these
 * only decide which controls Review offers, so a control is never shown to
 * someone the server would refuse.
 */

/**
 * The account of an agent or a command that uses the local API token
 * (`src/local/create-local-application-layer.ts`), and its name in Review.
 */
export const localAgentId = "local-api-token";
export const localAgentName = "AI agent of this server" satisfies PlainMessage;

/** A person acting directly, not through a delegated API key. */
export function isDirectHuman(principal: Principal): boolean {
  return principal.kind === "human" && principal.authorizedByPrincipalId === null;
}

/** An administrator or an owner acting directly. */
export function isDirectAdministrator(principal: Principal): boolean {
  return isDirectHuman(principal)
    && (principal.membershipRole === "owner" || principal.membershipRole === "administrator");
}

/** Whether the server lets the principal create a project, and rename one that they enter. */
export function mayCreateProject(principal: Principal): boolean {
  return isDirectHuman(principal) || principal.capabilities.includes("project:manage");
}

/** Whether the server lets the principal change the Git history of each project. */
export function mayManageProjects(principal: Principal): boolean {
  return isDirectAdministrator(principal) || principal.capabilities.includes("project:manage");
}

/** A person, through any of their own credentials, who owns the artifact. */
export function ownsArtifact(
  principal: Principal,
  artifact: Pick<Artifact, "ownerPrincipalId">,
): boolean {
  return principal.kind === "human"
    && artifact.ownerPrincipalId !== null
    && artifact.ownerPrincipalId === principal.id;
}

/** Whether the server made the local agent the owner. That agent loses an artifact with "Only me". */
export function belongsToLocalAgent(artifact: Pick<Artifact, "ownerPrincipalId">): boolean {
  return artifact.ownerPrincipalId === localAgentId;
}

/**
 * Whether "Only me" is correct for the principal. The local agent works for the
 * administrator, who keeps the artifact when the agent loses it.
 */
export function restrictsToSelf(
  principal: Principal,
  artifact: Pick<Artifact, "ownerPrincipalId">,
): boolean {
  return ownsArtifact(principal, artifact)
    || (isDirectAdministrator(principal) && belongsToLocalAgent(artifact));
}

/** Whether the principal may move the artifact to or from restricted. */
export function mayChangeRestriction(
  principal: Principal,
  artifact: Pick<Artifact, "ownerPrincipalId">,
): boolean {
  return isDirectAdministrator(principal) || ownsArtifact(principal, artifact);
}
