import {Effect} from "effect";
import {describe, expect, test, vi} from "vitest";

import {parseCompactRuntimeConfiguration} from
  "../../src/lifecycle/runtime-configuration.js";
import {publishNew} from "../support/publishing.js";
import {
  apiHeaders,
  createTestInstallation,
  removeTestInstallation,
  startTestServer,
} from "../support/runtime-harness.js";
import {runSourceCli} from "../support/source-cli.js";

const setting = {ARTIFACT_SERVER_WORKSPACES_ORIGIN: "https://example.com"};

describe("WSP-008 standalone installation", () => {
  test("WSP-008-F: a standalone server on SQLite has no route of the workspace service and refuses its setting", async () => {
    const installation = await createTestInstallation();
    const server = await startTestServer(installation);
    try {
      const {body: published} = await publishNew(server, installation, {
        accessSetting: "public_link",
        content: "<title>Kept</title>",
        idempotencyKey: "standalone-kept-page",
      });
      const answers = await Promise.all([
        "account",
        "accounts",
        "invitations",
        "sign-up",
        "signup",
        "workspaces",
      ].flatMap((name) => ["GET", "POST"].map((method) =>
        fetch(`${server.baseUrl}/api/v1/${name}`, {
          headers: apiHeaders(installation, `standalone-route-${method}-${name}`),
          method,
        }))));
      expect(answers.map(({status}) => status)).toEqual(answers.map(() => 404));
      // The host selects nothing here: each host reaches the same installation.
      const page = await fetch(
        `${server.baseUrl}/api/v1/artifacts/${published.artifact.id}`,
        {headers: {
          ...Object.fromEntries(apiHeaders(installation, "standalone-read-page")),
          "X-Forwarded-Host": "acme.example.com",
        }},
      );
      expect(page.status).toBe(200);
      await expect(Effect.runPromise(parseCompactRuntimeConfiguration({
        dataDirectory: installation.dataDirectory,
        environment: setting,
        hostname: "127.0.0.1",
        port: "8787",
      }))).rejects.toMatchObject({
        field: "ARTIFACT_SERVER_WORKSPACES_ORIGIN",
        message: expect.stringContaining("needs the command start-workspaces"),
      });
      vi.stubEnv("ARTIFACT_SERVER_WORKSPACES_ORIGIN", "https://example.com");
      const command = await runSourceCli(
        ["start", "--data", installation.dataDirectory],
        installation.apiToken,
      );
      expect(command.exitCode).not.toBe(0);
      expect(command.stderr).toContain("needs the command start-workspaces");
    } finally {
      vi.unstubAllEnvs();
      await server.stop();
      await removeTestInstallation(installation);
    }
  });
});
