import path from "node:path";
import {DatabaseSync} from "node:sqlite";

import {Redacted} from "effect";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  browserLoginKinds,
  privateTeamBrowserAccess,
} from "../../src/core/browser-access.js";
import {KeycloakDirectory, keycloakAdminBaseUrl} from
  "../../src/identity/keycloak-directory.js";
import type {OidcGroupRoles} from "../../src/identity/oidc-groups-claim.js";
import {createOidcIdentityProvider} from "../../src/identity/oidc-identity-provider.js";
import {createLocalRuntime} from "../../src/local/create-local-runtime.js";
import {SqliteIdentityRepository} from
  "../../src/storage/sqlite-identity-repository.js";
import {insertMemberSession, setMemberStatusInStorage} from "../support/member-session.js";
import {
  allCapabilities,
  type Actor,
  type BrowserActor,
  errorSchema,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  reserveLoopbackPort,
  startTestServer,
  type RunningTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";
import {keycloakUser, startStubKeycloak} from "../support/stub-keycloak-directory.js";
import {startStubOidcLogin, startStubOidcProvider} from
  "../support/stub-oidc-provider.js";

const memberSchema = z.object({
  email: z.string(),
  id: z.string(),
  role: z.string(),
  status: z.string(),
});
const memberEnvelopeSchema = z.object({member: memberSchema});
const memberListSchema = z.object({members: z.array(memberSchema)});
const projectSchema = z.object({
  creatorPrincipalId: z.string().nullable(),
  id: z.string(),
  name: z.string(),
});
const projectEnvelopeSchema = z.object({project: projectSchema});
const projectListSchema = z.object({projects: z.array(projectSchema)});
const sessionSchema = z.object({
  principal: z.object({id: z.string(), membershipRole: z.string()}),
});
const ownerOnly = "Only an owner can change the role or the access of an owner.";
const lastOwner = "The installation must retain one active owner.";
const roleGroups: OidcGroupRoles = {
  administratorGroups: ["artifact-admins"],
  claim: "groups",
  memberGroups: ["artifact-users"],
};
const groupAccess = privateTeamBrowserAccess(browserLoginKinds.oidc);

describe("roles of a workspace", () => {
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

  test("ROL-001-B: an owner names another owner, and an admin manages people who are not owners", async () => {
    const session = sessionSchema.parse(
      await (await client.api(client.administrator, "GET", "/api/v1/session")).json(),
    );
    expect(session.principal.membershipRole).toBe("owner");

    const second = await person("Second owner", "second-owner@example.test");
    const admin = await person("Admin", "admin@example.test", "administrator");
    expect(await roleAfter(client.administrator, second.id, "owner")).toBe("owner");
    // The new owner has the right at once: they name and remove a third owner.
    const third = await person("Third owner", "third-owner@example.test");
    expect(await roleAfter(second, third.id, "owner")).toBe("owner");
    expect(await roleAfter(second, third.id, "administrator")).toBe("administrator");

    const admitted = await client.api(admin, "POST", "/api/v1/members", {
      displayName: "New person",
      email: "new-person@example.test",
      role: "member",
    });
    expect(admitted.status).toBe(201);
    const newPerson = memberEnvelopeSchema.parse(await admitted.json()).member.id;
    expect(await roleAfter(admin, newPerson, "administrator")).toBe("administrator");
    expect(await roleAfter(admin, newPerson, "member")).toBe("member");
    expect((await setAccess(admin, newPerson, "deactivate")).status).toBe(200);
    expect((await setAccess(admin, newPerson, "activate")).status).toBe(200);
  });

  test("ROL-001-F: an admin cannot give or take the role owner or change the access of an owner", async () => {
    const owner = await person("Second owner", "second-owner@example.test");
    const admin = await person("Admin", "admin@example.test", "administrator");
    const member = await person("Member", "member@example.test");
    expect(await roleAfter(client.administrator, owner.id, "owner")).toBe("owner");

    await refused(changeRole(admin, member.id, "owner"), 403, ownerOnly);
    await refused(changeRole(admin, owner.id, "administrator"), 403, ownerOnly);
    await refused(changeRole(admin, owner.id, "member"), 403, ownerOnly);
    await refused(setAccess(admin, owner.id, "deactivate"), 403, ownerOnly);
    // Nobody changes their own role, so an admin cannot name themselves.
    expect((await changeRole(admin, admin.id, "owner")).status).toBe(409);
    expect((await changeRole(member, member.id, "owner")).status).toBe(403);
    // Admission gives Admin and Member only.
    expect((await client.api(client.administrator, "POST", "/api/v1/members", {
      displayName: "Owner at admission",
      email: "owner-at-admission@example.test",
      role: "owner",
    })).status).toBe(422);

    // An owner who left does not return through an admin.
    expect((await setAccess(client.administrator, owner.id, "deactivate")).status)
      .toBe(200);
    await refused(setAccess(admin, owner.id, "activate"), 403, ownerOnly);
    expect(await stored(owner.id)).toMatchObject({role: "owner", status: "inactive"});
    expect(await stored(member.id)).toMatchObject({role: "member"});
  });

  test("ROL-001: an owner that another replica demoted cannot use a cached session on an owner", async () => {
    const owner = await person("Second owner", "second-owner@example.test");
    const member = await person("Member", "member@example.test");
    expect(await roleAfter(client.administrator, owner.id, "owner")).toBe("owner");
    expect((await client.api(owner, "GET", "/api/v1/session")).status).toBe(200);
    write("UPDATE installation_members SET role = 'administrator' WHERE id = ?", owner.id);

    await refused(changeRole(owner, member.id, "owner"), 403, ownerOnly);
    expect(await stored(member.id)).toMatchObject({role: "member"});
  });

  test("ROL-001: an API key of an owner or a service cannot change a role", async () => {
    const owner = await person("Second owner", "second-owner@example.test");
    const member = await person("Member", "member@example.test");
    expect(await roleAfter(client.administrator, owner.id, "owner")).toBe("owner");
    const keys = await Promise.all([
      client.issueKey(owner.id, "Owner's key"),
      client.issueKey(null, "Service key", [...allCapabilities, "project:manage"]),
    ]);
    const answers = await Promise.all(keys.flatMap((key) => [
      changeRole(key, member.id, "administrator"),
      changeRole(key, member.id, "owner"),
      setAccess(key, owner.id, "deactivate"),
    ]));
    expect(answers.map(({status}) => status)).toEqual(answers.map(() => 403));
    expect(await stored(member.id)).toMatchObject({role: "member"});
    expect(await stored(owner.id)).toMatchObject({role: "owner", status: "active"});
  });

  test("ROL-001: the last active owner stays, also when two connections change two owners at the same time", async () => {
    const first = await person("First owner", "first-owner@example.test");
    const second = await person("Second owner", "second-owner@example.test");
    const file = path.join(installation.dataDirectory, "artifact-server.db");
    write("UPDATE installation_members SET role = 'administrator' WHERE id = ?", localOwnerId());
    write("UPDATE installation_members SET role = 'owner' WHERE id = ?", first.id);
    write("UPDATE installation_members SET role = 'owner' WHERE id = ?", second.id);
    const left = new SqliteIdentityRepository(file);
    const right = new SqliteIdentityRepository(file);
    const installationId = memberInstallation(first.id);
    const now = "2026-12-29T12:00:00.000Z";
    try {
      const results = await Promise.allSettled([
        left.updateMemberRole(installationId, first.id, "member", now, true),
        right.deactivateMember(installationId, second.id, now, true),
      ]);
      const rejected = results.find((result) => result.status === "rejected");
      expect(results.filter(({status}) => status === "fulfilled")).toHaveLength(1);
      expect(rejected?.reason).toMatchObject({_tag: "IdentityConflict", message: lastOwner});
      // The remaining admin does not replace an owner.
      const [remaining] = owners();
      expect(owners()).toHaveLength(1);
      if (remaining === undefined) throw new Error("No owner remains.");
      await expect(left.updateMemberRole(installationId, remaining, "administrator", now, true))
        .rejects.toMatchObject({_tag: "IdentityConflict", message: lastOwner});
      await expect(right.deactivateMember(installationId, remaining, now, true))
        .rejects.toMatchObject({_tag: "IdentityConflict", message: lastOwner});
      expect(owners()).toEqual([remaining]);
    } finally {
      left.close();
      right.close();
    }
  });

  test("ROL-001: an upgrade gives owner to the oldest active administrator, and each person keeps their access", async () => {
    const oldest = await person("Oldest admin", "oldest@example.test", "administrator");
    const newer = await person("Newer admin", "newer@example.test", "administrator");
    const left = await person("Admin who left", "left@example.test", "administrator");
    const member = await person("Member", "member@example.test");
    const before = await members();
    await server.stop();

    const database = new DatabaseSync(
      path.join(installation.dataDirectory, "artifact-server.db"),
    );
    try {
      // The table as it was before the role owner, with the local owner as an
      // administrator and one administrator who left before all others joined.
      database.exec(`
        PRAGMA foreign_keys = OFF;
        ALTER TABLE projects DROP COLUMN creator_principal_id;
        CREATE TABLE older_members (
          id TEXT PRIMARY KEY, installation_id TEXT NOT NULL, email TEXT NOT NULL,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('administrator', 'member')),
          status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          UNIQUE (installation_id, email)
        ) STRICT;
        INSERT INTO older_members SELECT id, installation_id, email, display_name,
          replace(role, 'owner', 'administrator'), status, created_at, updated_at
          FROM installation_members;
        DROP TABLE installation_members;
        ALTER TABLE older_members RENAME TO installation_members;
        PRAGMA user_version = 37;
      `);
      const age = database.prepare(
        "UPDATE installation_members SET created_at = ?, status = ? WHERE id = ?",
      );
      age.run("2026-01-01T00:00:00.000Z", "inactive", left.id);
      age.run("2026-01-02T00:00:00.000Z", "active", oldest.id);
      age.run("2026-01-03T00:00:00.000Z", "active", newer.id);
    } finally {
      database.close();
    }

    server = await startTestServer(installation);
    const upgraded = new DatabaseSync(
      path.join(installation.dataDirectory, "artifact-server.db"),
      {readOnly: true},
    );
    try {
      expect(upgraded.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(upgraded.prepare("PRAGMA integrity_check").all())
        .toEqual([{integrity_check: "ok"}]);
      expect(upgraded.prepare(
        "SELECT name FROM sqlite_schema WHERE name LIKE 'installation_members_%'",
      ).all()).toEqual([]);
    } finally {
      upgraded.close();
    }
    expect(owners()).toEqual([oldest.id]);
    // Each session from before the upgrade still works, with the same person.
    const people = [oldest, newer, member];
    const sessions = await Promise.all(people.map(async (actor) =>
      sessionSchema.parse(await (await api(actor, "/api/v1/session")).json()).principal.id));
    expect(sessions).toEqual(people.map(({id}) => id));
    const listed = await api(oldest, "/api/v1/members");
    const after = memberListSchema.parse(await listed.json()).members;
    expect(after.map(({email}) => email).toSorted())
      .toEqual(before.map(({email}) => email).toSorted());
    expect(Object.fromEntries(after.map(({email, role, status}) => [email, `${role} ${status}`])))
      .toMatchObject({
        "left@example.test": "administrator inactive",
        "member@example.test": "member active",
        "newer@example.test": "administrator active",
        "oldest@example.test": "owner active",
      });

    // A second start changes nothing: the owner is not named again.
    write("UPDATE installation_members SET role = 'administrator' WHERE id = ?", newer.id);
    await server.stop();
    server = await startTestServer(installation);
    expect(owners()).toEqual([oldest.id]);
  });

  test("ROL-002-B: a member creates a project in the browser, over HTTP, and through MCP, and it names them", async () => {
    const member = await person("Member", "member@example.test");
    // A key carries only the rights that it names, also the key of a member.
    const key = await client.issueKey(
      member.id,
      "Member's key",
      [...allCapabilities, "project:manage"],
    );

    const created = await client.api(member, "POST", "/api/v1/projects", {
      name: "Contract review",
    });
    expect(created.status).toBe(201);
    const project = projectEnvelopeSchema.parse(await created.json()).project;
    expect(project).toMatchObject({creatorPrincipalId: member.id, name: "Contract review"});

    const overMcp = await client.mcp(key, "project_create", {name: "Marketing"});
    expect(overMcp.isError).toBe(false);
    expect(projectEnvelopeSchema.parse(overMcp.structured).project)
      .toMatchObject({creatorPrincipalId: member.id, name: "Marketing"});

    const published = await client.mcp(key, "artifact_publish_text", {
      files: [{path: "index.html", text: "<!doctype html><title>Clauses</title>"}],
      idempotencyKey: crypto.randomUUID(),
      name: "Clauses",
      projectId: project.id,
    });
    expect(published.isError).toBe(false);

    const listed = await client.api(client.administrator, "GET", "/api/v1/projects");
    const creators = projectListSchema.parse(await listed.json()).projects
      .map(({creatorPrincipalId, name}) => [name, creatorPrincipalId]);
    expect(creators).toEqual([
      ["Default", null],
      ["Contract review", member.id],
      ["Marketing", member.id],
    ]);
  });

  test("ROL-002-F: a service key without project:manage and a deactivated member cannot create a project", async () => {
    const member = await person("Member", "member@example.test");
    const memberKey = await client.issueKey(member.id, "Member's key");
    const service = await client.issueKey(null, "Service key");
    const refusedService = await client.api(service, "POST", "/api/v1/projects", {
      name: "Service project",
    });
    expect(refusedService.status).toBe(403);
    expect((await client.mcp(service, "project_create", {name: "Service project"})).isError)
      .toBe(true);

    expect((await client.mcp(memberKey, "project_create", {name: "Key project"})).isError)
      .toBe(true);

    // A member creates a project, but does not manage the projects.
    const created = await client.api(member, "POST", "/api/v1/projects", {name: "Mine"});
    const {id} = projectEnvelopeSchema.parse(await created.json()).project;
    expect((await client.api(member, "PATCH", `/api/v1/projects/${id}`, {name: "Renamed"}))
      .status).toBe(403);
    expect((await client.api(member, "POST", `/api/v1/projects/${id}/archive`)).status)
      .toBe(403);

    // Another replica deactivates the member, and this process has no notice.
    setMemberStatusInStorage(installation, member.id, "inactive");
    expect((await setAccess(client.administrator, member.id, "deactivate")).status).toBe(200);
    expect((await client.api(member, "POST", "/api/v1/projects", {name: "Late"})).status)
      .toBe(401);
    expect((await client.api(memberKey, "POST", "/api/v1/projects", {name: "Late"})).status)
      .toBe(401);
    const names = projectListSchema.parse(
      await (await client.api(client.administrator, "GET", "/api/v1/projects")).json(),
    ).projects.map(({name}) => name);
    expect(names).toEqual(["Default", "Mine"]);
  });

  async function person(
    displayName: string,
    email: string,
    role = "member",
  ): Promise<BrowserActor> {
    const response = await client.api(client.administrator, "POST", "/api/v1/members", {
      displayName,
      email,
      role,
    });
    expect(response.status).toBe(201);
    const {id} = memberEnvelopeSchema.parse(await response.json()).member;
    return {cookies: insertMemberSession(installation, id), id};
  }

  /** A request to the server that runs now, which a restart replaces. */
  function api(actor: BrowserActor, route: string): Promise<Response> {
    return fetch(new URL(route, server.baseUrl), {
      headers: {Cookie: actor.cookies.header},
    });
  }

  function changeRole(actor: Actor, memberId: string, role: string): Promise<Response> {
    return client.api(actor, "POST", `/api/v1/members/${memberId}/role`, {role});
  }

  async function roleAfter(actor: Actor, memberId: string, role: string): Promise<string> {
    const response = await changeRole(actor, memberId, role);
    expect(response.status).toBe(200);
    return memberEnvelopeSchema.parse(await response.json()).member.role;
  }

  function setAccess(
    actor: Actor,
    memberId: string,
    change: "activate" | "deactivate",
  ): Promise<Response> {
    return client.api(actor, "POST", `/api/v1/members/${memberId}/${change}`);
  }

  async function members() {
    const response = await client.api(client.administrator, "GET", "/api/v1/members");
    return memberListSchema.parse(await response.json()).members;
  }

  async function stored(memberId: string) {
    return (await members()).find(({id}) => id === memberId);
  }

  function owners(): string[] {
    return activeOwners(installation);
  }

  function localOwnerId(): string {
    const [id] = activeOwners(installation);
    if (id === undefined) throw new Error("The installation has no owner.");
    return id;
  }

  function memberInstallation(memberId: string): string {
    return read(
      installation,
      "SELECT installation_id AS value FROM installation_members WHERE id = ?",
      memberId,
    )[0] ?? "";
  }

  function write(sql: string, memberId: string): void {
    const database = new DatabaseSync(
      path.join(installation.dataDirectory, "artifact-server.db"),
    );
    try {
      database.prepare(sql).run(memberId);
    } finally {
      database.close();
    }
  }
});

describe("roles of a workspace that follows the groups of an identity provider", () => {
  let installation: TestInstallation;

  beforeEach(async () => {
    installation = await createTestInstallation();
  });

  afterEach(async () => {
    await removeTestInstallation(installation);
  });

  test("ROL-001: the configuration names the first owner, and no group gives or takes the role", async () => {
    const provider = await startStubOidcProvider({clientId: "artifact-server"});
    provider.claims.emailVerified = true;
    const port = await reserveLoopbackPort();
    const applicationOrigin = `http://127.0.0.1:${port}`;
    const server = await startTestServer(installation, {
      applicationOrigin,
      bootstrapAdministratorEmail: "ada@example.test",
      browserAccess: groupAccess,
      groupRolePolicy: roleGroups,
      interactiveIdentityProvider: createOidcIdentityProvider({
        applicationOrigin,
        clientId: provider.clientId,
        clientSecret: null,
        groupRoles: roleGroups,
        issuer: provider.issuer,
        scopes: "openid email profile",
      }),
      port,
    });
    const signIn = async (name: string, groups: readonly string[]): Promise<number> => {
      provider.claims.email = `${name}@example.test`;
      provider.claims.subject = `subject-${name}`;
      provider.claims.groups = groups;
      const authorization = await startStubOidcLogin(server.baseUrl);
      return (await fetch(authorization.callbackUrl, {
        headers: {Cookie: authorization.handshakeCookie},
        redirect: "manual",
      })).status;
    };
    try {
      // An admin group gives Admin, never Owner, also to the first person.
      expect(await signIn("grace", ["artifact-admins"])).toBe(303);
      expect(roles(installation)).toEqual({"grace@example.test": "administrator active"});
      // The initial administrator of the configuration becomes the first owner.
      expect(await signIn("ada", ["artifact-admins"])).toBe(303);
      expect(roles(installation)).toMatchObject({"ada@example.test": "owner active"});
      // A member group does not take the role, and no group does not remove
      // the last owner.
      expect(await signIn("ada", ["artifact-users"])).toBe(303);
      expect(await signIn("ada", ["sales"])).toBe(303);
      expect(roles(installation)).toEqual({
        "ada@example.test": "owner active",
        "grace@example.test": "administrator active",
      });
    } finally {
      await server.stop();
      await provider.stop();
    }
  });

  test("ROL-001: a directory sync never gives owner, keeps the last one, and does not give the role back", async () => {
    const keycloak = await startStubKeycloak();
    const sync = async () => {
      const runtime = await createLocalRuntime({
        apiToken: installation.apiToken,
        browserAccess: groupAccess,
        contentDomain: "localhost",
        dataDirectory: installation.dataDirectory,
        groupRolePolicy: roleGroups,
      });
      try {
        const adminBaseUrl = keycloakAdminBaseUrl(keycloak.issuer);
        if (adminBaseUrl === null) throw new Error("The stub issuer is not a realm.");
        return await runtime.syncDirectory(new KeycloakDirectory({
          adminBaseUrl,
          clientId: keycloak.clientId,
          clientSecret: Redacted.make(keycloak.clientSecret),
          issuer: keycloak.issuer,
        }), roleGroups);
      } finally {
        await runtime.close();
      }
    };
    const setRole = (name: string, role: string) => {
      const database = new DatabaseSync(
        path.join(installation.dataDirectory, "artifact-server.db"),
      );
      try {
        database.prepare("UPDATE installation_members SET role = ? WHERE email = ?")
          .run(role, `${name}@example.test`);
      } finally {
        database.close();
      }
    };
    try {
      keycloak.groups.set("artifact-admins", [keycloakUser("ada"), keycloakUser("bob")]);
      keycloak.groups.set("artifact-users", [keycloakUser("carol")]);
      await sync();
      expect(activeOwners(installation)).toEqual([]);

      setRole("ada", "owner");
      setRole("carol", "owner");
      // Carol is in the member group and stays an owner; Ada left every group.
      keycloak.groups.set("artifact-admins", [keycloakUser("bob")]);
      expect(await sync()).toMatchObject({deactivated: 1, retained: 0});
      expect(roles(installation)).toEqual({
        "ada@example.test": "owner inactive",
        "bob@example.test": "administrator active",
        "carol@example.test": "owner active",
      });
      // Now Carol is the last owner, so she stays without a group. Ada returns
      // with the role of her group.
      keycloak.groups.set("artifact-users", [keycloakUser("ada")]);
      expect(await sync()).toMatchObject({deactivated: 0, retained: 1});
      expect(roles(installation)).toEqual({
        "ada@example.test": "member active",
        "bob@example.test": "administrator active",
        "carol@example.test": "owner active",
      });
    } finally {
      await keycloak.stop();
    }
  });
});

async function refused(
  answer: Promise<Response>,
  status: number,
  message: string,
): Promise<void> {
  const response = await answer;
  expect(response.status).toBe(status);
  expect(errorSchema.parse(await response.json()).error.message).toBe(message);
}

function read(
  installation: TestInstallation,
  sql: string,
  ...parameters: readonly string[]
): string[] {
  const database = new DatabaseSync(
    path.join(installation.dataDirectory, "artifact-server.db"),
    {readOnly: true},
  );
  try {
    return z.array(z.object({value: z.string()}))
      .parse(database.prepare(sql).all(...parameters))
      .map(({value}) => value);
  } finally {
    database.close();
  }
}

function activeOwners(installation: TestInstallation): string[] {
  return read(installation, `SELECT id AS value FROM installation_members
    WHERE role = 'owner' AND status = 'active' ORDER BY id`);
}

/** Each email address with its role and status. */
function roles(installation: TestInstallation): Record<string, string> {
  return Object.fromEntries(read(installation, `
    SELECT email || '|' || role || ' ' || status AS value
    FROM installation_members ORDER BY email`)
    .map((row) => [row.slice(0, row.indexOf("|")), row.slice(row.indexOf("|") + 1)]));
}
