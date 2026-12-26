import {readFile, writeFile} from "node:fs/promises";

const skillRoot = new URL("../skills/artifact-design/", import.meta.url);
const outputPath = new URL("../src/mcp/artifact-guide-content.ts", import.meta.url);

/** The files of the skill beside its guides. */
const skillFiles = ["SKILL.md", "NOTICE.md", "LICENSE.txt"];

/** A row of the guide table: `| [topic](references/topic.md) | when to read it |`. */
const guideRow = /^\| \[([a-z]+)\]\((references\/[a-z]+\.md)\) \| (.+) \|$/gmu;

const readSkillFile = (path: string) => readFile(new URL(path, skillRoot), "utf8");

/**
 * Write the artifact-design skill into a TypeScript module. The Cloudflare
 * Worker has no file system, so the server cannot read the skill.
 */
export async function artifactGuideModule(): Promise<string> {
  const guides = [...(await readSkillFile("SKILL.md")).matchAll(guideRow)]
    .map(([, topic = "", path = "", readWhen = ""]) => ({path, readWhen, topic}));
  const paths = [...skillFiles, ...guides.map(({path}) => path)];
  const files = Object.fromEntries(
    await Promise.all(paths.map(async (path) => [path, await readSkillFile(path)])),
  );
  return [
    "// Generated from skills/artifact-design by `pnpm build:guides`. Do not edit.",
    "",
    "/** Each file of the skill, by its path in the skill directory. */",
    `export const artifactDesignFiles = ${JSON.stringify(files, null, 2)} as const;`,
    "",
    "/** The guides of the skill, in the order of its table. */",
    `export const artifactGuides = ${JSON.stringify(guides, null, 2)} as const;`,
    "",
  ].join("\n");
}

if (import.meta.main) await writeFile(outputPath, await artifactGuideModule());
