import {t} from "@/language/language";
import {personName} from "@/language/server-text";
import {localAgentId, localAgentName} from "@/review/artifact-ownership";

/**
 * The name of the author of a comment. The server calls the agent on its own
 * computer "Local", and each screen has one name for that agent.
 */
export function authorName(principalId: string, name: string): string {
  return principalId === localAgentId ? t(localAgentName) : personName(name);
}
