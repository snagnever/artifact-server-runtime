import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";

import {
  parseCloudDeploymentOutput,
} from "../../../src/deployment/index.js";
import {
  CLOUDFLARE_COMPATIBILITY_DATE,
  parseCloudflareDeploymentInput,
  workspaceServiceRefusal,
} from "../src/deployment-input.js";
import {
  validDeploymentInput,
  validDeploymentOutput,
} from "./fixtures.js";

describe("Cloudflare deployment boundary", () => {
  it("uses the shared input and output contract", async () => {
    const input = await Effect.runPromise(
      parseCloudflareDeploymentInput(validDeploymentInput),
    );
    const output = await Effect.runPromise(
      parseCloudDeploymentOutput(input, validDeploymentOutput),
    );

    expect(input).toEqual(validDeploymentInput);
    expect(output).toEqual(validDeploymentOutput);
  });

  it("rejects a compatibility date that differs from the package pin", async () => {
    const result = await Effect.runPromiseExit(
      parseCloudflareDeploymentInput({
        ...validDeploymentInput,
        compatibilityDate: "2026-08-14",
      }),
    );

    expect(CLOUDFLARE_COMPATIBILITY_DATE).toBe("2026-08-15");
    expect(result._tag).toBe("Failure");
  });

  it("refuses the setting of the workspace service with its reason", async () => {
    await expect(Effect.runPromise(
      parseCloudflareDeploymentInput({
        ...validDeploymentInput,
        workspacesOrigin: "https://artifacts.example.com",
      }),
    )).rejects.toThrow(workspaceServiceRefusal);
  });

  it("rejects local state for the shared entrypoint", async () => {
    const result = await Effect.runPromiseExit(
      parseCloudflareDeploymentInput({
        ...validDeploymentInput,
        stateStore: "local",
      }),
    );

    expect(result._tag).toBe("Failure");
  });
});
