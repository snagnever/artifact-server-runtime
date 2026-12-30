import * as PgClient from "@effect/sql-pg/PgClient";
import {
  Effect,
  Layer,
  ManagedRuntime,
  Redacted,
  Schema,
  type Duration,
} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import type {SqlError} from "effect/unstable/sql/SqlError";

import {
  makeRdsIamPasswordSource,
  RdsIamAuthenticationError,
  type RdsIamTokenGenerator,
} from "./postgres-iam-auth.js";
import {createRdsIamTokenGenerator} from "./postgres-rds-iam-signer.js";
import {
  readPostgresMigrationStatus,
  runPostgresMigrations,
  type PostgresMigrationStatus,
} from "./postgres-migrations.js";
import {
  makeInstallationClient,
  readRowSecurityActive,
  readRowSecurityProblems,
} from "./postgres-row-security.js";

type PostgresRuntime = ManagedRuntime.ManagedRuntime<
  PgClient.PgClient | SqlClient,
  SqlError | RdsIamAuthenticationError
>;

/**
 * How the pool authenticates. With `password`, the URL carries the password.
 * With `rds-iam`, an IAM authentication token is signed and used as the
 * password of every new connection, and the URL must carry none.
 */
export type PostgresAuthentication =
  | {readonly kind: "password"}
  | {
    readonly kind: "rds-iam";
    /** Signs a token. Defaults to the AWS default credential provider chain. */
    readonly generateToken?: RdsIamTokenGenerator;
    /** AWS region of the RDS instance. */
    readonly region: string;
    /** How often a fresh token is signed. Defaults to five minutes. */
    readonly refreshInterval?: Duration.Input;
  };

/** Configuration for one process-local Postgres pool. */
export interface PostgresDatabaseConfig {
  readonly applicationName?: string;
  /** Defaults to password authentication through the URL. */
  readonly authentication?: PostgresAuthentication | undefined;
  readonly maxConnections?: number;
  readonly url: Redacted.Redacted;
}

/** Whether opening Postgres may mutate its schema. */
export type PostgresMigrationMode = "apply" | "validate";

/** The database schema cannot be served by this application build. */
export class PostgresSchemaIncompatibleError extends Schema.TaggedError<PostgresSchemaIncompatibleError>()(
  "PostgresSchemaIncompatibleError",
  {
    compatibility: Schema.Literals([
      "divergent",
      "missing",
      "newer",
      "pending",
    ]),
    currentVersion: Schema.Int,
    message: Schema.String,
    requiredVersion: Schema.Int,
  },
) {}

/** The database role can read the rows of more than one workspace. */
export class PostgresRowSecurityError extends Schema.TaggedError<PostgresRowSecurityError>()(
  "PostgresRowSecurityError",
  {message: Schema.String},
) {}

/** One owned Postgres pool and migration boundary shared by persistence adapters. */
export class PostgresDatabase {
  /** The client of one installation, when Postgres limits the role to it. */
  readonly #installation: SqlClient | null;
  /** The most connections that one installation uses at the same time. */
  readonly #installationConnections: number;
  readonly #runtime: PostgresRuntime;

  private constructor(
    runtime: PostgresRuntime,
    installationConnections: number,
    installation: SqlClient | null = null,
  ) {
    this.#installationConnections = installationConnections;
    this.#runtime = runtime;
    this.#installation = installation;
  }

  /** Connect and apply or validate migrations before returning Postgres. */
  static async open(
    config: PostgresDatabaseConfig,
    migrationMode: PostgresMigrationMode,
  ): Promise<PostgresDatabase> {
    const database = await PostgresDatabase.inspect({
      ...config,
      applicationName: config.applicationName ?? "artifact-server",
      maxConnections: config.maxConnections ?? 10,
    });
    try {
      if (migrationMode === "apply") {
        await database.#runtime.runPromise(runPostgresMigrations);
      }
      const status = await database.migrationStatus();
      assertCompatibleMigrationStatus(status);
      return database;
    } catch (cause) {
      await database.close();
      throw cause;
    }
  }

  /** Connect without applying or validating migrations for operator inspection. */
  static async inspect(
    config: PostgresDatabaseConfig,
  ): Promise<PostgresDatabase> {
    const runtime: PostgresRuntime = ManagedRuntime.make(
      postgresClientLayer(config),
    );
    try {
      await runtime.context();
      return new PostgresDatabase(
        runtime,
        Math.max(1, Math.floor((config.maxConnections ?? 1) / 2)),
      );
    } catch (cause) {
      await runtime.dispose();
      throw cause;
    }
  }

  /** Read migration compatibility without applying schema changes. */
  migrationStatus(): Promise<PostgresMigrationStatus> {
    return this.#runtime.runPromise(readPostgresMigrationStatus);
  }

  /**
   * Get this database with the limits of one installation. Each transaction
   * names the installation, and Postgres hides the other rows. A role that owns
   * the tables has no limits, so its queries stay as they are. The pool is the
   * same one, so close only the first database.
   */
  async forInstallation(installationId: string): Promise<PostgresDatabase> {
    if (!await this.#runtime.runPromise(readRowSecurityActive)) return this;
    return new PostgresDatabase(
      this.#runtime,
      this.#installationConnections,
      await this.#runtime.runPromise(
        makeInstallationClient(installationId, this.#installationConnections),
      ),
    );
  }

  /** Refuse a role that Postgres does not limit to one workspace. */
  async requireRowSecurity(): Promise<void> {
    const {unprotected, unusable} = await this.#runtime.runPromise(
      readRowSecurityProblems,
    );
    if (unprotected.length > 0) {
      throw new PostgresRowSecurityError({
        message: "The database role of the service can read the rows of each workspace " +
          `(${unprotected.length} tables, for example ${unprotected[0] ?? ""}). ` +
          "Use a role that does not own the tables, is not a superuser, and has no BYPASSRLS.",
      });
    }
    if (unusable.length > 0) {
      throw new PostgresRowSecurityError({
        message: `The database role of the service cannot use ${unusable.length} tables, ` +
          `for example ${unusable[0] ?? ""}. Run "artifactserver workspace grant-role" ` +
          "with the role that owns the tables.",
      });
    }
  }

  /** Run one Effect SQL program against the owned pool. */
  run<A, E>(program: Effect.Effect<A, E, SqlClient>): Promise<A> {
    return this.#runtime.runPromise(
      this.#installation === null
        ? program
        : Effect.provideService(program, SqlClient, this.#installation),
    );
  }

  /** Verify that Postgres accepts a query before reporting ready. */
  health(): Promise<void> {
    return this.#runtime.runPromise(
      Effect.gen(function*() {
        const sql = yield* SqlClient;
        yield* sql`SELECT 1 AS healthy`;
      }).pipe(Effect.timeout("3 seconds")),
    );
  }

  /** Close the process-local Postgres pool. */
  close(): Promise<void> {
    return this.#runtime.dispose();
  }
}

function postgresClientLayer(
  config: PostgresDatabaseConfig,
): Layer.Layer<
  PgClient.PgClient | SqlClient,
  SqlError | RdsIamAuthenticationError
> {
  const pool = {
    applicationName: config.applicationName ?? "artifact-server-inspection",
    connectTimeout: "10 seconds",
    idleTimeout: "30 seconds",
    maxConnections: config.maxConnections ?? 1,
    url: config.url,
  } as const;
  const iam = config.authentication;
  if (iam === undefined || iam.kind === "password") {
    return PgClient.layer(pool);
  }
  return Layer.unwrap(Effect.gen(function*() {
    const target = yield* rdsIamTargetFromUrl(config.url, iam.region);
    const source = yield* makeRdsIamPasswordSource({
      generateToken: iam.generateToken ?? createRdsIamTokenGenerator(target),
      refreshInterval: iam.refreshInterval,
    });
    // The pool resolves its configuration for every new connection, so a
    // getter hands each connection the latest token.
    return PgClient.layer({
      ...pool,
      get password() {
        return source.current();
      },
    });
  }));
}

function rdsIamTargetFromUrl(
  url: Redacted.Redacted,
  region: string,
): Effect.Effect<
  {
    readonly hostname: string;
    readonly port: number;
    readonly region: string;
    readonly username: string;
  },
  RdsIamAuthenticationError
> {
  return Effect.try({
    try: () => {
      const parsed = new URL(Redacted.value(url));
      const username = decodeURIComponent(parsed.username);
      if (parsed.hostname === "" || username === "") {
        throw new Error("The URL must name a host and a database user.");
      }
      if (parsed.password !== "") {
        throw new Error("The URL must not contain a password.");
      }
      return {
        hostname: parsed.hostname,
        port: parsed.port === "" ? 5432 : Number(parsed.port),
        region,
        username,
      };
    },
    catch: (cause) => new RdsIamAuthenticationError({
      message: `The database URL cannot be used with RDS IAM authentication: ${
        cause instanceof Error ? cause.message : "invalid URL"
      }`,
    }),
  });
}

function assertCompatibleMigrationStatus(status: PostgresMigrationStatus): void {
  if (status.compatibility === "current") return;
  throw new PostgresSchemaIncompatibleError({
    compatibility: status.compatibility,
    currentVersion: status.currentVersion,
    message: `Postgres schema ${status.currentVersion} is ${status.compatibility}; ` +
      `this build requires schema ${status.requiredVersion}.`,
    requiredVersion: status.requiredVersion,
  });
}
