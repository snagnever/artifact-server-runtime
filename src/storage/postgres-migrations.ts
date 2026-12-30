import {Effect} from "effect";
import * as Migrator from "effect/unstable/sql/Migrator";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import {agentDispatchContentStatements} from "./agent-dispatch-content.js";
import {agentPrincipalKindStatement} from "./page-question-statements.js";
import {
  chosenIconStatement,
  pageDescriptionStatement,
  pageIconStatement,
  pageSearchDescriptionStatement,
} from "./page-head-schema.js";
import {postgresCommentMentionTableStatements} from "./comment-mention-schema.js";
import {postgresBlobRemovalStatements} from "./blob-removal-schema.js";
import {postgresRemovalStartStatement} from "./deleted-data-statements.js";
import {postgresPublicLinkBlockTableStatements} from "./public-link-block-schema.js";
import {postgresDesignSystemTableStatement} from "./design-system-schema.js";
import {postgresArtifactStatisticsTableStatements} from "./artifact-statistics-schema.js";
import {postgresGeneratorTableStatement} from "./generator-schema.js";
import {
  postgresAcceptOwnerRoleStatements,
  projectCreatorStatement,
} from "./member-role-schema.js";
import {
  postgresProjectPeopleTableStatements,
  projectAccessStatement,
} from "./project-access-schema.js";
import {postgresPageReportTableStatement} from "./page-report-schema.js";
import {
  installationPolicy,
  deletionFunctionStatements,
  invitationFunctionStatements,
  serviceFunctionStatements,
} from "./postgres-row-security.js";
import {postgresPageQuestionTableStatements} from
  "./postgres-page-question-repository.js";
import {normalizeArtifactSearchText} from "../application/artifact-tags.js";
import {defaultGitHistoryMaximumCopiedFiles} from
  "../git-history/git-history-capability.js";

const initialSchema = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `CREATE TABLE artifact_installations (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE artifacts (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      access_setting TEXT NOT NULL CHECK (access_setting IN ('account_required', 'public_link')),
      current_version_id TEXT,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      PRIMARY KEY (installation_id, id)
    )`,
    `CREATE TABLE versions (
      installation_id TEXT NOT NULL,
      id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      number INTEGER NOT NULL CHECK (number > 0),
      manifest_digest TEXT NOT NULL,
      entry_path TEXT NOT NULL,
      routing_mode TEXT NOT NULL CHECK (routing_mode = 'static'),
      content_token TEXT NOT NULL,
      publisher_principal_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, content_token),
      UNIQUE (installation_id, artifact_id, number),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifacts(installation_id, id)
    )`,
    `ALTER TABLE artifacts ADD CONSTRAINT artifacts_current_version_fk
      FOREIGN KEY (installation_id, current_version_id)
      REFERENCES versions(installation_id, id)
      DEFERRABLE INITIALLY DEFERRED`,
    `CREATE TABLE manifest_entries (
      installation_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      path TEXT NOT NULL,
      size BIGINT NOT NULL CHECK (size >= 0),
      media_type TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      disposition TEXT NOT NULL CHECK (disposition IN ('inline', 'attachment')),
      PRIMARY KEY (installation_id, version_id, path),
      FOREIGN KEY (installation_id, version_id)
        REFERENCES versions(installation_id, id)
    )`,
    `CREATE TABLE artifact_tags (
      installation_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      PRIMARY KEY (installation_id, artifact_id, tag),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifacts(installation_id, id)
    )`,
    `CREATE TABLE idempotency_records (
      installation_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      input_digest TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      operation TEXT NOT NULL DEFAULT 'publish'
        CHECK (operation IN ('publish', 'restore', 'change_access', 'change_tags', 'delete')),
      access_setting TEXT
        CHECK (access_setting IS NULL OR access_setting IN ('account_required', 'public_link')),
      tags_json TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, idempotency_key),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifacts(installation_id, id),
      FOREIGN KEY (installation_id, version_id)
        REFERENCES versions(installation_id, id)
    )`,
    `CREATE TABLE actions (
      installation_id TEXT NOT NULL,
      id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('publish', 'restore', 'change_access', 'change_tags', 'delete')),
      principal_id TEXT NOT NULL,
      authorized_by_principal_id TEXT,
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, idempotency_key),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifacts(installation_id, id),
      FOREIGN KEY (installation_id, version_id)
        REFERENCES versions(installation_id, id)
    )`,
    `CREATE TABLE staged_uploads (
      installation_id TEXT NOT NULL,
      id TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'committed')),
      manifest_digest TEXT NOT NULL,
      entry_path TEXT NOT NULL,
      routing_mode TEXT NOT NULL CHECK (routing_mode = 'static'),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      committed_version_id TEXT,
      PRIMARY KEY (installation_id, id),
      FOREIGN KEY (installation_id, committed_version_id)
        REFERENCES versions(installation_id, id),
      CHECK (
        (status = 'open' AND committed_version_id IS NULL)
        OR (status = 'committed' AND committed_version_id IS NOT NULL)
      )
    )`,
    `CREATE TABLE staged_upload_files (
      installation_id TEXT NOT NULL,
      upload_id TEXT NOT NULL,
      storage_token TEXT NOT NULL,
      path TEXT NOT NULL,
      size BIGINT NOT NULL CHECK (size >= 0),
      media_type TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      disposition TEXT NOT NULL CHECK (disposition IN ('inline', 'attachment')),
      uploaded_at TEXT,
      PRIMARY KEY (installation_id, upload_id, path),
      UNIQUE (installation_id, storage_token),
      FOREIGN KEY (installation_id, upload_id)
        REFERENCES staged_uploads(installation_id, id)
    )`,
    `CREATE TABLE content_bootstraps (
      installation_id TEXT NOT NULL,
      token_digest TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      content_token TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      PRIMARY KEY (installation_id, token_digest),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifacts(installation_id, id),
      FOREIGN KEY (installation_id, version_id)
        REFERENCES versions(installation_id, id)
    )`,
    `CREATE TABLE content_sessions (
      installation_id TEXT NOT NULL,
      token_digest TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      content_token TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, token_digest),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifacts(installation_id, id),
      FOREIGN KEY (installation_id, version_id)
        REFERENCES versions(installation_id, id)
    )`,
    `CREATE TABLE installation_members (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      id TEXT NOT NULL,
      email TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('administrator', 'member')),
      status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, email)
    )`,
    `CREATE TABLE external_identities (
      installation_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      subject TEXT NOT NULL,
      member_id TEXT NOT NULL,
      email TEXT NOT NULL,
      bound_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, provider, subject),
      UNIQUE (installation_id, provider, member_id),
      FOREIGN KEY (installation_id, member_id)
        REFERENCES installation_members(installation_id, id)
    )`,
    `CREATE TABLE application_sessions (
      installation_id TEXT NOT NULL,
      id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      token_digest TEXT NOT NULL,
      csrf_digest TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, token_digest),
      FOREIGN KEY (installation_id, member_id)
        REFERENCES installation_members(installation_id, id)
    )`,
    `CREATE TABLE managed_api_keys (
      installation_id TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      prefix TEXT NOT NULL,
      secret_digest TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      principal_kind TEXT NOT NULL CHECK (principal_kind IN ('human', 'service')),
      capabilities_json TEXT NOT NULL,
      authorized_by_principal_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      rotated_from_id TEXT,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, prefix),
      FOREIGN KEY (installation_id, rotated_from_id)
        REFERENCES managed_api_keys(installation_id, id)
    )`,
    `CREATE TABLE login_attempts (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      state_digest TEXT NOT NULL,
      provider TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      return_to TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      PRIMARY KEY (installation_id, state_digest)
    )`,
    "CREATE INDEX versions_artifact_id ON versions (installation_id, artifact_id, number)",
    "CREATE INDEX artifacts_active_created ON artifacts (installation_id, deleted_at, created_at DESC, id DESC)",
    "CREATE INDEX artifact_tags_tag_artifact ON artifact_tags (installation_id, tag, artifact_id)",
    "CREATE INDEX actions_artifact_created ON actions (installation_id, artifact_id, created_at DESC, id DESC)",
    "CREATE INDEX manifest_entries_sha256 ON manifest_entries (installation_id, sha256)",
    "CREATE INDEX staged_uploads_expiry ON staged_uploads (installation_id, status, expires_at)",
    "CREATE INDEX content_bootstraps_expiry ON content_bootstraps (installation_id, expires_at, consumed_at)",
    "CREATE INDEX content_sessions_expiry ON content_sessions (installation_id, expires_at)",
    "CREATE INDEX application_sessions_member_idx ON application_sessions (installation_id, member_id)",
  ] as const;

  for (const statement of statements) {
    yield* sql.unsafe(statement);
  }
});

const addProjectScope = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `CREATE TABLE projects (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      archived_at TEXT,
      PRIMARY KEY (installation_id, id)
    )`,
    `INSERT INTO projects (installation_id, id, name, created_at, archived_at)
      SELECT installation.id, 'prj_default', 'Default',
        COALESCE(MIN(artifact.created_at), installation.created_at), NULL
      FROM artifact_installations installation
      LEFT JOIN artifacts artifact
        ON artifact.installation_id = installation.id
      GROUP BY installation.id, installation.created_at`,
    `ALTER TABLE artifacts ADD COLUMN project_id TEXT NOT NULL DEFAULT 'prj_default'`,
    `ALTER TABLE versions ADD COLUMN project_id TEXT NOT NULL DEFAULT 'prj_default'`,
    `ALTER TABLE idempotency_records ADD COLUMN project_id TEXT NOT NULL DEFAULT 'prj_default'`,
    `ALTER TABLE actions ADD COLUMN project_id TEXT NOT NULL DEFAULT 'prj_default'`,
    `ALTER TABLE staged_uploads ADD COLUMN project_id TEXT NOT NULL DEFAULT 'prj_default'`,
    `ALTER TABLE content_bootstraps ADD COLUMN project_id TEXT NOT NULL DEFAULT 'prj_default'`,
    `ALTER TABLE content_sessions ADD COLUMN project_id TEXT NOT NULL DEFAULT 'prj_default'`,
    `ALTER TABLE artifacts ADD CONSTRAINT artifacts_project_fk
      FOREIGN KEY (installation_id, project_id)
      REFERENCES projects(installation_id, id)`,
    `ALTER TABLE versions ADD CONSTRAINT versions_project_fk
      FOREIGN KEY (installation_id, project_id)
      REFERENCES projects(installation_id, id)`,
    `ALTER TABLE staged_uploads ADD CONSTRAINT staged_uploads_project_fk
      FOREIGN KEY (installation_id, project_id)
      REFERENCES projects(installation_id, id)`,
    `ALTER TABLE artifacts ADD CONSTRAINT artifacts_project_identity
      UNIQUE (installation_id, project_id, id)`,
    `ALTER TABLE versions ADD CONSTRAINT versions_project_identity
      UNIQUE (installation_id, project_id, id)`,
    `ALTER TABLE versions ADD CONSTRAINT versions_project_artifact_version_identity
      UNIQUE (installation_id, project_id, artifact_id, id)`,
    `ALTER TABLE versions ADD CONSTRAINT versions_project_artifact_fk
      FOREIGN KEY (installation_id, project_id, artifact_id)
      REFERENCES artifacts(installation_id, project_id, id)`,
    `ALTER TABLE artifacts DROP CONSTRAINT artifacts_current_version_fk`,
    `ALTER TABLE artifacts ADD CONSTRAINT artifacts_current_version_fk
      FOREIGN KEY (installation_id, project_id, id, current_version_id)
      REFERENCES versions(installation_id, project_id, artifact_id, id)
      DEFERRABLE INITIALLY DEFERRED`,
    `ALTER TABLE idempotency_records ADD CONSTRAINT idempotency_project_artifact_fk
      FOREIGN KEY (installation_id, project_id, artifact_id)
      REFERENCES artifacts(installation_id, project_id, id)`,
    `ALTER TABLE idempotency_records ADD CONSTRAINT idempotency_project_version_fk
      FOREIGN KEY (installation_id, project_id, version_id)
      REFERENCES versions(installation_id, project_id, id)`,
    `ALTER TABLE actions ADD CONSTRAINT actions_project_artifact_fk
      FOREIGN KEY (installation_id, project_id, artifact_id)
      REFERENCES artifacts(installation_id, project_id, id)`,
    `ALTER TABLE actions ADD CONSTRAINT actions_project_version_fk
      FOREIGN KEY (installation_id, project_id, version_id)
      REFERENCES versions(installation_id, project_id, id)`,
    `ALTER TABLE staged_uploads ADD CONSTRAINT staged_uploads_project_version_fk
      FOREIGN KEY (installation_id, project_id, committed_version_id)
      REFERENCES versions(installation_id, project_id, id)`,
    `ALTER TABLE content_bootstraps ADD CONSTRAINT content_bootstraps_project_artifact_fk
      FOREIGN KEY (installation_id, project_id, artifact_id)
      REFERENCES artifacts(installation_id, project_id, id)`,
    `ALTER TABLE content_bootstraps ADD CONSTRAINT content_bootstraps_project_version_fk
      FOREIGN KEY (installation_id, project_id, version_id)
      REFERENCES versions(installation_id, project_id, id)`,
    `ALTER TABLE content_sessions ADD CONSTRAINT content_sessions_project_artifact_fk
      FOREIGN KEY (installation_id, project_id, artifact_id)
      REFERENCES artifacts(installation_id, project_id, id)`,
    `ALTER TABLE content_sessions ADD CONSTRAINT content_sessions_project_version_fk
      FOREIGN KEY (installation_id, project_id, version_id)
      REFERENCES versions(installation_id, project_id, id)`,
    `ALTER TABLE idempotency_records DROP CONSTRAINT idempotency_records_pkey`,
    `ALTER TABLE idempotency_records ADD PRIMARY KEY (
      installation_id, project_id, idempotency_key
    )`,
    `ALTER TABLE actions DROP CONSTRAINT actions_installation_id_idempotency_key_key`,
    `ALTER TABLE actions ADD CONSTRAINT actions_project_idempotency_key
      UNIQUE (installation_id, project_id, idempotency_key)`,
    "DROP INDEX versions_artifact_id",
    "DROP INDEX artifacts_active_created",
    "DROP INDEX actions_artifact_created",
    "CREATE INDEX versions_project_artifact_id ON versions (installation_id, project_id, artifact_id, number)",
    "CREATE INDEX artifacts_project_active_created ON artifacts (installation_id, project_id, deleted_at, created_at DESC, id DESC)",
    "CREATE INDEX actions_project_artifact_created ON actions (installation_id, project_id, artifact_id, created_at DESC, id DESC)",
  ] as const;

  for (const statement of statements) {
    yield* sql.unsafe(statement);
  }
});

const addSpaRouting = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(`ALTER TABLE versions
    DROP CONSTRAINT versions_routing_mode_check,
    ADD CONSTRAINT versions_routing_mode_check
      CHECK (routing_mode IN ('static', 'spa'))`);
  yield* sql.unsafe(`ALTER TABLE staged_uploads
    DROP CONSTRAINT staged_uploads_routing_mode_check,
    ADD CONSTRAINT staged_uploads_routing_mode_check
      CHECK (routing_mode IN ('static', 'spa'))`);
});

const addCommentThreads = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `CREATE TABLE comment_threads (
      installation_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      path TEXT,
      anchor_json TEXT,
      body TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('open', 'resolved')),
      author_principal_id TEXT NOT NULL,
      author_principal_kind TEXT NOT NULL
        CHECK (author_principal_kind IN ('human', 'service')),
      author_display_name TEXT NOT NULL,
      author_authorized_by_principal_id TEXT,
      resolved_at TEXT,
      resolved_by_principal_id TEXT,
      resolved_by_principal_kind TEXT
        CHECK (
          resolved_by_principal_kind IS NULL
          OR resolved_by_principal_kind IN ('human', 'service')
        ),
      resolved_by_display_name TEXT,
      resolved_by_authorized_by_principal_id TEXT,
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, project_id, id),
      UNIQUE (installation_id, project_id, idempotency_key),
      FOREIGN KEY (installation_id, project_id, artifact_id)
        REFERENCES artifacts(installation_id, project_id, id),
      FOREIGN KEY (installation_id, project_id, version_id)
        REFERENCES versions(installation_id, project_id, id)
    )`,
    `CREATE TABLE comment_replies (
      installation_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      body TEXT NOT NULL,
      author_principal_id TEXT NOT NULL,
      author_principal_kind TEXT NOT NULL
        CHECK (author_principal_kind IN ('human', 'service')),
      author_display_name TEXT NOT NULL,
      author_authorized_by_principal_id TEXT,
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, project_id, idempotency_key),
      FOREIGN KEY (installation_id, project_id, thread_id)
        REFERENCES comment_threads(installation_id, project_id, id)
        ON DELETE CASCADE
    )`,
    `ALTER TABLE actions
      DROP CONSTRAINT actions_action_check,
      ADD CONSTRAINT actions_action_check
        CHECK (action IN (
          'publish', 'restore', 'change_access', 'change_tags', 'delete',
          'comment_create', 'comment_reply', 'comment_update',
          'comment_resolve', 'comment_reopen', 'comment_delete'
        ))`,
    `CREATE INDEX comment_threads_artifact_created
      ON comment_threads (installation_id, project_id, artifact_id, created_at DESC, id DESC)`,
    `CREATE INDEX comment_threads_version_created
      ON comment_threads (installation_id, project_id, version_id, created_at DESC, id DESC)`,
    `CREATE INDEX comment_threads_updated
      ON comment_threads (installation_id, project_id, artifact_id, updated_at)`,
    `CREATE INDEX comment_replies_thread_created
      ON comment_replies (installation_id, thread_id, created_at, id)`,
  ] as const;

  for (const statement of statements) {
    yield* sql.unsafe(statement);
  }
});

const addLoginAttemptNonce = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe("ALTER TABLE login_attempts ADD COLUMN nonce TEXT");
});

const addAgentDispatch = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `CREATE TABLE registered_agents (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      id TEXT NOT NULL,
      connection_key TEXT NOT NULL,
      display_name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('pi')),
      working_directory TEXT NOT NULL,
      agent_session_id TEXT,
      principal_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, principal_id, connection_key)
    )`,
    `CREATE TABLE agent_dispatches (
      installation_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      agent_display_name TEXT NOT NULL,
      thread_ids_json TEXT NOT NULL,
      note TEXT,
      state TEXT NOT NULL CHECK (state IN (
        'queued', 'claimed', 'delivered', 'addressed', 'failed', 'canceled'
      )),
      sender_principal_id TEXT NOT NULL,
      sender_principal_kind TEXT NOT NULL
        CHECK (sender_principal_kind IN ('human', 'service')),
      sender_display_name TEXT NOT NULL,
      sender_authorized_by_principal_id TEXT,
      idempotency_key TEXT NOT NULL,
      claimed_at TEXT,
      lease_expires_at TEXT,
      delivered_at TEXT,
      addressed_at TEXT,
      failed_at TEXT,
      failure_reason TEXT,
      canceled_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, project_id, id),
      UNIQUE (installation_id, project_id, idempotency_key),
      FOREIGN KEY (installation_id, project_id)
        REFERENCES projects(installation_id, id)
    )`,
    `ALTER TABLE comment_threads ADD COLUMN dispatch_id TEXT`,
    `ALTER TABLE comment_threads ADD CONSTRAINT comment_threads_dispatch_fk
      FOREIGN KEY (installation_id, dispatch_id)
      REFERENCES agent_dispatches(installation_id, id)`,
    `CREATE INDEX agent_dispatches_claim
      ON agent_dispatches (installation_id, agent_id, state, created_at, id)`,
    `CREATE INDEX agent_dispatches_project_created
      ON agent_dispatches (installation_id, project_id, created_at DESC, id DESC)`,
    `CREATE INDEX comment_threads_dispatch
      ON comment_threads (installation_id, dispatch_id)`,
  ] as const;

  for (const statement of statements) {
    yield* sql.unsafe(statement);
  }
});

const addGitHistoryProviderIdentity = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(`CREATE TABLE git_history_provider_identity (
    installation_id TEXT PRIMARY KEY REFERENCES artifact_installations(id),
    provider TEXT NOT NULL CHECK (provider = 'cloudflare-artifacts'),
    account_id TEXT NOT NULL,
    namespace TEXT NOT NULL,
    activated_at TEXT NOT NULL,
    UNIQUE (provider, account_id, namespace)
  )`);
});

const addProjectGitHistorySetting = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(`CREATE TABLE git_history_project_settings (
    installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
    project_id TEXT NOT NULL,
    enabled BOOLEAN NOT NULL,
    updated_by_principal_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (installation_id, project_id),
    FOREIGN KEY (installation_id, project_id)
      REFERENCES projects(installation_id, id)
  )`);
});

const addGitHistoryMirror = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `ALTER TABLE git_history_project_settings
      ADD COLUMN file_copy_limit_bytes BIGINT NOT NULL DEFAULT 10485760,
      ADD COLUMN version_copy_limit_bytes BIGINT NOT NULL DEFAULT 52428800,
      ADD COLUMN maximum_copied_files INTEGER NOT NULL
        DEFAULT ${defaultGitHistoryMaximumCopiedFiles},
      ADD COLUMN storage_budget_bytes BIGINT`,
    `CREATE TABLE git_history_repositories (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      project_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      provider TEXT NOT NULL CHECK (provider = 'cloudflare-artifacts'),
      repository_name TEXT NOT NULL,
      remote_url TEXT NOT NULL,
      default_branch TEXT NOT NULL CHECK (default_branch = 'main'),
      status TEXT NOT NULL CHECK (status IN ('provisioned', 'deleting', 'deleted')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, artifact_id),
      UNIQUE (installation_id, repository_name),
      FOREIGN KEY (installation_id, project_id, artifact_id)
        REFERENCES artifacts(installation_id, project_id, id)
    )`,
    `CREATE TABLE git_history_jobs (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      version_id TEXT,
      kind TEXT NOT NULL CHECK (kind IN ('mirror-version', 'delete-repository')),
      state TEXT NOT NULL CHECK (state IN ('queued', 'claimed', 'done')),
      attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      file_copy_limit_bytes BIGINT,
      version_copy_limit_bytes BIGINT,
      maximum_copied_files INTEGER,
      storage_budget_bytes BIGINT,
      copy_policy_digest TEXT,
      lease_expires_at TEXT,
      available_at TEXT NOT NULL,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      FOREIGN KEY (installation_id, project_id, artifact_id)
        REFERENCES artifacts(installation_id, project_id, id),
      CHECK (
        (kind = 'mirror-version' AND version_id IS NOT NULL
          AND file_copy_limit_bytes IS NOT NULL
          AND version_copy_limit_bytes IS NOT NULL
          AND maximum_copied_files IS NOT NULL
          AND copy_policy_digest IS NOT NULL)
        OR (kind = 'delete-repository' AND version_id IS NULL)
      )
    )`,
    `CREATE TABLE git_history_mappings (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      project_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      repository_name TEXT NOT NULL,
      commit_id TEXT NOT NULL,
      attempts INTEGER NOT NULL CHECK (attempts > 0),
      copied_bytes BIGINT NOT NULL CHECK (copied_bytes >= 0),
      status TEXT NOT NULL CHECK (status IN ('recorded', 'deleted')),
      created_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, project_id, artifact_id, version_id)
    )`,
    `CREATE TABLE git_history_budget_reservations (
      installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
      job_id TEXT NOT NULL,
      logical_bytes BIGINT NOT NULL CHECK (logical_bytes >= 0),
      state TEXT NOT NULL CHECK (state IN ('reserved', 'committed', 'released')),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, job_id),
      FOREIGN KEY (installation_id, job_id)
        REFERENCES git_history_jobs(installation_id, id)
    )`,
    `CREATE INDEX git_history_jobs_ready
      ON git_history_jobs (installation_id, state, available_at, created_at)`,
    `CREATE INDEX git_history_jobs_artifact
      ON git_history_jobs (installation_id, artifact_id, state)`,
  ] as const;
  for (const statement of statements) yield* sql.unsafe(statement);
});

const widenRegisteredAgentKind = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    // The kind becomes an open slug validated in the application layer, so
    // the closed-set CHECK constraint stops describing the contract.
    `ALTER TABLE registered_agents
      DROP CONSTRAINT registered_agents_kind_check`,
    `ALTER TABLE registered_agents
      ADD COLUMN capabilities_json TEXT,
      ADD COLUMN activity_state TEXT,
      ADD COLUMN activity_at TEXT`,
  ] as const;
  for (const statement of statements) yield* sql.unsafe(statement);
});

const addStagedUploadGrant = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe("ALTER TABLE staged_uploads ADD COLUMN grant_digest TEXT");
});

const addArtifactSearchName = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe("ALTER TABLE artifacts ADD COLUMN search_name TEXT");
  const rows = yield* sql.unsafe<{
    readonly id: string;
    readonly installationId: string;
    readonly name: string;
  }>(`SELECT installation_id AS "installationId", id, name FROM artifacts`);
  for (const row of rows) {
    yield* sql.unsafe(
      `UPDATE artifacts SET search_name = $1
       WHERE installation_id = $2 AND id = $3`,
      [normalizeArtifactSearchText(row.name), row.installationId, row.id],
    );
  }
  yield* sql.unsafe(
    "ALTER TABLE artifacts ALTER COLUMN search_name SET NOT NULL",
  );
});

const addArtifactReviewMode = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(`ALTER TABLE artifacts ADD COLUMN review_mode TEXT NOT NULL
    DEFAULT 'annotate' CHECK (review_mode IN ('annotate', 'interact'))`);
  yield* sql.unsafe(`ALTER TABLE idempotency_records ADD COLUMN review_mode TEXT NOT NULL
    DEFAULT 'annotate' CHECK (review_mode IN ('annotate', 'interact'))`);
  yield* sql.unsafe(`ALTER TABLE idempotency_records
    DROP CONSTRAINT idempotency_records_operation_check,
    ADD CONSTRAINT idempotency_records_operation_check CHECK (operation IN (
      'publish', 'restore', 'change_access', 'change_review_mode', 'change_tags', 'delete'
    ))`);
  yield* sql.unsafe(`ALTER TABLE actions
    DROP CONSTRAINT actions_action_check,
    ADD CONSTRAINT actions_action_check CHECK (action IN (
      'publish', 'restore', 'change_access', 'change_review_mode', 'change_tags', 'delete',
      'comment_create', 'comment_reply', 'comment_update', 'comment_resolve',
      'comment_reopen', 'comment_delete'
    ))`);
});

const addArtifactOwner = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `ALTER TABLE artifacts
      ADD COLUMN owner_principal_id TEXT,
      ADD COLUMN restricted BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE idempotency_records
      ADD COLUMN restricted BOOLEAN NOT NULL DEFAULT false`,
    // The index comes first: the backfill queues events for the deferred
    // current-version foreign key, and Postgres refuses CREATE INDEX on a
    // table with pending trigger events in the same transaction.
    `CREATE INDEX artifacts_project_owner_active_created
      ON artifacts (installation_id, project_id, owner_principal_id, deleted_at, created_at, id)`,
    // Version 1 is never deleted, so its publisher is the artifact's creator.
    `UPDATE artifacts SET owner_principal_id = versions.publisher_principal_id
      FROM versions
      WHERE versions.installation_id = artifacts.installation_id
        AND versions.project_id = artifacts.project_id
        AND versions.artifact_id = artifacts.id
        AND versions.number = 1`,
  ] as const;
  for (const statement of statements) yield* sql.unsafe(statement);
});

const addArtifactRuntime = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `CREATE TABLE artifact_runtime (
      installation_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      declaration_json TEXT,
      declaration_hash TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, artifact_id),
      FOREIGN KEY (installation_id, project_id, artifact_id)
        REFERENCES artifacts(installation_id, project_id, id),
      CHECK ((declaration_json IS NULL) = (declaration_hash IS NULL))
    )`,
    `CREATE TABLE artifact_runtime_changes (
      installation_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      input_digest TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      declaration_json TEXT,
      declaration_hash TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, project_id, idempotency_key),
      FOREIGN KEY (installation_id, project_id, artifact_id)
        REFERENCES artifacts(installation_id, project_id, id),
      FOREIGN KEY (installation_id, project_id, version_id)
        REFERENCES versions(installation_id, project_id, id),
      CHECK ((declaration_json IS NULL) = (declaration_hash IS NULL))
    )`,
    `CREATE INDEX artifact_runtime_changes_artifact
      ON artifact_runtime_changes (installation_id, artifact_id)`,
    `ALTER TABLE actions
      DROP CONSTRAINT actions_action_check,
      ADD CONSTRAINT actions_action_check CHECK (action IN (
        'publish', 'restore', 'change_access', 'change_review_mode',
        'change_runtime', 'change_tags', 'delete', 'comment_create',
        'comment_reply', 'comment_update', 'comment_resolve', 'comment_reopen',
        'comment_delete'
      ))`,
  ] as const;
  for (const statement of statements) yield* sql.unsafe(statement);
});

/**
 * `PostgresArtifactDataRepository` changes the counters in the transaction that
 * changes a document. The named CHECK constraints then refuse a write above the
 * limits. The "C" collation sorts IDs by bytes, as SQLite does.
 */
const addArtifactDocuments = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `ALTER TABLE artifact_runtime
      ADD COLUMN last_revision BIGINT NOT NULL DEFAULT 0
        CHECK (last_revision >= 0),
      ADD COLUMN document_count BIGINT NOT NULL DEFAULT 0
        CHECK (document_count >= 0),
      ADD COLUMN document_bytes BIGINT NOT NULL DEFAULT 0
        CHECK (document_bytes >= 0),
      ADD COLUMN maximum_document_count BIGINT NOT NULL DEFAULT 0,
      ADD COLUMN maximum_document_bytes BIGINT NOT NULL DEFAULT 0,
      ADD CONSTRAINT artifact_runtime_document_count_quota
        CHECK (document_count <= maximum_document_count),
      ADD CONSTRAINT artifact_runtime_document_bytes_quota
        CHECK (document_bytes <= maximum_document_bytes)`,
    `CREATE TABLE artifact_visitors (
      installation_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      visitor_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, artifact_id, principal_id),
      UNIQUE (installation_id, visitor_id),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifact_runtime(installation_id, artifact_id)
    )`,
    `CREATE TABLE artifact_documents (
      installation_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      scope TEXT NOT NULL CHECK (scope IN ('personal', 'shared')),
      owner_principal_id TEXT NOT NULL,
      collection TEXT COLLATE "C" NOT NULL,
      document_id TEXT COLLATE "C" NOT NULL,
      size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
      revision BIGINT NOT NULL CHECK (revision > 0),
      author_principal_id TEXT NOT NULL,
      last_writer_principal_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      value_json TEXT NOT NULL,
      PRIMARY KEY (
        installation_id, artifact_id, scope, owner_principal_id, collection,
        document_id
      ),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifact_runtime(installation_id, artifact_id),
      FOREIGN KEY (installation_id, artifact_id, author_principal_id)
        REFERENCES artifact_visitors(installation_id, artifact_id, principal_id),
      CHECK ((scope = 'shared') = (owner_principal_id = ''))
    )`,
    `ALTER TABLE actions
      DROP CONSTRAINT actions_action_check,
      ADD CONSTRAINT actions_action_check CHECK (action IN (
        'publish', 'restore', 'change_access', 'change_review_mode',
        'change_runtime', 'change_tags', 'delete', 'delete_runtime_document',
        'comment_create', 'comment_reply', 'comment_update', 'comment_resolve',
        'comment_reopen', 'comment_delete'
      ))`,
  ] as const;
  for (const statement of statements) yield* sql.unsafe(statement);
});

/** Store the last answer of each visitor to a declaration. */
const addArtifactConsent = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(`ALTER TABLE artifact_visitors
    ADD COLUMN consent_declaration_hash TEXT,
    ADD COLUMN consent_granted BOOLEAN,
    ADD COLUMN consent_answered_at TEXT,
    ADD CONSTRAINT artifact_visitors_consent CHECK (
      (consent_declaration_hash IS NULL) = (consent_granted IS NULL)
      AND (consent_declaration_hash IS NULL) = (consent_answered_at IS NULL)
    )`);
});

/** Store the idempotency key of the last write of each document. */
const addArtifactDocumentWriteKey = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(`ALTER TABLE artifact_documents
    ADD COLUMN last_write_key TEXT,
    ADD COLUMN last_write_digest TEXT,
    ADD CONSTRAINT artifact_documents_last_write CHECK (
      (last_write_key IS NULL) = (last_write_digest IS NULL)
    )`);
});

/** Store the separate answer to the question about the email address. */
const addArtifactEmailConsent = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(`ALTER TABLE artifact_visitors
    ADD COLUMN consent_email BOOLEAN NOT NULL DEFAULT FALSE`);
});

const addArtifactDocumentBatches = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql`CREATE TABLE artifact_document_batches (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    principal_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    input_digest TEXT NOT NULL,
    first_revision BIGINT NOT NULL CHECK (first_revision > 0),
    existed_json TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    PRIMARY KEY (installation_id, artifact_id, principal_id, idempotency_key),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifact_runtime(installation_id, artifact_id)
  )`;
});

/** Add folders, the folder of each artifact, folder actions, and pins. */
const addArtifactLibrary = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `CREATE TABLE artifact_folders (
      installation_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, project_id, id),
      UNIQUE (installation_id, project_id, name_key),
      FOREIGN KEY (installation_id, project_id)
        REFERENCES projects(installation_id, id)
    )`,
    `CREATE TABLE artifact_folder_items (
      installation_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      folder_id TEXT NOT NULL,
      PRIMARY KEY (installation_id, artifact_id),
      FOREIGN KEY (installation_id, project_id, artifact_id)
        REFERENCES artifacts(installation_id, project_id, id),
      FOREIGN KEY (installation_id, project_id, folder_id)
        REFERENCES artifact_folders(installation_id, project_id, id)
    )`,
    `CREATE INDEX artifact_folder_items_folder
      ON artifact_folder_items (installation_id, project_id, folder_id)`,
    `CREATE TABLE artifact_folder_actions (
      installation_id TEXT NOT NULL,
      id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      folder_id TEXT NOT NULL,
      folder_name TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('create', 'delete', 'rename')),
      principal_id TEXT NOT NULL,
      authorized_by_principal_id TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      FOREIGN KEY (installation_id, project_id)
        REFERENCES projects(installation_id, id)
    )`,
    `CREATE TABLE artifact_pins (
      installation_id TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      pinned_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, principal_id, artifact_id),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifacts(installation_id, id)
    )`,
    `CREATE INDEX artifact_pins_artifact
      ON artifact_pins (installation_id, artifact_id)`,
    `ALTER TABLE actions
      DROP CONSTRAINT actions_action_check,
      ADD CONSTRAINT actions_action_check CHECK (action IN (
        'publish', 'restore', 'change_access', 'change_folder',
        'change_review_mode', 'change_runtime', 'change_tags', 'delete',
        'delete_runtime_document', 'comment_create', 'comment_reply',
        'comment_update', 'comment_resolve', 'comment_reopen', 'comment_delete'
      ))`,
  ] as const;
  for (const statement of statements) yield* sql.unsafe(statement);
});

/** Count the writes of each principal in each artifact in the last minute. */
const addArtifactDocumentWriteCounts = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql`CREATE TABLE artifact_document_write_counts (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    principal_id TEXT NOT NULL,
    minute BIGINT NOT NULL,
    write_count BIGINT NOT NULL CHECK (write_count >= 0),
    PRIMARY KEY (installation_id, artifact_id, principal_id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifact_runtime(installation_id, artifact_id)
  )`;
});

/** Store the records of uploaded files, with their counters and limits. */
const addUploadedFiles = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `ALTER TABLE artifact_runtime
      ADD COLUMN file_count BIGINT NOT NULL DEFAULT 0 CHECK (file_count >= 0),
      ADD COLUMN file_bytes BIGINT NOT NULL DEFAULT 0 CHECK (file_bytes >= 0),
      ADD COLUMN maximum_file_count BIGINT NOT NULL DEFAULT 0,
      ADD COLUMN maximum_file_bytes BIGINT NOT NULL DEFAULT 0,
      ADD CONSTRAINT artifact_runtime_file_count_quota
        CHECK (file_count <= maximum_file_count),
      ADD CONSTRAINT artifact_runtime_file_bytes_quota
        CHECK (file_bytes <= maximum_file_bytes)`,
    `CREATE TABLE artifact_files (
      installation_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      file_id TEXT COLLATE "C" NOT NULL,
      name TEXT NOT NULL,
      media_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
      sha256 TEXT NOT NULL,
      author_principal_id TEXT NOT NULL,
      created_at TEXT COLLATE "C" NOT NULL,
      upload_expires_at TEXT COLLATE "C",
      upload_grant_digest TEXT,
      PRIMARY KEY (installation_id, artifact_id, file_id),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifact_runtime(installation_id, artifact_id),
      FOREIGN KEY (installation_id, artifact_id, author_principal_id)
        REFERENCES artifact_visitors(installation_id, artifact_id, principal_id),
      CHECK (upload_grant_digest IS NULL OR upload_expires_at IS NOT NULL)
    )`,
    `CREATE INDEX artifact_files_newest
      ON artifact_files (installation_id, artifact_id, created_at DESC, file_id DESC)`,
  ] as const;
  for (const statement of statements) yield* sql.unsafe(statement);
});

/** Keep the last revision of each collection for the readers that wait. */
const addArtifactCollectionRevisions = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql`CREATE TABLE artifact_collection_revisions (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('personal', 'shared')),
    owner_principal_id TEXT NOT NULL,
    collection TEXT NOT NULL,
    revision BIGINT NOT NULL CHECK (revision > 0),
    is_empty BOOLEAN NOT NULL,
    PRIMARY KEY (
      installation_id, artifact_id, scope, owner_principal_id, collection
    ),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifact_runtime(installation_id, artifact_id)
  )`;
  yield* sql`CREATE INDEX artifact_collection_revisions_changed
    ON artifact_collection_revisions (installation_id, artifact_id, revision)`;
  yield* sql`INSERT INTO artifact_collection_revisions
    SELECT installation_id, artifact_id, scope, owner_principal_id, collection,
      max(revision), FALSE
    FROM artifact_documents
    GROUP BY installation_id, artifact_id, scope, owner_principal_id, collection`;
});

/** Mark the versions that a page published. */
const addPagePublications = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql`ALTER TABLE versions
    ADD COLUMN published_by_page BOOLEAN NOT NULL DEFAULT false`;
});

/** Add the mark of a template and the template of each new artifact. */
const addArtifactTemplates = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql`CREATE TABLE artifact_templates (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    description TEXT NOT NULL,
    marked_at TEXT NOT NULL,
    PRIMARY KEY (installation_id, artifact_id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifacts(installation_id, id)
  )`;
  yield* sql`CREATE TABLE artifact_origins (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    template_artifact_id TEXT NOT NULL,
    template_version_id TEXT NOT NULL,
    PRIMARY KEY (installation_id, artifact_id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifacts(installation_id, id),
    FOREIGN KEY (installation_id, template_artifact_id)
      REFERENCES artifacts(installation_id, id)
  )`;
  yield* sql`ALTER TABLE actions
    DROP CONSTRAINT actions_action_check,
    ADD CONSTRAINT actions_action_check CHECK (action IN (
      'publish', 'restore', 'change_access', 'change_folder',
      'change_review_mode', 'change_runtime', 'change_tags', 'change_template',
      'delete', 'delete_runtime_document', 'comment_create', 'comment_reply',
      'comment_update', 'comment_resolve', 'comment_reopen', 'comment_delete'
    ))`;
});

/** Keep the people who have a page open, and the events between pages. */
const addPagePresence = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const statements = [
    `CREATE TABLE artifact_presence (
      installation_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      visitor_id TEXT NOT NULL COLLATE "C",
      state_json TEXT NOT NULL,
      expires_at TEXT NOT NULL COLLATE "C",
      PRIMARY KEY (installation_id, artifact_id, principal_id),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifact_runtime(installation_id, artifact_id)
    )`,
    `CREATE INDEX artifact_presence_expiry
      ON artifact_presence (installation_id, expires_at)`,
    `CREATE TABLE artifact_page_events (
      number BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      installation_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      visitor_id TEXT NOT NULL,
      page TEXT NOT NULL,
      topic TEXT NOT NULL,
      value_json TEXT NOT NULL,
      expires_at TEXT NOT NULL COLLATE "C",
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifact_runtime(installation_id, artifact_id)
    )`,
    `CREATE INDEX artifact_page_events_order
      ON artifact_page_events (installation_id, artifact_id, number)`,
    `CREATE INDEX artifact_page_events_expiry
      ON artifact_page_events (installation_id, expires_at)`,
  ];
  for (const statement of statements) yield* sql.unsafe(statement);
});

/** Add the comment subscriptions of agent mailboxes and their notices. */
const addCommentWatches = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql`CREATE TABLE comment_watches (
    installation_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    principal_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    more_comments BOOLEAN NOT NULL DEFAULT FALSE,
    notice_id TEXT,
    notice_more_comments BOOLEAN NOT NULL DEFAULT FALSE,
    lease_expires_at TEXT,
    PRIMARY KEY (installation_id, agent_id, artifact_id),
    UNIQUE (installation_id, notice_id),
    FOREIGN KEY (installation_id, agent_id)
      REFERENCES registered_agents(installation_id, id) ON DELETE CASCADE,
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifacts(installation_id, id)
  )`;
  yield* sql`CREATE INDEX comment_watches_artifact
    ON comment_watches (installation_id, artifact_id)`;
  yield* sql`CREATE TABLE comment_watch_items (
    installation_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    notice_id TEXT,
    PRIMARY KEY (installation_id, agent_id, artifact_id, comment_id),
    FOREIGN KEY (installation_id, agent_id, artifact_id)
      REFERENCES comment_watches(installation_id, agent_id, artifact_id)
      ON DELETE CASCADE,
    FOREIGN KEY (installation_id, thread_id)
      REFERENCES comment_threads(installation_id, id) ON DELETE CASCADE
  )`;
  yield* sql`CREATE INDEX comment_watch_items_thread
    ON comment_watch_items (installation_id, thread_id)`;
});

/** Add the people and the agents that comments mention. */
const addCommentMentions = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of postgresCommentMentionTableStatements) yield* sql.unsafe(statement);
});

/** Let a dispatch carry the message of a page in place of comment threads. */
const addAgentDispatchContent = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of agentDispatchContentStatements) yield* sql.unsafe(statement);
});

/** Keep the state and the answer of each question that a page sends to an agent of a person. */
const addPageQuestions = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of postgresPageQuestionTableStatements) yield* sql.unsafe(statement);
  yield* sql.unsafe(agentPrincipalKindStatement);
});

/** Open each artifact ready for use, unless a person changed its Review mode. */
const openUnchosenArtifactsInInteract = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql`UPDATE artifacts SET review_mode = 'interact'
    WHERE review_mode = 'annotate' AND NOT EXISTS (
      SELECT 1 FROM actions
      WHERE actions.installation_id = artifacts.installation_id
        AND actions.artifact_id = artifacts.id
        AND actions.action = 'change_review_mode'
    )`;
});

/** Add the errors that the owner of an artifact saw in its page. */
const addPageReports = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(postgresPageReportTableStatement);
});

/** Add the description that the entry page of each version declares. */
const addPageDescriptions = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(pageDescriptionStatement);
  yield* sql.unsafe(pageSearchDescriptionStatement);
});

/** Add the icon that the entry page of each version declares. */
const addPageIcons = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(pageIconStatement);
});

/** Add the icon that an agent chose for an artifact. */
const addChosenIcons = Effect.gen(function*() {
  const sql = yield* SqlClient;
  // One transaction applies all pending migrations. Migrations 14 and 31 can
  // change the same artifact, and Postgres refuses to alter a table with
  // deferred checks. This statement completes those checks first.
  yield* sql.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
  yield* sql.unsafe(chosenIconStatement);
});

/** Add the artifact that shows how the pages of a project look. */
const addDesignSystems = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(postgresDesignSystemTableStatement);
});

/** Add the files that create a page again, which only its editors can read. */
const addGenerators = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(postgresGeneratorTableStatement);
});

/** Add how often other people open each artifact. */
const addArtifactStatistics = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of postgresArtifactStatisticsTableStatements) {
    yield* sql.unsafe(statement);
  }
});

/** Add the role owner, name the first owner, and record who creates a project. */
const addOwnerRole = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of postgresAcceptOwnerRoleStatements) yield* sql.unsafe(statement);
  yield* sql.unsafe(projectCreatorStatement);
});

/** Add who enters each project. An older project is open. */
const addProjectAccess = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.unsafe(projectAccessStatement);
  for (const statement of postgresProjectPeopleTableStatements) {
    yield* sql.unsafe(statement);
  }
});

/**
 * The list of workspaces of the workspace service. A standalone installation
 * keeps this table empty. The indexes find the installation of a content host.
 */
const addWorkspaces = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of [
    `CREATE TABLE workspaces (
      installation_id TEXT PRIMARY KEY REFERENCES artifact_installations(id),
      name TEXT NOT NULL UNIQUE,
      owner_email TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'removed')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    "CREATE INDEX versions_content_token ON versions (content_token)",
    "CREATE INDEX content_sessions_token_digest ON content_sessions (token_digest)",
  ]) {
    yield* sql.unsafe(statement);
  }
});

const addAccounts = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of [
    `CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE account_logins (
      provider TEXT NOT NULL,
      subject TEXT NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      bound_at TEXT NOT NULL,
      PRIMARY KEY (provider, subject),
      UNIQUE (account_id, provider)
    )`,
    `CREATE TABLE account_login_attempts (
      state_digest TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      nonce TEXT,
      return_to TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`,
    `CREATE TABLE account_sessions (
      token_digest TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`,
    `CREATE TABLE workspace_entry_codes (
      code_digest TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      installation_id TEXT NOT NULL REFERENCES workspaces(installation_id),
      code_challenge TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`,
    "CREATE INDEX account_login_attempts_expiry ON account_login_attempts (expires_at)",
    "CREATE INDEX account_sessions_expiry ON account_sessions (expires_at)",
    "CREATE INDEX workspace_entry_codes_expiry ON workspace_entry_codes (expires_at)",
    "ALTER TABLE workspaces ADD COLUMN title TEXT",
    "UPDATE workspaces SET title = name",
    "ALTER TABLE workspaces ALTER COLUMN title SET NOT NULL",
    "ALTER TABLE workspaces ADD COLUMN creator_account_id TEXT REFERENCES accounts(id)",
    "CREATE INDEX workspaces_owner_email ON workspaces (owner_email)",
    "CREATE INDEX workspaces_creator ON workspaces (creator_account_id)",
    // The unique index starts with the installation, so it cannot find a person.
    "CREATE INDEX installation_members_email ON installation_members (email)",
  ]) {
    yield* sql.unsafe(statement);
  }
});

/** Let the end of an account session end the sessions that it gave. */
const addAccountSessionLinks = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of [
    `ALTER TABLE application_sessions ADD COLUMN account_session_digest TEXT
      REFERENCES account_sessions(token_digest) ON DELETE CASCADE`,
    `CREATE INDEX application_sessions_account ON application_sessions (account_session_digest)
      WHERE account_session_digest IS NOT NULL`,
    // A code lives for one minute, so the old ones have no value.
    "DROP TABLE workspace_entry_codes",
    `CREATE TABLE workspace_entry_codes (
      code_digest TEXT PRIMARY KEY,
      account_session_digest TEXT NOT NULL
        REFERENCES account_sessions(token_digest) ON DELETE CASCADE,
      installation_id TEXT NOT NULL REFERENCES workspaces(installation_id),
      code_challenge TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`,
    "CREATE INDEX workspace_entry_codes_expiry ON workspace_entry_codes (expires_at)",
    "CREATE INDEX workspace_entry_codes_session ON workspace_entry_codes (account_session_digest)",
  ]) {
    yield* sql.unsafe(statement);
  }
});

/** Limit each table with an installation ID to the installation of a transaction. */
const addRowSecurity = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const tables = yield* sql<{readonly name: string}>`
    SELECT relation.relname AS name
    FROM pg_class AS relation
    JOIN pg_attribute AS attribute ON attribute.attrelid = relation.oid
    WHERE relation.relnamespace = 'public'::regnamespace
      AND relation.relkind = 'r' AND attribute.attname = 'installation_id'
      AND NOT attribute.attisdropped
    ORDER BY relation.relname
  `.withoutTransform;
  for (const statement of [
    ...tables.flatMap(({name}) => installationPolicy(name)),
    ...installationPolicy("artifact_installations", "id"),
    ...serviceFunctionStatements,
  ]) {
    yield* sql.unsafe(statement);
  }
});

/** The addresses that an admin of a workspace invited. */
const addWorkspaceInvitations = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of [
    `CREATE TABLE workspace_invitations (
      installation_id TEXT NOT NULL REFERENCES workspaces(installation_id),
      id TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('administrator', 'member')),
      secret_digest TEXT NOT NULL UNIQUE,
      invited_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (installation_id, id),
      UNIQUE (installation_id, email),
      FOREIGN KEY (installation_id, invited_by)
        REFERENCES installation_members(installation_id, id)
    )`,
    ...installationPolicy("workspace_invitations"),
    ...invitationFunctionStatements,
  ]) {
    yield* sql.unsafe(statement);
  }
});

/**
 * Add the blocks of public links, and the reports of the visitors of the
 * workspace service. A report stays as a record after an admin dismisses it.
 */
const addPublicLinkControl = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of [
    ...postgresPublicLinkBlockTableStatements,
    ...installationPolicy("public_link_blocks"),
    `CREATE TABLE public_link_reports (
      installation_id TEXT NOT NULL,
      id TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      reason TEXT NOT NULL
        CHECK (reason IN ('deception', 'personal_data', 'copyright', 'other')),
      details TEXT NOT NULL,
      reporter_email TEXT,
      created_at TEXT NOT NULL,
      dismissed_by_principal_id TEXT,
      dismissed_at TEXT,
      PRIMARY KEY (installation_id, id),
      FOREIGN KEY (installation_id, artifact_id)
        REFERENCES artifacts(installation_id, id)
    )`,
    `CREATE INDEX public_link_reports_artifact
      ON public_link_reports (installation_id, artifact_id, created_at)`,
    ...installationPolicy("public_link_reports"),
  ]) {
    yield* sql.unsafe(statement);
  }
});

/** Let the server remove deleted artifacts, stored files, people, and workspaces. */
const addDataDeletion = Effect.gen(function*() {
  const sql = yield* SqlClient;
  for (const statement of [
    ...postgresBlobRemovalStatements,
    postgresRemovalStartStatement,
    `CREATE INDEX artifacts_deleted ON artifacts (installation_id, deleted_at)
      WHERE deleted_at IS NOT NULL`,
    ...deletionFunctionStatements,
    `ALTER TABLE workspaces DROP CONSTRAINT workspaces_status_check,
      ADD CONSTRAINT workspaces_status_check
        CHECK (status IN ('active', 'deleting', 'removed'))`,
    // A workspace that the operator removed before this update waits from now.
    `UPDATE workspaces SET updated_at =
        to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      WHERE status = 'removed'`,
  ]) {
    yield* sql.unsafe(statement);
  }
});

const migrationLoader = Migrator.fromRecord({
  "0001_initial_shared_schema": initialSchema,
  "0002_project_scoped_artifacts": addProjectScope,
  "0003_spa_routing": addSpaRouting,
  "0004_comment_threads": addCommentThreads,
  "0005_login_attempt_nonce": addLoginAttemptNonce,
  "0006_agent_dispatch": addAgentDispatch,
  "0007_git_history_provider_identity": addGitHistoryProviderIdentity,
  "0008_project_git_history_setting": addProjectGitHistorySetting,
  "0009_git_history_mirror": addGitHistoryMirror,
  "0010_agent_capabilities": widenRegisteredAgentKind,
  "0011_artifact_search_name": addArtifactSearchName,
  "0012_staged_upload_grant": addStagedUploadGrant,
  "0013_artifact_review_mode": addArtifactReviewMode,
  "0014_artifact_owner": addArtifactOwner,
  "0015_artifact_runtime": addArtifactRuntime,
  "0016_artifact_documents": addArtifactDocuments,
  "0017_artifact_consent": addArtifactConsent,
  "0018_artifact_document_write_key": addArtifactDocumentWriteKey,
  "0019_artifact_email_consent": addArtifactEmailConsent,
  "0020_artifact_document_batches": addArtifactDocumentBatches,
  "0021_artifact_library": addArtifactLibrary,
  "0022_artifact_document_write_counts": addArtifactDocumentWriteCounts,
  "0023_uploaded_files": addUploadedFiles,
  "0024_artifact_collection_revisions": addArtifactCollectionRevisions,
  "0025_page_publications": addPagePublications,
  "0026_artifact_templates": addArtifactTemplates,
  "0027_page_presence": addPagePresence,
  "0028_comment_watches": addCommentWatches,
  "0029_agent_dispatch_content": addAgentDispatchContent,
  "0030_page_questions": addPageQuestions,
  "0031_interact_review_mode_default": openUnchosenArtifactsInInteract,
  "0032_page_reports": addPageReports,
  "0033_page_descriptions": addPageDescriptions,
  "0034_design_systems": addDesignSystems,
  "0035_generators": addGenerators,
  "0036_artifact_statistics": addArtifactStatistics,
  "0037_page_icons": addPageIcons,
  "0038_chosen_icons": addChosenIcons,
  "0039_owner_role": addOwnerRole,
  "0040_project_access": addProjectAccess,
  "0041_workspaces": addWorkspaces,
  "0042_accounts": addAccounts,
  "0043_account_session_links": addAccountSessionLinks,
  "0044_comment_mentions": addCommentMentions,
  "0045_row_security": addRowSecurity,
  "0046_workspace_invitations": addWorkspaceInvitations,
  "0047_public_link_control": addPublicLinkControl,
  "0048_data_deletion": addDataDeletion,
});

/** Schema revision required by this Artifact Server build. */
export const requiredPostgresSchemaVersion = 48;

/** Migration compatibility observed without changing Postgres. */
export interface PostgresMigrationStatus {
  readonly compatibility: "current" | "divergent" | "missing" | "newer" | "pending";
  readonly currentVersion: number;
  readonly requiredVersion: number;
}

const migrate = Migrator.make({})({
  loader: migrationLoader,
  table: "artifact_server_postgres_migrations",
});

/** Apply provider-specific migrations under one cross-process lock. */
export const runPostgresMigrations = Effect.gen(function*() {
  const sql = yield* SqlClient;
  yield* sql.withTransaction(Effect.gen(function*() {
    yield* sql`
      SELECT pg_advisory_xact_lock(
        hashtextextended('artifact-server:migrations', 0)
      )
    `;
    yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS artifact_server_postgres_migrations (
      migration_id INTEGER PRIMARY KEY,
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      name TEXT NOT NULL
    )`);
    yield* migrate;
  }));
});

/** Inspect the migration table without creating it or applying work. */
export const readPostgresMigrationStatus = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const presentRows = yield* sql<{readonly present: boolean}>`
    SELECT to_regclass('public.artifact_server_postgres_migrations') IS NOT NULL AS present
  `.withoutTransform;
  const present = presentRows[0]?.present === true;
  if (!present) {
    return {
      compatibility: "missing",
      currentVersion: 0,
      requiredVersion: requiredPostgresSchemaVersion,
    } satisfies PostgresMigrationStatus;
  }
  const rows = yield* sql<{
    readonly migration_id: number;
    readonly name: string;
  }>`
    SELECT migration_id, name
    FROM artifact_server_postgres_migrations
    ORDER BY migration_id
  `.withoutTransform;
  const currentVersion = rows.at(-1)?.migration_id ?? 0;
  const expectedHistory = [{
    migration_id: 1,
    name: "initial_shared_schema",
  }, {
    migration_id: 2,
    name: "project_scoped_artifacts",
  }, {
    migration_id: 3,
    name: "spa_routing",
  }, {
    migration_id: 4,
    name: "comment_threads",
  }, {
    migration_id: 5,
    name: "login_attempt_nonce",
  }, {
    migration_id: 6,
    name: "agent_dispatch",
  }, {
    migration_id: 7,
    name: "git_history_provider_identity",
  }, {
    migration_id: 8,
    name: "project_git_history_setting",
  }, {
    migration_id: 9,
    name: "git_history_mirror",
  }, {
    migration_id: 10,
    name: "agent_capabilities",
  }, {
    migration_id: 11,
    name: "artifact_search_name",
  }, {
    migration_id: 12,
    name: "staged_upload_grant",
  }, {
    migration_id: 13,
    name: "artifact_review_mode",
  }, {
    migration_id: 14,
    name: "artifact_owner",
  }, {
    migration_id: 15,
    name: "artifact_runtime",
  }, {
    migration_id: 16,
    name: "artifact_documents",
  }, {
    migration_id: 17,
    name: "artifact_consent",
  }, {
    migration_id: 18,
    name: "artifact_document_write_key",
  }, {
    migration_id: 19,
    name: "artifact_email_consent",
  }, {
    migration_id: 20,
    name: "artifact_document_batches",
  }, {
    migration_id: 21,
    name: "artifact_library",
  }, {
    migration_id: 22,
    name: "artifact_document_write_counts",
  }, {
    migration_id: 23,
    name: "uploaded_files",
  }, {
    migration_id: 24,
    name: "artifact_collection_revisions",
  }, {
    migration_id: 25,
    name: "page_publications",
  }, {
    migration_id: 26,
    name: "artifact_templates",
  }, {
    migration_id: 27,
    name: "page_presence",
  }, {
    migration_id: 28,
    name: "comment_watches",
  }, {
    migration_id: 29,
    name: "agent_dispatch_content",
  }, {
    migration_id: 30,
    name: "page_questions",
  }, {
    migration_id: 31,
    name: "interact_review_mode_default",
  }, {
    migration_id: 32,
    name: "page_reports",
  }, {
    migration_id: 33,
    name: "page_descriptions",
  }, {
    migration_id: 34,
    name: "design_systems",
  }, {
    migration_id: 35,
    name: "generators",
  }, {
    migration_id: 36,
    name: "artifact_statistics",
  }, {
    migration_id: 37,
    name: "page_icons",
  }, {
    migration_id: 38,
    name: "chosen_icons",
  }, {
    migration_id: 39,
    name: "owner_role",
  }, {
    migration_id: 40,
    name: "project_access",
  }, {
    migration_id: 41,
    name: "workspaces",
  }, {
    migration_id: 42,
    name: "accounts",
  }, {
    migration_id: 43,
    name: "account_session_links",
  }, {
    migration_id: 44,
    name: "comment_mentions",
  }, {
    migration_id: 45,
    name: "row_security",
  }, {
    migration_id: 46,
    name: "workspace_invitations",
  }, {
    migration_id: 47,
    name: "public_link_control",
  }, {
    migration_id: 48,
    name: "data_deletion",
  }] as const;
  const observedRequiredHistory = rows.filter(
    (row) => row.migration_id <= requiredPostgresSchemaVersion,
  );
  const historyMatches = observedRequiredHistory.length === expectedHistory.length &&
    observedRequiredHistory.every((row, index) => {
      const expected = expectedHistory[index];
      return expected !== undefined &&
        row.migration_id === expected.migration_id && row.name === expected.name;
    });
  const compatibility = currentVersion > requiredPostgresSchemaVersion
    ? "newer" as const
    : currentVersion < requiredPostgresSchemaVersion
    ? "pending" as const
    : historyMatches
    ? "current" as const
    : "divergent" as const;
  return {
    compatibility,
    currentVersion,
    requiredVersion: requiredPostgresSchemaVersion,
  } satisfies PostgresMigrationStatus;
});
