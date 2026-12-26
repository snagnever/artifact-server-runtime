import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {drawnApplicationIcon, pngIconSide} from "../../src/core/application-icon.js";
import {insertMemberSession} from "../support/member-session.js";
import {type BrowserActor, RestrictedAccessClient, type TestArtifact} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

/** The first bytes of a PNG image of one size. */
function pngStart(width: number, height: number): Uint8Array {
  const bytes = Buffer.alloc(33);
  bytes.set(Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

const icon = (name: string) => drawnApplicationIcon({id: "art_1", name});

describe("the icon of an installed artifact", () => {
  test("RTM-025: only a square PNG image of 192 to 1,024 pixels is an icon", () => {
    expect(pngIconSide(pngStart(192, 192))).toBe(192);
    expect(pngIconSide(pngStart(1_024, 1_024))).toBe(1_024);
    expect(pngIconSide(pngStart(191, 191))).toBeNull();
    expect(pngIconSide(pngStart(1_025, 1_025))).toBeNull();
    expect(pngIconSide(pngStart(512, 256))).toBeNull();
    expect(pngIconSide(pngStart(512, 512).subarray(0, 23))).toBeNull();
    expect(pngIconSide(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
  });

  test("RTM-025: the drawn icon has the first letter or digit of the name, and no markup of it", () => {
    expect(icon("« état »")).toContain(">É</text>");
    expect(icon("<script>alert(1)</script>")).toContain(">S</text>");
    expect(icon("<script>alert(1)</script>")).not.toContain("script");
    expect(icon("🎉 2026")).toContain(">2</text>");
    expect(icon("&<>")).toContain(">•</text>");
    expect(icon("Poll")).toBe(icon("Plan"));
    expect(drawnApplicationIcon({id: "art_2", name: "Poll"})).not.toBe(icon("Poll"));
  });
});

describe("the manifest of an artifact over HTTP", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let artifact: TestArtifact;
  let ben: BrowserActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    const ada = await client.member("Ada", "ada@example.test");
    const {memberId} = await client.member("Ben", "ben@example.test");
    if (memberId === null) throw new Error("The member has no ID.");
    ben = {cookies: insertMemberSession(installation, memberId), id: memberId};
    ({artifact} = await client.publish(ada, installation, "Team poll", "account_required"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const read = (file: string) =>
    client.api(ben, "GET", `/api/v1/artifacts/${artifact.id}/application/${file}`);

  test("RTM-025: the manifest names one artifact, and no cache or script can use its icon", async () => {
    const manifest = await read("manifest");
    expect(manifest.headers.get("content-type")).toBe("application/manifest+json");
    expect(manifest.headers.get("cache-control")).toBe("private, no-store");
    const address = `/app/${artifact.id}`;
    expect(z.record(z.string(), z.unknown()).parse(await manifest.json())).toEqual({
      background_color: "#ffffff",
      display: "standalone",
      icons: [{
        sizes: "any",
        src: `/api/v1/artifacts/${artifact.id}/application/icon.svg?projectId=prj_default`,
        type: "image/svg+xml",
      }],
      id: address,
      name: "Team poll",
      scope: address,
      start_url: `${address}?project=prj_default`,
    });

    const drawn = await read("icon.svg");
    expect(drawn.headers.get("content-type")).toBe("image/svg+xml");
    expect(drawn.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(drawn.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await drawn.text()).toContain(">T</text>");
    expect((await read("icon.png")).status).toBe(404);
  });
});
