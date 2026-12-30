import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {insertMemberSession, setMemberStatusInStorage} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  errorSchema,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const administratorsSchema = z.object({
  administrators: z.array(z.object({
    displayName: z.string(),
    email: z.string(),
    id: z.string(),
    role: z.enum(["administrator", "owner"]),
  }).strict()),
}).strict();
const accountSchema = z.object({
  membership: z.object({
    displayName: z.string(),
    email: z.string(),
    role: z.enum(["administrator", "member", "owner"]),
  }).strict(),
}).strict();
const memberEnvelopeSchema = z.object({member: z.object({id: z.string()}).loose()});
const memberListSchema = z.object({
  members: z.array(z.object({email: z.string(), signedIn: z.boolean()}).loose()),
});

describe("the account of a person and the people who manage the others", () => {
  let client: RestrictedAccessClient;
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const admit = async (displayName: string, role: string): Promise<string> => {
    const response = await client.api(client.administrator, "POST", "/api/v1/members", {
      displayName,
      email: `${displayName.toLowerCase()}@example.test`,
      role,
    });
    expect(response.status).toBe(201);
    return memberEnvelopeSchema.parse(await response.json()).member.id;
  };
  const signIn = (id: string): BrowserActor =>
    ({cookies: insertMemberSession(installation, id), id});
  const administrators = async (actor: Actor) => {
    const response = await client.api(actor, "GET", "/api/v1/administrators");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    return administratorsSchema.parse(await response.json()).administrators;
  };

  test("ADM-041-B: a member reads the active owners and then the admins, and each person reads their own account", async () => {
    await admit("Zoe", "administrator");
    await admit("Bea", "administrator");
    const left = await admit("Lea", "administrator");
    setMemberStatusInStorage(installation, left, "inactive");
    const member = signIn(await admit("Max", "member"));

    const listed = await administrators(member);
    expect(listed.map(({role}) => role)).toEqual(["owner", "administrator", "administrator"]);
    expect(listed.slice(1).map(({displayName, email}) => [displayName, email])).toEqual([
      ["Zoe", "zoe@example.test"],
      ["Bea", "bea@example.test"],
    ]);
    expect(await administrators(client.administrator)).toEqual(listed);

    const own = await client.api(member, "GET", "/api/v1/membership");
    expect(own.headers.get("cache-control")).toBe("private, no-store");
    expect(accountSchema.parse(await own.json()).membership)
      .toEqual({displayName: "Max", email: "max@example.test", role: "member"});
  });

  test("ADM-041-F: a visitor, a key, and a deactivated member read neither the list nor an account", async () => {
    const member = signIn(await admit("Max", "member"));
    const memberKey = await client.issueKey(member.id, "Key of Max");
    const serviceKey = await client.issueKey(null, "Service");
    const statuses = async (actor: Actor | null) => Promise.all(
      ["/api/v1/administrators", "/api/v1/membership"].map(async (route) => {
        const response = await client.api(actor, "GET", route);
        errorSchema.parse(await response.json());
        return response.status;
      }),
    );
    expect(await statuses(null)).toEqual([401, 401]);
    expect(await statuses(memberKey)).toEqual([403, 403]);
    expect(await statuses(serviceKey)).toEqual([403, 403]);
    expect((await client.api(
      client.administrator,
      "POST",
      `/api/v1/members/${member.id}/deactivate`,
    )).status).toBe(200);
    expect(await statuses(member)).toEqual([401, 401]);
    // The complete list of the people stays with the administrators.
    const other = signIn(await admit("Kim", "member"));
    expect((await client.api(other, "GET", "/api/v1/members")).status).toBe(403);
  });

  test("ADM-045-B: the list of people says who has signed in, also after the session ends", async () => {
    const waiting = await admit("Ada", "member");
    const signedIn = async () => {
      const response = await client.api(client.administrator, "GET", "/api/v1/members");
      return memberListSchema.parse(await response.json()).members
        .find(({email}) => email === "ada@example.test")?.signedIn;
    };
    expect(await signedIn()).toBe(false);
    // A key of the person is no sign-in of the person.
    await client.issueKey(waiting, "Key of Ada");
    expect(await signedIn()).toBe(false);

    const ada = signIn(waiting);
    expect(await signedIn()).toBe(true);
    expect((await client.api(ada, "POST", "/api/v1/session/logout")).ok).toBe(true);
    expect((await client.api(ada, "GET", "/api/v1/membership")).status).toBe(401);
    expect(await signedIn()).toBe(true);
  });
});
