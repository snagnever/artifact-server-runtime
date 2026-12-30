import {spawn} from "node:child_process";
import {once} from "node:events";
import path from "node:path";
import {createInterface} from "node:readline";

import {Redacted} from "effect";
import {expect, test} from "vitest";
import {z} from "zod";

import {PostgresDatabase} from "../../src/storage/postgres-database.js";
import {ArtifactDataFixture, browserPerson} from "../support/artifact-data.js";
import {defineArtifactDocumentContract} from "../support/artifact-document-contract.js";
import {defineDeletedDataContract} from "../support/deleted-data-contract.js";
import {definePublicLinkBlockContract} from
  "../support/public-link-block-contract.js";
import {defineCommentMentionContract} from "../support/comment-mention-contract.js";
import {defineCommentWatchContract} from "../support/comment-watch-contract.js";
import {defineArtifactLibraryContract} from "../support/artifact-library-contract.js";
import {defineProjectAccessContract} from "../support/project-access-contract.js";
import {definePageMessageContract} from "../support/page-message-contract.js";
import {definePagePresenceContract} from "../support/page-presence-contract.js";
import {definePagePublicationContract} from "../support/page-publication-contract.js";
import {definePageQuestionContract} from "../support/page-question-contract.js";
import {defineUploadedFileContract} from "../support/uploaded-file-contract.js";
import {createPostgresDocumentStorage} from "../support/postgres-document-storage.js";
import {serverDatabaseUrl} from "../support/postgres-service-role.js";

const writerProcess = path.resolve(
  import.meta.dirname,
  "../support/document-writer-process.ts",
);
const resultsSchema = z.array(z.union([
  z.string(),
  z.object({revision: z.number()}).loose(),
]));

interface DocumentWrite {
  readonly expectedRevision: number | null;
  readonly id: string;
  readonly value: Readonly<Record<string, string>>;
}

/** Count the writes that failed with one tag, in every process. */
const refused = (results: readonly z.infer<typeof resultsSchema>[], tag: string) =>
  results.flat().filter((result) => result === tag).length;

/** Statements for a database from before the uploaded files, the publications, the presence, and the questions of a page. */
const dropUploadedFiles = `
      ALTER TABLE versions DROP COLUMN published_by_page, DROP COLUMN description, DROP COLUMN search_description, DROP COLUMN icon;
      ALTER TABLE artifacts DROP COLUMN chosen_icon;
      ALTER TABLE registered_agents DROP COLUMN principal_kind;
      DROP TABLE artifact_page_questions, artifact_presence, artifact_page_events;
      DROP TABLE artifact_files;
      ALTER TABLE artifact_runtime
        DROP COLUMN file_count,
        DROP COLUMN file_bytes,
        DROP COLUMN maximum_file_count,
        DROP COLUMN maximum_file_bytes;`;

const openStorage = () => createPostgresDocumentStorage(
  z.string().parse(process.env["ARTIFACT_SERVER_TEST_DATABASE_URL"]),
);

defineArtifactDocumentContract({name: "Postgres", openStorage});
defineArtifactLibraryContract({name: "Postgres", openStorage});
defineUploadedFileContract({name: "Postgres", openStorage});
definePageMessageContract({name: "Postgres", openStorage});

definePagePresenceContract({name: "Postgres", openStorage});

definePagePublicationContract({name: "Postgres", openStorage});

defineCommentWatchContract({name: "Postgres", openStorage});

defineCommentMentionContract({name: "Postgres", openStorage});

defineDeletedDataContract({name: "Postgres", openStorage});

definePublicLinkBlockContract({name: "Postgres", openStorage});

defineProjectAccessContract({name: "Postgres", openStorage});

test("RTM-003-F: writes from two processes never exceed the size or count quota, and one expected revision wins once", async () => {
  const owner = browserPerson("process-owner");
  const storage = await openStorage();
  const limits = {artifactBytes: 2_000, artifactDocuments: 30};
  const fixture = await ArtifactDataFixture.start(owner, limits, async () => storage);
  try {
    await fixture.declare(owner, {
      data: {collections: {board: {read: "member", write: "member"}}},
      version: 1,
    });

    /** Give each process its writes, and start both at the same time. */
    const writeFromProcesses = async (
      tasks: readonly (readonly DocumentWrite[])[],
    ) => {
      const processes = await Promise.all(tasks.map(async (writes, index) => {
        const child = spawn(process.execPath, ["--import", "tsx", writerProcess], {
          stdio: ["pipe", "pipe", "inherit"],
        });
        const lines = createInterface({input: child.stdout})[Symbol.asyncIterator]();
        child.stdin.write(`${JSON.stringify({
          artifact: fixture.artifact,
          databaseUrl: storage.databaseUrl,
          limits,
          person: `process-writer-${index}`,
          writes,
        })}\n`);
        expect((await lines.next()).value).toBe("ready");
        return {child, lines};
      }));
      return Promise.all(processes.map(async ({child, lines}) => {
        const exit = once(child, "exit");
        child.stdin.write("start\n");
        const results = resultsSchema.parse(
          JSON.parse(z.string().parse((await lines.next()).value)),
        );
        expect(await exit).toEqual([0, null]);
        return results;
      }));
    };
    const documentsOf = (prefix: string, count: number, bytes: number) =>
      Array.from({length: count}, (_, index): DocumentWrite => ({
        expectedRevision: 0,
        id: `${prefix}-${index}`,
        value: {t: "x".repeat(bytes - 8)},
      }));

    // The count quota: 30 of 40 documents fit.
    const small = await writeFromProcesses([
      documentsOf("a", 20, 10),
      documentsOf("b", 20, 10),
    ]);
    expect(refused(small, "DataQuotaExceeded")).toBe(10);
    expect(await fixture.usage(owner))
      .toMatchObject({documentBytes: 300, documentCount: 30});

    // Both processes know the same revision of one document.
    const contested = z.object({
      documents: z.array(z.object({id: z.string(), revision: z.number()}).loose()),
    }).loose().parse(await fixture.list(owner, "board")).documents;
    const [first] = contested;
    if (first === undefined) throw new Error("No document is stored.");
    const replacement = {expectedRevision: first.revision, id: first.id, value: {t: "yy"}};
    const replaced = await writeFromProcesses([
      [replacement, replacement, replacement],
      [replacement, replacement, replacement],
    ]);
    expect(refused(replaced, "DocumentConflict")).toBe(5);
    expect(await fixture.get(owner, "board", first.id))
      .toMatchObject({revision: 31, value: {t: "yy"}});

    // The size quota: 6 of 20 documents of 300 bytes fit in 2,000 bytes.
    await Promise.all(contested.map(({id}) => fixture.delete(owner, "board", id)));
    const large = await writeFromProcesses([
      documentsOf("c", 10, 300),
      documentsOf("d", 10, 300),
    ]);
    expect(refused(large, "DataQuotaExceeded")).toBe(14);
    expect(await fixture.usage(owner))
      .toMatchObject({documentBytes: 1_800, documentCount: 6});
    expect(await fixture.rows(`
      SELECT CAST(count(*) AS INTEGER) AS documents,
        CAST(sum(size_bytes) AS INTEGER) AS bytes
      FROM artifact_documents
    `)).toEqual([{bytes: 1_800, documents: 6}]);
  } finally {
    await fixture.close();
  }
});

test("RTM-003: a Postgres database from before the document tables keeps its declaration and accepts documents", async () => {
  const owner = browserPerson("upgrade-owner");
  const reader = browserPerson("upgrade-reader");
  const storage = await openStorage();
  const fixture = await ArtifactDataFixture.start(owner, {}, async () => storage);
  try {
    await fixture.declare(owner, {
      data: {collections: {board: {read: "member", write: "member"}}},
      version: 1,
    });
    await storage.execute(`DO $$ BEGIN
      ${dropUploadedFiles}
      ALTER TABLE agent_dispatches DROP COLUMN kind, DROP COLUMN content_json;
      ALTER TABLE application_sessions DROP COLUMN account_session_digest;
      DROP FUNCTION follow_blob_references CASCADE;
      DROP TABLE blob_removals, public_link_reports, public_link_blocks, workspace_invitations, workspace_entry_codes, account_sessions, account_login_attempts, account_logins, workspaces, accounts;
      DROP INDEX artifacts_deleted, versions_content_token, content_sessions_token_digest, installation_members_email;
      DROP TABLE comment_mentions;
      DROP TABLE project_people, project_access_actions;
      ALTER TABLE projects DROP COLUMN creator_principal_id, DROP COLUMN access;
      DROP TABLE installation_settings, artifact_public_views, artifact_viewers, artifact_generators, project_design_systems, artifact_page_reports, comment_watch_items, comment_watches, artifact_templates, artifact_origins, artifact_pins, artifact_folder_actions, artifact_folder_items, artifact_folders;
      DROP TABLE artifact_collection_revisions, artifact_document_write_counts,
        artifact_document_batches,
        artifact_documents,
        artifact_visitors;
      ALTER TABLE artifact_runtime
        DROP COLUMN last_revision,
        DROP COLUMN document_count,
        DROP COLUMN document_bytes,
        DROP COLUMN maximum_document_count,
        DROP COLUMN maximum_document_bytes;
      ALTER TABLE actions
        DROP CONSTRAINT actions_action_check,
        ADD CONSTRAINT actions_action_check
          CHECK (action <> 'delete_runtime_document');
      DELETE FROM artifact_server_postgres_migrations WHERE migration_id >= 16;
    END $$`);
    const migrated = await PostgresDatabase.open({
      maxConnections: 1,
      url: Redacted.make(storage.databaseUrl),
    }, "apply");
    await migrated.close();
    // A limited role gets the new tables after each migration.
    await serverDatabaseUrl(storage.databaseUrl);
    expect(await fixture.set(reader, "board", "first", {})).toMatchObject({revision: 1});
    expect(await fixture.delete(owner, "board", "first")).toEqual({existed: true});
    expect(await fixture.usage(owner)).toMatchObject({documentBytes: 0, documentCount: 0});
  } finally {
    await fixture.close();
  }
});

test("RTM-004: a visitor of a Postgres database from before the consent columns keeps its ID and has not answered", async () => {
  const owner = browserPerson("consent-owner");
  const storage = await openStorage();
  const fixture = await ArtifactDataFixture.start(owner, {}, async () => storage);
  try {
    await fixture.declare(owner, {
      data: {collections: {board: {read: "member", write: "member"}}},
      version: 1,
    });
    await fixture.set(owner, "board", "first", {});
    const visitors = () => storage.rows("SELECT visitor_id FROM artifact_visitors");
    const before = await visitors();
    expect(before).toHaveLength(1);
    await storage.execute(`DO $$ BEGIN
      ${dropUploadedFiles}
      ALTER TABLE agent_dispatches DROP COLUMN kind, DROP COLUMN content_json;
      ALTER TABLE application_sessions DROP COLUMN account_session_digest;
      DROP FUNCTION follow_blob_references CASCADE;
      DROP TABLE blob_removals, public_link_reports, public_link_blocks, workspace_invitations, workspace_entry_codes, account_sessions, account_login_attempts, account_logins, workspaces, accounts;
      DROP INDEX artifacts_deleted, versions_content_token, content_sessions_token_digest, installation_members_email;
      DROP TABLE comment_mentions;
      DROP TABLE project_people, project_access_actions;
      ALTER TABLE projects DROP COLUMN creator_principal_id, DROP COLUMN access;
      DROP TABLE installation_settings, artifact_public_views, artifact_viewers, artifact_generators, project_design_systems, artifact_page_reports, comment_watch_items, comment_watches, artifact_templates, artifact_origins, artifact_pins, artifact_folder_actions, artifact_folder_items, artifact_folders;
      DROP TABLE artifact_collection_revisions, artifact_document_batches,
        artifact_document_write_counts;
      ALTER TABLE artifact_visitors
        DROP COLUMN consent_email,
        DROP COLUMN consent_answered_at,
        DROP COLUMN consent_granted,
        DROP COLUMN consent_declaration_hash;
      ALTER TABLE artifact_documents
        DROP COLUMN last_write_digest,
        DROP COLUMN last_write_key;
      DELETE FROM artifact_server_postgres_migrations WHERE migration_id >= 17;
    END $$`);
    const migrated = await PostgresDatabase.open({
      maxConnections: 1,
      url: Redacted.make(storage.databaseUrl),
    }, "apply");
    await migrated.close();
    // A limited role gets the new tables after each migration.
    await serverDatabaseUrl(storage.databaseUrl);
    expect(await fixture.consent(owner)).toBe("required");
    expect(await fixture.answer(owner, true)).toMatchObject({consent: "granted"});
    expect(await fixture.set(owner, "board", "second", {})).toMatchObject({revision: 2});
    expect(await visitors()).toEqual(before);
  } finally {
    await fixture.close();
  }
});

test("RTM-005: a document of a Postgres database from before the last write key keeps its value and accepts a key", async () => {
  const owner = browserPerson("write-key-owner");
  const storage = await openStorage();
  const fixture = await ArtifactDataFixture.start(owner, {}, async () => storage);
  try {
    await fixture.declare(owner, {
      data: {collections: {board: {read: "member", write: "member"}}},
      version: 1,
    });
    await fixture.set(owner, "board", "first", {n: 1});
    const before = await fixture.get(owner, "board", "first");
    await storage.execute(`DO $$ BEGIN
      ${dropUploadedFiles}
      ALTER TABLE agent_dispatches DROP COLUMN kind, DROP COLUMN content_json;
      ALTER TABLE application_sessions DROP COLUMN account_session_digest;
      DROP FUNCTION follow_blob_references CASCADE;
      DROP TABLE blob_removals, public_link_reports, public_link_blocks, workspace_invitations, workspace_entry_codes, account_sessions, account_login_attempts, account_logins, workspaces, accounts;
      DROP INDEX artifacts_deleted, versions_content_token, content_sessions_token_digest, installation_members_email;
      DROP TABLE comment_mentions;
      DROP TABLE project_people, project_access_actions;
      ALTER TABLE projects DROP COLUMN creator_principal_id, DROP COLUMN access;
      DROP TABLE installation_settings, artifact_public_views, artifact_viewers, artifact_generators, project_design_systems, artifact_page_reports, comment_watch_items, comment_watches, artifact_templates, artifact_origins, artifact_pins, artifact_folder_actions, artifact_folder_items, artifact_folders;
      DROP TABLE artifact_collection_revisions, artifact_document_batches,
        artifact_document_write_counts;
      ALTER TABLE artifact_documents
        DROP COLUMN last_write_digest,
        DROP COLUMN last_write_key;
      ALTER TABLE artifact_visitors DROP COLUMN consent_email;
      DELETE FROM artifact_server_postgres_migrations WHERE migration_id >= 18;
    END $$`);
    const migrated = await PostgresDatabase.open({
      maxConnections: 1,
      url: Redacted.make(storage.databaseUrl),
    }, "apply");
    await migrated.close();
    // A limited role gets the new tables after each migration.
    await serverDatabaseUrl(storage.databaseUrl);
    expect(await fixture.get(owner, "board", "first")).toEqual(before);
    // The answer from before the email question stays valid.
    expect(await fixture.consent(owner)).toBe("granted");
    const keyed = {expectedRevision: 1, idempotencyKey: "after-the-upgrade"};
    expect(await fixture.set(owner, "board", "first", {n: 2}, keyed))
      .toMatchObject({replayed: false, revision: 2});
    expect(await fixture.set(owner, "board", "first", {n: 2}, keyed))
      .toMatchObject({replayed: true, revision: 2});
    // The same upgrade creates the receipts of batches.
    const deletion = [{
      collection: "board",
      documentId: "first",
      expectedRevision: 2,
      op: "delete",
      scope: "shared",
    }] as const;
    expect(await fixture.batch(owner, "after-the-upgrade", deletion))
      .toMatchObject({replayed: false});
    expect(await fixture.batch(owner, "after-the-upgrade", deletion))
      .toMatchObject({replayed: true});
  } finally {
    await fixture.close();
  }
});

definePageQuestionContract({name: "Postgres", openStorage});
