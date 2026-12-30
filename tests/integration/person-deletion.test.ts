import {createHash} from "node:crypto";

import {Redacted} from "effect";
import {afterEach, beforeEach, expect, test} from "vitest";
import {z} from "zod";

import {deletedAgentName, deletedPersonName} from "../../src/core/account-deletion.js";
import {PostgresDatabase} from "../../src/storage/postgres-database.js";
import {PostgresPersonDeletion} from "../../src/storage/postgres-person-deletion.js";
import {ArtifactDataFixture, browserPerson, pollPage} from "../support/artifact-data.js";
import {documentInstallationId} from "../support/document-storage.js";
import {createPostgresDocumentStorage} from "../support/postgres-document-storage.js";
import {serverDatabaseUrl} from "../support/postgres-service-role.js";
import {tablesWith} from "../support/stored-text.js";

const email = "dina@example.test";
const displayName = "Dina Souza";
const memberId = "member_dina";
const person = {...browserPerson(memberId), displayName};
const owner = browserPerson("member_owner");
const now = new Date("2026-12-10T10:00:00.000Z");
const past = "2026-12-01T10:00:00.000Z";
const future = "2027-12-01T10:00:00.000Z";
const inWorkspace = `'${documentInstallationId}'`;

let database: PostgresDatabase;
let fixture: ArtifactDataFixture;

beforeEach(async () => {
  const storage = await createPostgresDocumentStorage(
    z.string().parse(process.env["ARTIFACT_SERVER_TEST_DATABASE_URL"]),
  );
  fixture = await ArtifactDataFixture.start(owner, {}, async () => storage);
  database = await PostgresDatabase.open({
    maxConnections: 2,
    url: Redacted.make(await serverDatabaseUrl(storage.databaseUrl)),
  }, "validate");
  await fixture.execute(`DO $$ BEGIN
    INSERT INTO workspaces (installation_id, name, title, owner_email, status, created_at, updated_at)
      VALUES (${inWorkspace}, 'acme', 'Acme', 'owner@example.test', 'active', '${past}', '${past}');
    INSERT INTO installation_members (installation_id, id, email, display_name, role, status, created_at, updated_at)
      VALUES (${inWorkspace}, '${owner.id}', 'owner@example.test', 'Owner', 'owner', 'active', '${past}', '${past}'),
        (${inWorkspace}, '${memberId}', '${email}', '${displayName}', 'member', 'active', '${past}', '${past}');
  END $$`);
});

afterEach(async () => {
  await database.close();
  await fixture.close();
});

const deletePerson = () => new PostgresPersonDeletion(database).delete({email, now});
const streamOf = (text: string) => new Blob([text]).stream();

/** Fill each table in which a member of a workspace leaves something. */
async function fill(): Promise<void> {
  const {id: artifactId, currentVersionId: versionId, projectId} = fixture.artifact;
  await fixture.declare(owner, {
    capabilities: {
      files: {read: "member", write: "author"},
      presence: {},
    },
    data: {collections: {votes: {read: "member", write: "member"}}, personal: true},
    version: 2,
  });
  await fixture.set(owner, "votes", "owner", {choice: "red"});
  await fixture.set(owner, "notes", "owner", {text: "Stays"}, {scope: "personal"});
  await fixture.set(person, "votes", "dina", {choice: "blue"});
  await fixture.set(person, "notes", "dina", {text: "Only mine"}, {scope: "personal"});
  await fixture.batch(person, "batch-of-dina-0001", [{
    collection: "votes",
    documentId: "batch",
    expectedRevision: null,
    op: "set",
    scope: "shared",
    value: {choice: "green"},
  }]);
  await fixture.enter(person, {cursor: 1});
  await fixture.files(person, (files, target) => files.uploadFile({
    ...target,
    body: streamOf("Attachment"),
    mediaType: "text/plain",
    name: "one.txt",
  }));
  const digest = createHash("sha256").update("key").digest("hex");
  const generatorFiles = JSON.stringify([
    {path: "a.py", savedBy: {name: displayName, principalId: memberId}, sha256: digest},
    {path: "b.py", savedBy: {name: "Owner", principalId: owner.id}, sha256: digest},
  ]);
  const thread = `installation_id, project_id, artifact_id, version_id, anchor_json, state,
    author_principal_kind, created_at, updated_at, id, idempotency_key, body,
    author_principal_id, author_display_name, resolved_by_principal_id,
    resolved_by_principal_kind, resolved_by_display_name, resolved_at`;
  const threadValues = `${inWorkspace}, '${projectId}', '${artifactId}', '${versionId}', NULL`;
  await fixture.execute(`DO $$ BEGIN
    INSERT INTO comment_threads (${thread}) VALUES
      (${threadValues}, 'open', 'human', '${past}', '${past}', 'cmt_dina', 'cmt_dina',
        'From the person', '${memberId}', '${displayName}', NULL, NULL, NULL, NULL),
      (${threadValues}, 'resolved', 'human', '${past}', '${past}', 'cmt_owner', 'cmt_owner',
        'From the owner', '${owner.id}', 'Owner', '${memberId}', 'human', '${displayName}', '${past}');
    INSERT INTO comment_replies (installation_id, project_id, id, thread_id, body,
      author_principal_id, author_principal_kind, author_display_name, idempotency_key,
      created_at, updated_at)
      VALUES (${inWorkspace}, '${projectId}', 'rpl_dina', 'cmt_owner', 'A reply',
        '${memberId}', 'human', '${displayName}', 'rpl_dina', '${past}', '${past}');
    INSERT INTO comment_mentions (installation_id, comment_id, kind, target, label, thread_id, artifact_id, created_at)
      VALUES (${inWorkspace}, 'cmt_owner', 'member', '${memberId}', '${displayName}', 'cmt_owner', '${artifactId}', '${past}');
    INSERT INTO registered_agents (installation_id, id, connection_key, display_name, kind,
      working_directory, principal_id, principal_kind, created_at, last_seen_at)
      VALUES (${inWorkspace}, 'agent_dina', 'connection', 'Laptop of Dina', 'claude',
        '/home/dina', '${memberId}', 'human', '${past}', '${past}');
    INSERT INTO agent_dispatches (installation_id, project_id, id, agent_id, agent_display_name,
      thread_ids_json, state, sender_principal_id, sender_principal_kind, sender_display_name,
      idempotency_key, created_at, updated_at)
      VALUES (${inWorkspace}, '${projectId}', 'dsp_dina', 'agent_dina', 'Laptop of Dina',
        '["cmt_dina"]', 'delivered', '${memberId}', 'human', '${displayName}', 'dsp_dina', '${past}', '${past}');
    INSERT INTO artifact_generators (installation_id, artifact_id, version_id, entry_path, files_json, warnings_json, saved_at)
      VALUES (${inWorkspace}, '${artifactId}', '${versionId}', 'a.py', '${generatorFiles}', '[]', '${past}');
    INSERT INTO artifact_pins (installation_id, principal_id, artifact_id, pinned_at)
      VALUES (${inWorkspace}, '${memberId}', '${artifactId}', '${past}');
    INSERT INTO artifact_viewers (installation_id, artifact_id, principal_id, views, last_viewed_at)
      VALUES (${inWorkspace}, '${artifactId}', '${memberId}', 1, '${past}');
    INSERT INTO artifact_page_questions (installation_id, id, artifact_id, principal_id, created_at, expires_at)
      VALUES (${inWorkspace}, 'qst_dina', '${artifactId}', '${memberId}', '${past}', '${future}');
    INSERT INTO project_people (installation_id, project_id, principal_id, added_by_principal_id, added_at)
      VALUES (${inWorkspace}, '${projectId}', '${memberId}', '${owner.id}', '${past}');
    INSERT INTO managed_api_keys (installation_id, id, name, prefix, secret_digest, principal_id,
      principal_kind, capabilities_json, authorized_by_principal_id, created_at, expires_at)
      VALUES (${inWorkspace}, 'key_dina', 'Laptop of Dina', 'prefix_dina', '${digest}',
        '${memberId}', 'human', '[]', '${memberId}', '${past}', '${future}');
    INSERT INTO public_link_reports (installation_id, id, artifact_id, reason, details, reporter_email, created_at)
      VALUES (${inWorkspace}, 'rep_dina', '${artifactId}', 'other', 'A problem', '${email}', '${past}');
  END $$`);
}

test("the deletion of a person removes the own records in each table and keeps the shared work", async () => {
  await fill();
  const secret = await fixture.sibling(person, "<!doctype html><title>Secret</title>");
  await fixture.execute(
    `UPDATE artifacts SET restricted = TRUE WHERE id = '${secret.artifact.id}'`,
  );
  const names = [email, "Dina", secret.artifact.id];
  const before = await tablesWith(fixture.storage, "postgres", [...names, memberId]);
  expect(before).toEqual(expect.arrayContaining([
    "artifact_document_batches", "artifact_documents", "artifact_files",
    "artifact_page_questions", "artifact_pins", "artifact_presence", "artifact_viewers",
    "artifact_visitors", "comment_mentions", "managed_api_keys", "project_people",
    "registered_agents",
  ]));

  expect(await deletePerson()).toMatchObject({
    credentials: [{installationId: documentInstallationId}],
    kind: "deleted",
    workspaces: 1,
  });

  expect(await tablesWith(fixture.storage, "postgres", names)).toEqual([]);
  // The random ID stays only where other people use the work, and in the
  // uploads until the next cleanup.
  await fixture.cleanup();
  expect(await tablesWith(fixture.storage, "postgres", [memberId])).toEqual([
    "agent_dispatches", "artifact_documents", "artifact_files", "artifact_generators",
    "artifact_visitors", "comment_replies", "comment_threads",
  ]);
  expect(await fixture.rows(`SELECT id, author_display_name AS author,
      resolved_by_display_name AS resolved FROM comment_threads ORDER BY id`)).toEqual([
    {author: deletedPersonName, id: "cmt_dina", resolved: null},
    {author: "Owner", id: "cmt_owner", resolved: deletedPersonName},
  ]);
  expect(await fixture.rows(
    "SELECT sender_display_name AS sender, agent_display_name AS agent FROM agent_dispatches",
  )).toEqual([{agent: deletedAgentName, sender: deletedPersonName}]);
  const [generator] = await fixture.rows("SELECT files_json AS files FROM artifact_generators");
  expect(JSON.parse(z.string().parse(generator?.["files"]))).toMatchObject([
    {path: "a.py", savedBy: {name: deletedPersonName, principalId: memberId}},
    {path: "b.py", savedBy: {name: "Owner", principalId: owner.id}},
  ]);

  // The counters of the page follow the personal documents that went.
  const [stored] = await fixture.rows(`SELECT CAST(count(*) AS INTEGER) AS count,
      CAST(sum(size_bytes) AS INTEGER) AS bytes FROM artifact_documents`);
  expect(stored).toMatchObject({count: 4});
  expect(await fixture.usage(owner)).toMatchObject({
    documentBytes: stored?.["bytes"],
    documentCount: 4,
  });
  expect(await fixture.get(owner, "votes", "dina")).toMatchObject({value: {choice: "blue"}});
  expect(await fixture.get(owner, "notes", "owner", "personal"))
    .toMatchObject({value: {text: "Stays"}});
});

test("a failure in the deletion of a person changes nothing", async () => {
  await fill();
  const before = await tablesWith(fixture.storage, "postgres", [email, "Dina", memberId]);
  // The member row goes last, so each change before it must return.
  await fixture.execute(`DO $body$ BEGIN
    CREATE FUNCTION refuse_deletion() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'The database is broken.'; END $$;
    CREATE TRIGGER refuse_deletion BEFORE DELETE ON installation_members
      FOR EACH ROW EXECUTE FUNCTION refuse_deletion();
  END $body$`);
  await expect(deletePerson()).rejects.toThrow("Query failed");
  expect(await tablesWith(fixture.storage, "postgres", [email, "Dina", memberId]))
    .toEqual(before);
});

test("a private page with a Git copy waits for the removal of the copy", async () => {
  const secret = await fixture.sibling(person, pollPage);
  const {id} = secret.artifact;
  await fixture.execute(`DO $$ BEGIN
    UPDATE artifacts SET restricted = TRUE WHERE id = '${id}';
    INSERT INTO git_history_repositories (installation_id, project_id, artifact_id, provider,
      repository_name, remote_url, default_branch, status, created_at, updated_at)
      VALUES (${inWorkspace}, '${secret.artifact.projectId}', '${id}', 'cloudflare-artifacts',
        'copy', 'https://git.example.test/copy', 'main', 'provisioned', '${past}', '${past}');
  END $$`);
  expect(await deletePerson()).toMatchObject({kind: "deleted"});
  expect(await fixture.rows(`SELECT deleted_at FROM artifacts WHERE id = '${id}'`))
    .toEqual([{deleted_at: now.toISOString()}]);
  expect(await deletePerson()).toEqual({kind: "unknown"});
});
