import {readFile, writeFile} from "node:fs/promises";

const skillRoot = new URL("../skills/artifact-design/", import.meta.url);
const outputPath = new URL("../src/mcp/artifact-guide-content.ts", import.meta.url);

/** A row of the guide table: `| [topic](references/topic.md) | when to read it |`. */
const guideRow = /^\| \[([a-z]+)\]\((references\/[a-z]+\.md)\) \| (.+) \|$/gmu;

/**
 * Write the guides of the artifact-design skill into a TypeScript module. The
 * Cloudflare Worker has no file system, so the server cannot read the skill.
 */
export async function artifactGuideModule(): Promise<string> {
  const skill = await readFile(new URL("SKILL.md", skillRoot), "utf8");
  const guides = await Promise.all(
    [...skill.matchAll(guideRow)].map(async ([, topic = "", path = "", readWhen = ""]) => ({
      readWhen,
      text: await readFile(new URL(path, skillRoot), "utf8"),
      topic,
    })),
  );
  return [
    "// Generated from skills/artifact-design by `pnpm build:guides`. Do not edit.",
    "",
    "/** The guides that `artifact_guide` returns, in the order of the skill. */",
    `export const artifactGuides = ${JSON.stringify(guides, null, 2)} as const;`,
    "",
  ].join("\n");
}

if (import.meta.main) await writeFile(outputPath, await artifactGuideModule());
