import {readdir, readFile} from "node:fs/promises";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {artifactGuideModule} from "../../scripts/build-artifact-guides.js";
import {artifactGuides} from "../../src/mcp/artifact-guide-content.js";
import {guideText, maximumGuideBytes} from "../../src/mcp/artifact-guide-tool.js";
import {type KeyActor, RestrictedAccessClient} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const skillRoot = new URL("../../skills/artifact-design/", import.meta.url);
const generatedPath = new URL("../../src/mcp/artifact-guide-content.ts", import.meta.url);
const textAnswer = z.tuple([z.object({text: z.string(), type: z.literal("text")}).strict()]);
const fencedExample = /```[a-z]+\n([\s\S]+?)```/gu;

describe("page guides", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let agent: KeyActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    agent = await client.member("Ana", "ana@example.com");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const read = async (input: {readonly topic?: string}): Promise<string> => {
    const answer = await client.mcp(agent, "artifact_guide", input);
    expect(answer.isError).toBe(false);
    return textAnswer.parse(answer.structured)[0].text;
  };

  test("AGT-010-B: an agent lists the guides and reads the exact text of each one", async () => {
    const files = (await readdir(new URL("references/", skillRoot))).toSorted();
    expect(artifactGuides.map(({topic}) => `${topic}.md`).toSorted()).toEqual(files);
    const list = await read({});
    await Promise.all(artifactGuides.map(async ({readWhen, topic}) => {
      expect(list).toContain(`- ${topic}: ${readWhen}`);
      const source = await readFile(new URL(`references/${topic}.md`, skillRoot), "utf8");
      expect(await read({topic})).toBe(source);
      expect(Buffer.byteLength(source)).toBeLessThanOrEqual(maximumGuideBytes);
    }));
    // After a change of a guide, `pnpm build:guides` writes the module again.
    expect(await readFile(generatedPath, "utf8")).toBe(await artifactGuideModule());
  });

  test("AGT-010-F: an unknown topic is refused, and no example uses what Review blocks", async () => {
    const answer = await client.mcp(agent, "artifact_guide", {topic: "unknown"});
    expect(answer.isError).toBe(true);
    for (const {topic} of artifactGuides) {
      for (const [, example] of (guideText(topic) ?? "").matchAll(fencedExample)) {
        expect(`${topic}: ${example}`).not.toMatch(/https?:|localStorage|<form|alert\(|window\.claude|data-theme/u);
      }
    }
  });
});
