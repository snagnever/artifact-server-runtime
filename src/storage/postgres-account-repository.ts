import {Effect, Schema} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

import type {Account} from "../core/account.js";
import {type MembershipRole, membershipRoles} from "../core/identity.js";
import type {LoginAttempt, LoginSession} from "../core/installation-identity.js";
import {type Workspace, workspaceStatuses} from "../core/workspace.js";
import type {PostgresDatabase} from "./postgres-database.js";

const accountRowSchema = z.object({
  createdAt: z.string(),
  displayName: z.string(),
  email: z.string(),
  id: z.string(),
});
const accountColumns = `account.id, account.email,
  account.display_name AS "displayName", account.created_at AS "createdAt"`;

const loginAttemptRowSchema = z.object({
  codeVerifier: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  nonce: z.string().nullable(),
  provider: z.string(),
  returnTo: z.string(),
  stateDigest: z.string(),
});

const membershipRowSchema = z.object({
  installationId: z.string(),
  name: z.string(),
  role: z.enum([
    membershipRoles.administrator,
    membershipRoles.member,
    membershipRoles.owner,
  ]),
  title: z.string(),
});

const loginSessionRowSchema = accountRowSchema.extend({
  sessionExpiresAt: z.string(),
  sessionTokenDigest: z.string(),
});
const loginSessionColumns = `session.token_digest AS "sessionTokenDigest",
  session.expires_at AS "sessionExpiresAt"`;

const workspaceSessionRowSchema = z.object({
  installationId: z.string(),
  tokenDigest: z.string(),
});

/** One account and the browser session of its login. */
export interface AccountLoginSession {
  readonly account: Account;
  readonly loginSession: LoginSession;
}

/** One browser session in one workspace. */
export interface WorkspaceSession {
  readonly installationId: string;
  readonly tokenDigest: string;
}

/** One workspace that a person can enter, with the role in it. */
export interface AccountMembership extends
  Pick<Workspace, "installationId" | "name" | "title">
{
  readonly role: MembershipRole;
}

/** The address of a new login already belongs to another login. */
export class AccountLoginConflict extends Schema.TaggedError<AccountLoginConflict>()(
  "AccountLoginConflict",
  {message: Schema.String},
) {}

/** Accounts, their logins and sessions, and the codes to enter a workspace. */
export class PostgresAccountRepository {
  readonly #database: PostgresDatabase;

  constructor(database: PostgresDatabase) {
    this.#database = database;
  }

  /**
   * Read the account of a login, or create it. The caller checked that the
   * provider verified the address. A login of another provider with the same
   * address belongs to the same person. A second login of the same provider
   * does not, because the company can give an old address to a new person.
   */
  signIn(login: {
    readonly account: Account;
    readonly provider: string;
    readonly subject: string;
  }): Promise<Account> {
    const {account, provider, subject} = login;
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      const find = Effect.suspend(() => sql.unsafe<object>(
        `SELECT ${accountColumns} FROM account_logins AS login
         JOIN accounts AS account ON account.id = login.account_id
         WHERE login.provider = $1 AND login.subject = $2`,
        [provider, subject],
      )).pipe(Effect.map(firstAccount));
      return yield* sql.withTransaction(Effect.gen(function*() {
        const known = yield* find;
        if (known !== null) return known;
        yield* sql`INSERT INTO accounts (id, email, display_name, created_at)
          VALUES (${account.id}, ${account.email}, ${account.displayName}, ${account.createdAt})
          ON CONFLICT (email) DO NOTHING`;
        yield* sql`INSERT INTO account_logins (provider, subject, account_id, bound_at)
          SELECT ${provider}, ${subject}, id, ${account.createdAt}
          FROM accounts WHERE email = ${account.email}
          ON CONFLICT DO NOTHING`;
        const created = yield* find;
        if (created !== null) return created;
        return yield* new AccountLoginConflict({
          message: "Another login of this provider already uses this email address.",
        });
      }));
    }));
  }

  /** Keep one login attempt, and remove the attempts that ended. */
  createLoginAttempt(attempt: LoginAttempt): Promise<void> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`DELETE FROM account_login_attempts WHERE expires_at <= ${attempt.createdAt}`;
      yield* sql`INSERT INTO account_login_attempts (
        state_digest, provider, code_verifier, nonce, return_to, created_at, expires_at
      ) VALUES (
        ${attempt.stateDigest}, ${attempt.provider}, ${attempt.codeVerifier},
        ${attempt.nonce}, ${attempt.returnTo}, ${attempt.createdAt}, ${attempt.expiresAt}
      )`;
    }));
  }

  /** Take one login attempt. The same state never works again. */
  takeLoginAttempt(
    stateDigest: string,
    provider: string,
    now: Date,
  ): Promise<LoginAttempt | null> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql.unsafe<object>(
        `DELETE FROM account_login_attempts
         WHERE state_digest = $1 AND provider = $2 AND expires_at > $3
         RETURNING state_digest AS "stateDigest", provider,
           code_verifier AS "codeVerifier", nonce, return_to AS "returnTo",
           created_at AS "createdAt", expires_at AS "expiresAt"`,
        [stateDigest, provider, now.toISOString()],
      );
      return z.array(loginAttemptRowSchema).parse(rows)[0] ?? null;
    }));
  }

  /** Keep one browser session, and remove the sessions that ended. */
  createSession(session: {
    readonly accountId: string;
    readonly expiresAt: Date;
    readonly now: Date;
    readonly tokenDigest: string;
  }): Promise<void> {
    const createdAt = session.now.toISOString();
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`DELETE FROM account_sessions WHERE expires_at <= ${createdAt}`;
      yield* sql`INSERT INTO account_sessions (token_digest, account_id, created_at, expires_at)
        VALUES (${session.tokenDigest}, ${session.accountId}, ${createdAt},
          ${session.expiresAt.toISOString()})`;
    }));
  }

  /** Read the account of one session that is still valid. */
  findSessionAccount(tokenDigest: string, now: Date): Promise<Account | null> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return firstAccount(yield* sql.unsafe<object>(
        `SELECT ${accountColumns} FROM account_sessions AS session
         JOIN accounts AS account ON account.id = session.account_id
         WHERE session.token_digest = $1 AND session.expires_at > $2`,
        [tokenDigest, now.toISOString()],
      ));
    }));
  }

  /**
   * End one browser session of the account. The database also removes each
   * session and each code that it gave. The answer names the workspace
   * sessions, because a process can still remember them.
   */
  removeSession(tokenDigest: string): Promise<readonly WorkspaceSession[]> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen(function*() {
        // The lock stops a workspace that uses a code of this session now.
        yield* sql`SELECT token_digest FROM account_sessions
          WHERE token_digest = ${tokenDigest} FOR UPDATE`;
        const rows = yield* sql.unsafe<object>(
          `SELECT installation_id AS "installationId", token_digest AS "tokenDigest"
           FROM application_sessions WHERE account_session_digest = $1`,
          [tokenDigest],
        );
        yield* sql`DELETE FROM account_sessions WHERE token_digest = ${tokenDigest}`;
        return z.array(workspaceSessionRowSchema).parse(rows);
      }));
    }));
  }

  /** Read the account and its session behind one session of a workspace. */
  findWorkspaceSession(
    session: WorkspaceSession,
    now: Date,
  ): Promise<AccountLoginSession | null> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return firstLogin(yield* sql.unsafe<object>(
        `SELECT ${accountColumns}, ${loginSessionColumns}
         FROM application_sessions AS entered
         JOIN account_sessions AS session
           ON session.token_digest = entered.account_session_digest
         JOIN accounts AS account ON account.id = session.account_id
         WHERE entered.installation_id = $1 AND entered.token_digest = $2
           AND session.expires_at > $3`,
        [session.installationId, session.tokenDigest, now.toISOString()],
      ));
    }));
  }

  /**
   * Read the workspaces that a person can enter: each one with an active member
   * of this address, and each one that still waits for this first owner.
   */
  listMemberships(account: Account): Promise<readonly AccountMembership[]> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql.unsafe<object>(
        `SELECT workspace.installation_id AS "installationId", workspace.name,
           workspace.title, member.role
         FROM installation_members AS member
         JOIN workspaces AS workspace
           ON workspace.installation_id = member.installation_id
         WHERE member.email = $1 AND member.status = 'active' AND workspace.status = $2
         UNION ALL
         SELECT workspace.installation_id, workspace.name, workspace.title, '${membershipRoles.owner}'
         FROM workspaces AS workspace
         WHERE workspace.owner_email = $1 AND workspace.status = $2
           AND NOT EXISTS (
             SELECT 1 FROM installation_members AS member
             WHERE member.installation_id = workspace.installation_id
           )
         ORDER BY title, name`,
        [account.email, workspaceStatuses.active],
      );
      return z.array(membershipRowSchema).parse(rows);
    }));
  }

  /** Keep one code that takes the person of this session into one workspace. */
  createEntryCode(code: {
    readonly accountSessionDigest: string;
    readonly codeChallenge: string;
    readonly codeDigest: string;
    readonly expiresAt: Date;
    readonly installationId: string;
    readonly now: Date;
  }): Promise<void> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`DELETE FROM workspace_entry_codes WHERE expires_at <= ${code.now.toISOString()}`;
      yield* sql`INSERT INTO workspace_entry_codes (
        code_digest, account_session_digest, installation_id, code_challenge, expires_at
      ) VALUES (
        ${code.codeDigest}, ${code.accountSessionDigest}, ${code.installationId},
        ${code.codeChallenge}, ${code.expiresAt.toISOString()}
      )`;
    }));
  }

  /**
   * Take one entry code. Each use removes it, also a use with a wrong
   * challenge, so nobody can try a second time.
   */
  takeEntryCode(code: {
    readonly codeChallenge: string;
    readonly codeDigest: string;
    readonly installationId: string;
    readonly now: Date;
  }): Promise<AccountLoginSession | null> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return firstLogin(yield* sql.unsafe<object>(
        `WITH taken AS (
           DELETE FROM workspace_entry_codes
           WHERE code_digest = $1 AND installation_id = $2
           RETURNING account_session_digest, code_challenge, expires_at
         )
         SELECT ${accountColumns}, ${loginSessionColumns} FROM taken
         JOIN account_sessions AS session
           ON session.token_digest = taken.account_session_digest
         JOIN accounts AS account ON account.id = session.account_id
         WHERE taken.code_challenge = $3 AND taken.expires_at > $4
           AND session.expires_at > $4`,
        [
          code.codeDigest,
          code.installationId,
          code.codeChallenge,
          code.now.toISOString(),
        ],
      ));
    }));
  }
}

function firstAccount(rows: readonly object[]): Account | null {
  return z.array(accountRowSchema).parse(rows)[0] ?? null;
}

function firstLogin(
  rows: readonly object[],
): AccountLoginSession | null {
  const row = z.array(loginSessionRowSchema).parse(rows)[0];
  if (row === undefined) return null;
  const {sessionExpiresAt, sessionTokenDigest, ...account} = row;
  return {
    account,
    loginSession: {expiresAt: sessionExpiresAt, tokenDigest: sessionTokenDigest},
  };
}
