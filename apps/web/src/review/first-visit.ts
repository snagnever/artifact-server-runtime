import {api, type Principal, type Project} from "@/api/client";

import {isDirectHuman} from "./artifact-ownership.ts";

const startKey = "artifact-start-seen";
const callKey = "artifact-connect-call";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The choice applies until the reload if the browser blocks the storage.
  }
}

/** The project that a person sees first. */
export function firstProject(projects: readonly Project[]): Project | undefined {
  return projects.find(({archivedAt}) => archivedAt === null);
}

/** The person chose the library, so it opens first from now on. */
export function rememberStart({id}: Principal): void {
  keep(startKey, id);
}

/** Whether the person closed the call to connect an AI in the library. */
export function closedConnectCall({id}: Principal): boolean {
  return read(callKey) === id;
}

/** Keep the call to connect an AI closed. */
export function closeConnectCall({id}: Principal): void {
  keep(callKey, id);
}

/** Whether the person has no artifact and no connected AI, and did not see the first steps. */
export async function isFirstVisit(
  principal: Principal,
  projects: readonly Project[],
): Promise<boolean> {
  const project = firstProject(projects);
  if (project === undefined || !isDirectHuman(principal) || read(startKey) === principal.id) return false;
  try {
    const [{connections}, {artifacts}] = await Promise.all([
      api.aiConnections(),
      api.artifacts(project.id, null, []),
    ]);
    if (connections.length === 0 && artifacts.length === 0) return true;
    rememberStart(principal);
    return false;
  } catch {
    // The library works without this answer.
    return false;
  }
}
