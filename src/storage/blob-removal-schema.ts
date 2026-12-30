import {removedBlobMessage} from "../core/deleted-data.js";
import {installationPolicy} from "./postgres-row-security.js";

/**
 * The stored files that the server removes, for SQLite and Cloudflare D1.
 *
 * The bytes of a file have one copy for each fingerprint, and many records can
 * name it. When a record goes, a trigger adds the fingerprint with the state
 * `waiting`. A later pass checks that no record names it, and changes the state
 * to `removing` and then to `removed`. While a row has one of these two states,
 * the triggers refuse a new record, because its bytes can be gone.
 */
export const blobRemovalTableStatements = [
  `CREATE TABLE IF NOT EXISTS blob_removals (
    sha256 TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'removing', 'removed')),
    claim_id TEXT,
    changed_at TEXT,
    CHECK ((state = 'waiting') = (claim_id IS NULL)),
    CHECK ((state = 'waiting') = (changed_at IS NULL))
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS blob_removals_state ON blob_removals (state, changed_at)`,
] as const;

const refuse = (name: string, event: string, condition: string) =>
  `CREATE TRIGGER IF NOT EXISTS ${name} BEFORE ${event}
    WHEN EXISTS (
      SELECT 1 FROM blob_removals
      WHERE state <> 'waiting' AND ${condition}
    )
    BEGIN
      SELECT RAISE(ABORT, '${removedBlobMessage}');
    END`;

const add = (name: string, event: string, source: string, fingerprint: string) =>
  `CREATE TRIGGER IF NOT EXISTS ${name} AFTER ${event}
    BEGIN
      INSERT INTO blob_removals (sha256, state)
      SELECT DISTINCT ${fingerprint}, 'waiting' FROM ${source}
      WHERE NOT EXISTS (
        SELECT 1 FROM blob_removals WHERE sha256 = ${fingerprint}
      );
    END`;

const generatorFiles = "json_each(OLD.files_json) AS file";
const generatorFingerprint = "json_extract(file.value, '$.sha256')";
const inNewGenerator = `sha256 IN (
  SELECT json_extract(file.value, '$.sha256') FROM json_each(NEW.files_json) AS file
)`;

/** A trigger has a semicolon in its body, so D1 prepares each one alone. */
export const blobRemovalTriggerStatements = [
  refuse("manifest_entries_stored", "INSERT ON manifest_entries", "sha256 = NEW.sha256"),
  add("manifest_entries_removed", "DELETE ON manifest_entries", "(SELECT 1)", "OLD.sha256"),
  // A reservation names the bytes before the server has them.
  refuse(
    "artifact_files_stored",
    "UPDATE OF upload_expires_at ON artifact_files",
    "sha256 = NEW.sha256 AND NEW.upload_expires_at IS NULL",
  ),
  add("artifact_files_removed", "DELETE ON artifact_files", "(SELECT 1)", "OLD.sha256"),
  refuse(
    "artifact_generators_stored",
    "INSERT ON artifact_generators",
    inNewGenerator,
  ),
  refuse(
    "artifact_generators_changed_stored",
    "UPDATE OF files_json ON artifact_generators",
    inNewGenerator,
  ),
  add(
    "artifact_generators_changed",
    "UPDATE OF files_json ON artifact_generators",
    generatorFiles,
    generatorFingerprint,
  ),
  add(
    "artifact_generators_removed",
    "DELETE ON artifact_generators",
    generatorFiles,
    generatorFingerprint,
  ),
] as const;

/** The lock that puts a new record and the removal of its bytes in order. */
export const blobRemovalLock = (installation: string) =>
  `hashtextextended('blob-removal:' || ${installation}, 0)`;

const postgresTrigger = (table: string, events: string, when = "") =>
  `CREATE TRIGGER ${table}_blobs AFTER ${events} ON ${table}
    FOR EACH ROW ${when} EXECUTE FUNCTION public.follow_blob_references()`;

/**
 * The same table and rules in a shared Postgres database. A transaction does
 * not see the open transactions of other ones, so each new record also takes
 * the shared lock, and the removal waits for it.
 */
export const postgresBlobRemovalStatements = [
  `CREATE TABLE blob_removals (
    installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
    sha256 TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'removing', 'removed')),
    claim_id TEXT,
    changed_at TEXT,
    PRIMARY KEY (installation_id, sha256),
    CHECK ((state = 'waiting') = (claim_id IS NULL)),
    CHECK ((state = 'waiting') = (changed_at IS NULL))
  )`,
  `CREATE INDEX blob_removals_state ON blob_removals (installation_id, state, changed_at)`,
  ...installationPolicy("blob_removals"),
  `CREATE FUNCTION public.follow_blob_references() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $body$
    DECLARE
      added TEXT[] := '{}';
      gone TEXT[] := '{}';
    BEGIN
      IF TG_TABLE_NAME = 'artifact_generators' THEN
        IF TG_OP <> 'DELETE' THEN
          SELECT array_agg(file ->> 'sha256') INTO added
          FROM json_array_elements(NEW.files_json::json) AS file;
        END IF;
        IF TG_OP <> 'INSERT' THEN
          SELECT array_agg(file ->> 'sha256') INTO gone
          FROM json_array_elements(OLD.files_json::json) AS file;
        END IF;
      ELSIF TG_OP = 'DELETE' THEN
        gone := ARRAY[OLD.sha256];
      ELSE
        added := ARRAY[NEW.sha256];
      END IF;
      IF TG_OP <> 'DELETE' THEN
        PERFORM pg_advisory_xact_lock_shared(${blobRemovalLock("NEW.installation_id")});
        IF EXISTS (
          SELECT 1 FROM blob_removals
          WHERE installation_id = NEW.installation_id
            AND sha256 = ANY(added) AND state <> 'waiting'
        ) THEN
          RAISE EXCEPTION '${removedBlobMessage}';
        END IF;
      END IF;
      IF TG_OP <> 'INSERT' THEN
        INSERT INTO blob_removals (installation_id, sha256, state)
        SELECT DISTINCT OLD.installation_id, fingerprint, 'waiting'
        FROM unnest(gone) AS fingerprint
        ON CONFLICT DO NOTHING;
      END IF;
      RETURN NULL;
    END
    $body$`,
  postgresTrigger("manifest_entries", "INSERT OR DELETE"),
  postgresTrigger("artifact_generators", "INSERT OR DELETE OR UPDATE OF files_json"),
  `CREATE TRIGGER artifact_files_stored
    AFTER UPDATE OF upload_expires_at ON artifact_files
    FOR EACH ROW WHEN (NEW.upload_expires_at IS NULL)
    EXECUTE FUNCTION public.follow_blob_references()`,
  `CREATE TRIGGER artifact_files_blobs AFTER DELETE ON artifact_files
    FOR EACH ROW EXECUTE FUNCTION public.follow_blob_references()`,
] as const;
