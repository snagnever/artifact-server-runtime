import {
  memorySkillFiles,
  SkillsExtension,
  type SkillCatalog,
} from "@modelcontextprotocol/server/ext/skills";

import {artifactDesignFiles} from "./artifact-guide-content.js";

const skillName = "artifact-design";

const loadSkills = () => SkillsExtension.load(
  memorySkillFiles(Object.fromEntries(
    Object.entries(artifactDesignFiles).map(([path, text]) => [`${skillName}/${path}`, text]),
  )),
  // The files change only with the server, and each caller gets the same ones.
  {cacheHint: {cacheScope: "public", ttlMs: 3_600_000}, strict: true},
);

let loaded: SkillCatalog | undefined;

/**
 * The page guides as a skill over MCP (SEP-2640). `artifact_guide` returns the
 * same texts to a client without that extension.
 *
 * It keeps the catalog and not its promise: a Cloudflare Worker cannot safely
 * wait in one request for work that another request started.
 */
export async function pageGuideSkills(): Promise<SkillCatalog> {
  loaded ??= await loadSkills();
  return loaded;
}
