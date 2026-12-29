import {createHash} from "node:crypto";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";

import {z} from "zod";

import {boardDocument, type ProjectTarget} from "./closed-project-routes.js";
import {insertMemberSession} from "./member-session.js";
import {
  type Actor,
  allCapabilities,
  type BrowserActor,
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
} from "./restricted-access.js";
import {fetchVersion, type RunningTestServer, type TestInstallation} from "./runtime-harness.js";

const memberEnvelopeSchema = z.object({member: z.object({id: z.string()}).loose()});
const projectEnvelopeSchema = z.object({project: z.object({id: z.string()}).loose()});
const projectListSchema = z.object({projects: z.array(z.object({name: z.string()}).loose())});
const peopleSchema = z.object({
  people: z.array(z.object({memberId: z.string(), name: z.string()}).loose()),
});
const summarySchema = z.object({
  access: z.enum(["closed", "open"]),
  manages: z.boolean(),
  mayClose: z.boolean(),
  publicLinks: z.number(),
}).strict();
const candidatesSchema = z.object({
  members: z.array(z.object({email: z.string(), memberId: z.string(), name: z.string()}).strict()),
});
const publishedSchema = z.object({
  artifact: z.object({id: z.string()}).loose(),
  links: z.object({version: z.string()}).loose(),
  version: z.object({id: z.string()}).loose(),
}).loose();
const threadSchema = z.object({thread: z.object({id: z.string()}).loose()}).loose();
const folderSchema = z.object({folder: z.object({id: z.string()}).loose()}).loose();
const agentSchema = z.object({agent: z.object({id: z.string()}).loose()}).loose();
const dispatchSchema = z.object({dispatch: z.object({id: z.string()}).loose()}).loose();
const uploadSchema = z.object({uploadId: z.string()}).loose();
const fileSchema = z.object({id: z.string()}).loose();
const bootstrapSchema = z.object({bootstrapUrl: z.string()}).loose();
const runtimeSchema = z.object({declarationHash: z.string()}).loose();
const leaseSchema = z.object({baseUrl: z.string()}).loose();

const actionSchema = z.array(z.object({
  action: z.string(),
  person_id: z.string().nullable(),
  principal_id: z.string(),
}));

/** One content_sessions row, kept to put back after the server deletes it. */
type StoredSessionRow = Readonly<Record<string, string>>;

/** One person, with a browser session and a key that has each capability. */
export interface Person extends BrowserActor {
  readonly key: KeyActor;
}

/** One published page and the address of its version. */
export interface PublishedPage {
  readonly artifactId: string;
  readonly versionId: string;
  readonly versionUrl: string;
}

/** Each capability of a key, with the management of projects. */
export const everyCapability = [...allCapabilities, "project:manage"];

/** People, projects, and pages for the tests of closed projects. */
export class ClosedProjectClient {
  readonly client: RestrictedAccessClient;
  readonly #installation: TestInstallation;
  readonly #server: RunningTestServer;

  private constructor(
    client: RestrictedAccessClient,
    server: RunningTestServer,
    installation: TestInstallation,
  ) {
    this.client = client;
    this.#installation = installation;
    this.#server = server;
  }

  static async start(
    server: RunningTestServer,
    installation: TestInstallation,
  ): Promise<ClosedProjectClient> {
    const client = await RestrictedAccessClient.start(server, installation);
    return new ClosedProjectClient(client, server, installation);
  }

  /** Send one request and read its body, or stop the test with the answer. */
  async #sent<Output>(
    schema: z.ZodType<Output>,
    actor: Actor,
    method: string,
    route: string,
    body?: RequestBody,
  ): Promise<Output> {
    const response = await this.client.api(actor, method, route, body);
    if (!response.ok) {
      throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`);
    }
    return schema.parse(await response.json());
  }

  /** Admit a person with a browser session and a key. */
  async person(name: string, role = "member"): Promise<Person> {
    const {member: {id}} = await this.#sent(
      memberEnvelopeSchema,
      this.client.administrator,
      "POST",
      "/api/v1/members",
      {displayName: name, email: `${name.toLowerCase()}@example.test`, role},
    );
    return {
      cookies: insertMemberSession(this.#installation, id),
      id,
      key: await this.client.issueKey(id, `${name}'s key`, everyCapability),
    };
  }

  async createProject(actor: Actor, name: string, access = "closed"): Promise<string> {
    const {project} = await this.#sent(
      projectEnvelopeSchema,
      actor,
      "POST",
      "/api/v1/projects",
      {access, name},
    );
    return project.id;
  }

  setAccess(actor: Actor, projectId: string, access: "closed" | "open"): Promise<Response> {
    return this.client.api(actor, "PUT", `/api/v1/projects/${projectId}/access`, {access});
  }

  add(actor: Actor, projectId: string, memberId: string): Promise<Response> {
    return this.client.api(actor, "PUT", `/api/v1/projects/${projectId}/people/${memberId}`);
  }

  remove(actor: Actor, projectId: string, memberId: string): Promise<Response> {
    return this.client.api(actor, "DELETE", `/api/v1/projects/${projectId}/people/${memberId}`);
  }

  /** The access of a project, and what the person can do with it. */
  describe(actor: Actor, projectId: string) {
    return this.#sent(summarySchema, actor, "GET", `/api/v1/projects/${projectId}/access`);
  }

  rename(actor: Actor, projectId: string, name: string): Promise<Response> {
    return this.client.api(actor, "PATCH", `/api/v1/projects/${projectId}`, {name});
  }

  archive(actor: Actor, projectId: string): Promise<Response> {
    return this.client.api(actor, "POST", `/api/v1/projects/${projectId}/archive`);
  }

  unarchive(actor: Actor, projectId: string): Promise<Response> {
    return this.client.api(actor, "POST", `/api/v1/projects/${projectId}/unarchive`);
  }

  /** The names of the members that a person can add to a project. */
  async candidates(actor: Actor, projectId: string, text: string): Promise<readonly string[]> {
    const {members} = await this.#sent(
      candidatesSchema,
      actor,
      "POST",
      `/api/v1/projects/${projectId}/people/find`,
      {text},
    );
    return members.map(({name}) => name);
  }

  /** The names in the list of a project. */
  async people(actor: Actor, projectId: string): Promise<readonly string[]> {
    const {people} = await this.#sent(
      peopleSchema,
      actor,
      "GET",
      `/api/v1/projects/${projectId}/people`,
    );
    return people.map(({name}) => name);
  }

  async projectNames(actor: Actor): Promise<readonly string[]> {
    const {projects} = await this.#sent(projectListSchema, actor, "GET", "/api/v1/projects");
    return projects.map(({name}) => name);
  }

  /** Publish one page with a key. */
  async publish(
    actor: KeyActor,
    projectId: string,
    name: string,
    previous?: PublishedPage,
  ): Promise<PublishedPage> {
    const {isError, structured} = await this.client.mcp(actor, "artifact_publish_text", {
      files: [{path: "index.html", text: `<!doctype html><title>${name}</title><p>${name}</p>`}],
      idempotencyKey: crypto.randomUUID(),
      projectId,
      ...(previous === undefined ? {name} : {
        artifactId: previous.artifactId,
        expectedCurrentVersionId: previous.versionId,
      }),
    });
    if (isError) throw new Error(JSON.stringify(structured));
    const {artifact, links, version} = publishedSchema.parse(structured);
    return {artifactId: artifact.id, versionId: version.id, versionUrl: links.version};
  }

  /** Let the page use shared documents and uploaded files. */
  async declare(actor: Actor, projectId: string, page: PublishedPage): Promise<void> {
    await this.#sent(
      z.unknown(),
      actor,
      "PUT",
      `/api/v1/artifacts/${page.artifactId}/runtime?projectId=${projectId}`,
      {
        declaration: {
          capabilities: {files: {read: "member", write: "member"}},
          data: {collections: {board: {read: "member", write: "member"}}, personal: true},
          version: 2,
        },
        expectedCurrentVersionId: page.versionId,
      },
    );
  }

  /** Accept the declaration of a page, as a person does before the page uses data. */
  async accept(actor: BrowserActor, projectId: string, artifactId: string): Promise<void> {
    const route = `/api/v1/artifacts/${artifactId}/runtime`;
    const {declarationHash} = await this.#sent(
      runtimeSchema,
      actor,
      "GET",
      `${route}?projectId=${projectId}`,
    );
    await this.#sent(z.unknown(), actor, "PUT", `${route}/consent?projectId=${projectId}`, {
      declarationHash,
      granted: true,
    });
  }

  /** Put a page with data, a file, a comment, a folder, a dispatch, and an upload in a project. */
  async fill(actor: KeyActor, projectId: string): Promise<ProjectTarget> {
    const page = await this.publish(actor, projectId, "Terms");
    const {artifactId, versionId} = page;
    const inProject = `projectId=${projectId}`;
    const artifact = `/api/v1/artifacts/${artifactId}`;
    await this.declare(actor, projectId, page);
    const written = await this.client.mcp(actor, "data_write", {
      ...boardDocument,
      artifactId,
      expectedRevision: 0,
      idempotencyKey: crypto.randomUUID(),
      projectId,
      value: {title: "Old"},
    });
    if (written.isError) throw new Error(JSON.stringify(written.structured));
    const {thread} = await this.#sent(
      threadSchema,
      actor,
      "POST",
      `${artifact}/versions/${versionId}/comments?${inProject}`,
      {body: "Is this final?"},
    );
    const {folder} = await this.#sent(
      folderSchema,
      actor,
      "POST",
      `/api/v1/projects/${projectId}/folders`,
      {name: "Drafts"},
    );
    const {dispatch} = await this.#sent(
      dispatchSchema,
      actor,
      "POST",
      `/api/v1/agent-dispatches?${inProject}`,
      {agentId: await this.registerAgent(actor), threadIds: [thread.id]},
    );
    const {uploadId} = await this.#sent(uploadSchema, actor, "POST", "/api/v1/uploads", {
      entryPath: "index.html",
      files: [{
        mediaType: "text/html",
        path: "index.html",
        sha256: createHash("sha256").update("page").digest("hex"),
        size: 4,
      }],
      projectId,
    });
    const headers = this.client.headersFor(actor, {idempotencyKey: crypto.randomUUID()});
    headers.set("Content-Type", "text/plain");
    headers.set("X-File-Name", "notes.txt");
    const file = await fetch(new URL(`${artifact}/files?${inProject}`, this.#server.baseUrl), {
      body: "Notes",
      headers,
      method: "POST",
    });
    return {
      artifactId,
      dispatchId: dispatch.id,
      fileId: fileSchema.parse(await file.json()).id,
      folderId: folder.id,
      projectId,
      threadId: thread.id,
      uploadId,
      versionId,
    };
  }

  async registerAgent(actor: KeyActor): Promise<string> {
    const {agent} = await this.#sent(agentSchema, actor, "POST", "/api/v1/agents", {
      displayName: "Test agent",
      kind: "pi",
      workingDirectory: "/tmp/agent",
    });
    return agent.id;
  }

  /** Open the page in a browser and return the cookie of its content session. */
  async openContent(actor: Actor, projectId: string, artifactId: string): Promise<string> {
    const {bootstrapUrl} = await this.#sent(
      bootstrapSchema,
      actor,
      "POST",
      `/api/v1/artifacts/${artifactId}/content-sessions?projectId=${projectId}`,
    );
    const exchanged = await fetchVersion(this.#server, bootstrapUrl);
    const cookie = exchanged.headers.getSetCookie().find((value) =>
      value.includes("artifact_content=")
    );
    if (cookie === undefined) throw new Error("No content cookie was set.");
    return cookie.split(";")[0] ?? "";
  }

  /** Open the preview of Review and return its address. */
  async openPreview(actor: Actor, projectId: string, page: PublishedPage): Promise<string> {
    const {baseUrl} = await this.#sent(
      leaseSchema,
      actor,
      "POST",
      `/api/v1/artifacts/${page.artifactId}/versions/${page.versionId}/preview-leases` +
        `?projectId=${projectId}`,
    );
    return baseUrl;
  }

  /** The recorded changes of a project's access and list, in their order. */
  recordedActions(projectId: string) {
    return this.#query((database) =>
      actionSchema.parse(database.prepare(`
        SELECT action, person_id, principal_id FROM project_access_actions
        WHERE project_id = ? ORDER BY rowid
      `).all(projectId)).map(({action, person_id: personId, principal_id: principalId}) =>
        ({action, personId, principalId})
      ));
  }

  sessionRows(principalId: string): readonly StoredSessionRow[] {
    return this.#query((database) =>
      z.array(z.record(z.string(), z.string())).parse(
        database.prepare("SELECT * FROM content_sessions WHERE principal_id = ?")
          .all(principalId),
      ));
  }

  /** Put sessions back, as if another request wrote them after the change. */
  restoreSessionRows(rows: readonly StoredSessionRow[]): void {
    this.#query((database) => {
      for (const row of rows) {
        const columns = Object.keys(row);
        database.prepare(
          `INSERT OR IGNORE INTO content_sessions (${columns.join(", ")})
           VALUES (${columns.map(() => "?").join(", ")})`,
        ).run(...columns.map((column) => row[column] ?? null));
      }
    });
  }

  #query<Result>(use: (database: DatabaseSync) => Result): Result {
    const database = new DatabaseSync(
      path.join(this.#installation.dataDirectory, "artifact-server.db"),
    );
    try {
      return use(database);
    } finally {
      database.close();
    }
  }
}
