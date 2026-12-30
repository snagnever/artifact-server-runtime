import {type Context, Hono} from "hono";
import {bodyLimit} from "hono/body-limit";
import {deleteCookie, getCookie, setCookie} from "hono/cookie";
import {z} from "zod";

import {
  digestIdentitySecret,
  identitySecretsEqual,
} from "../application/installation-access.js";
import {type Account, accountHostName} from "../core/account.js";
import type {Appearance} from "../core/appearance.js";
import {membershipRoles} from "../core/identity.js";
import {workspaceOrigin} from "../core/workspace.js";
import {publicLinkReportReasons} from "../core/public-link-report.js";
import type {AccountService} from "../external-storage/account-service.js";
import type {AccountMembership} from "../storage/postgres-account-repository.js";
import type {
  ReportForm,
  ReportRefusal,
} from "../external-storage/public-link-reports.js";
import {
  type AccountHome,
  accountHomePageHtml,
  accountInvitationPageHtml,
  accountInvitationSignInPageHtml,
  type AccountProblem,
  accountProblemPageHtml,
  accountSignInPageHtml,
} from "./account-pages.js";
import {withAppearance} from "./server-page.js";
import {
  accountReportPageHtml,
  accountReportReceivedPageHtml,
} from "./account-report-page.js";
import {
  accountDeletedPageHtml,
  type AccountDeletionRefusal,
  accountDeletionPageHtml,
  workspaceDeletionPageHtml,
} from "./account-deletion-pages.js";
import {selectAccountPrompt} from "./sign-in-denied-page.js";

export interface AccountAppDependencies {
  readonly accounts: AccountService;
  /** The look of the pages. */
  readonly appearance: Appearance;
  /** How long the data of a deleted workspace stays. Null keeps it. */
  readonly deletedDataRetentionDays: number | null;
  /** Tell the operator about a request that failed. */
  readonly reportFailure: (cause: unknown) => void;
  /** The parent origin of the workspaces, such as `https://example.com`. */
  readonly serviceOrigin: string;
  /** If each person with a verified address can create a workspace. */
  readonly signUp: boolean;
  /** Keep the report of a visitor, or tell what is wrong in the form. */
  readonly submitReport: (form: ReportForm) => Promise<"received" | ReportRefusal>;
  /** The answer for a path that does not exist. */
  readonly unknownPath: () => Response;
  /** Use a new or removed workspace in this process without a delay. */
  readonly workspaceChanged: (name: string) => void;
}

const loginQuerySchema = z.object({
  prompt: z.literal(selectAccountPrompt).optional(),
  returnTo: z.string().max(1_024).default("/"),
});
const callbackQuerySchema = z.object({
  code: z.string().min(1).max(4_096),
  state: z.string().min(16).max(4_096),
});
const enterQuerySchema = z.object({
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  prompt: z.literal(selectAccountPrompt).optional(),
  state: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/u),
  workspace: z.string().min(1).max(63),
});
const invitationSecretSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const workspaceFormSchema = z.object({
  name: z.string().max(200),
  title: z.string().max(400),
});
const confirmationFormSchema = z.object({confirmation: z.string().max(400)});
const reportFormSchema = z.object({
  details: z.string().max(8_000),
  email: z.string().max(400).default(""),
  page: z.string().max(2_048),
  reason: z.enum([
    publicLinkReportReasons.copyright,
    publicLinkReportReasons.deception,
    publicLinkReportReasons.other,
    publicLinkReportReasons.personalData,
  ]),
});
const csrfFormSchema = z.object({csrf: z.string().min(1).max(200)});
const loginHandshakeMaxAgeSeconds = 10 * 60;
const invitationCookieMaxAgeSeconds = 60 * 60;
const maximumFormBytes = 8 * 1_024;
/** One character of the details can use nine bytes in a form. */
const maximumReportBytes = 32 * 1_024;

/** The page of one invitation. Its address has the secret only one time. */
export const invitationPath = "/invitation";

/** The page on which an owner deletes a workspace. */
export const workspaceDeletionPath = "/delete-workspace";

/** The page on which a person deletes the account. */
export const accountDeletionPath = "/delete-account";

/** The form with which a visitor reports a public page. */
export const reportPath = "/report";

/**
 * The pages of the account host: one login, the workspaces of the person, and
 * the sign-up. They use forms and no script.
 */
export function createAccountApp(dependencies: AccountAppDependencies): Hono {
  const {accounts, serviceOrigin, signUp} = dependencies;
  const origin = workspaceOrigin(serviceOrigin, accountHostName);
  const secure = new URL(origin).protocol === "https:";
  const cookiePrefix = secure ? "__Host-" : "";
  const cookies = {
    handshake: `${cookiePrefix}artifact_account_login`,
    invitation: `${cookiePrefix}artifact_invitation`,
    session: `${cookiePrefix}artifact_account`,
  };
  const {host: serviceHost, protocol} = new URL(serviceOrigin);
  const pageHeaders = {
    "Cache-Control": "private, no-store",
    // A form goes on to the new workspace, so the policy names each of them.
    "Content-Security-Policy":
      `default-src 'none'; base-uri 'none'; form-action 'self' ${protocol}//*.${serviceHost}; frame-ancestors 'none'; style-src 'unsafe-inline'`,
    "Content-Type": "text/html; charset=utf-8",
    // With `no-referrer` a browser sends no origin with a form.
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  };
  const page = (html: string, status = 200): Response =>
    new Response(withAppearance(html, dependencies.appearance), {headers: pageHeaders, status});
  const problem = (
    context: Context,
    kind: AccountProblem,
    status: number,
    details: {readonly email?: string; readonly returnTo?: string} = {},
  ): Response => page(
    accountProblemPageHtml(
      kind,
      details.email ?? "",
      details.returnTo ?? "/",
      context.req.header("accept-language"),
    ),
    status,
  );
  const cookieOptions = {
    httpOnly: true,
    path: "/",
    sameSite: "Lax",
    secure,
  } as const;

  /** Remove one cookie with a page, because a page is not an answer of the context. */
  const withoutCookie = (
    context: Context,
    name: string,
    response: Response,
  ): Response => {
    deleteCookie(context, name, {path: "/", secure});
    for (const cookie of context.res.headers.getSetCookie()) {
      response.headers.append("Set-Cookie", cookie);
    }
    return response;
  };

  const sessionOf = async (context: Context): Promise<{
    readonly account: Account;
    readonly token: string;
  } | null> => {
    const token = getCookie(context, cookies.session) ?? null;
    const account = await accounts.authenticate(token);
    return account === null || token === null ? null : {account, token};
  };
  const startLogin = async (
    context: Context,
    returnTo: string,
    selectAccount: boolean,
  ): Promise<Response> => {
    const started = await accounts.startLogin(returnTo, selectAccount);
    setCookie(context, cookies.handshake, started.handshake, {
      ...cookieOptions,
      maxAge: loginHandshakeMaxAgeSeconds,
    });
    return redirect(context, started.authorizationUrl);
  };
  const home = async (
    context: Context,
    session: {readonly account: Account; readonly token: string},
    refused: AccountHome["refused"],
  ): Promise<Response> => {
    const memberships = await accounts.memberships(session.account);
    return page(
      accountHomePageHtml({
        account: session.account,
        csrfToken: csrfTokenOf(session.token),
        refused,
        signUp,
        deleteAccountUrl: accountDeletionPath,
        workspaces: memberships.map(({name, role, title}) => ({
          deleteUrl: role === membershipRoles.owner
            ? `${workspaceDeletionPath}?${new URLSearchParams({name}).toString()}`
            : null,
          origin: workspaceOrigin(serviceOrigin, name),
          role,
          title,
        })),
        workspaceSuffix: `.${serviceHost}`,
      }, context.req.header("accept-language")),
      refused === null ? 200 : 422,
    );
  };
  const workspaceDeletion = (
    context: Context,
    token: string,
    {name, title}: Pick<AccountMembership, "name" | "title">,
    refused: boolean,
  ): string => workspaceDeletionPageHtml({
    action: `${workspaceDeletionPath}?${new URLSearchParams({name}).toString()}`,
    csrfToken: csrfTokenOf(token),
    name,
    refused,
    retentionDays: dependencies.deletedDataRetentionDays,
    title,
  }, context.req.header("accept-language"));
  const accountDeletion = (
    context: Context,
    {account, token}: {readonly account: Account; readonly token: string},
    refused: AccountDeletionRefusal | null,
  ): string => accountDeletionPageHtml({
    action: accountDeletionPath,
    csrfToken: csrfTokenOf(token),
    email: account.email,
    refused,
  }, context.req.header("accept-language"));
  /**
   * Accept a form only from a page of this host. The workspaces are on the same
   * site, so the cookie rules of the browser do not stop their pages.
   */
  const readForm = async (context: Context, token: string) => {
    if (context.req.header("origin") !== origin) return null;
    const body = await context.req.parseBody();
    const csrf = csrfFormSchema.safeParse(body);
    return csrf.success && identitySecretsEqual(csrf.data.csrf, csrfTokenOf(token))
      ? body
      : null;
  };

  const app = new Hono();
  app.notFound(() => dependencies.unknownPath());
  app.onError((cause, context) => {
    dependencies.reportFailure(cause);
    return problem(context, "unavailable", 503);
  });
  const limitForm = (maxSize: number) => bodyLimit({
    maxSize,
    onError: (context) => problem(context, "form_expired", 413),
  });
  const formLimit = limitForm(maximumFormBytes);

  app.get("/", async (context) => {
    const session = await sessionOf(context);
    return session === null
      ? page(accountSignInPageHtml(signUp, context.req.header("accept-language")))
      : home(context, session, null);
  });

  app.get("/auth/login", (context) => {
    const query = loginQuerySchema.safeParse(context.req.query());
    return startLogin(
      context,
      query.success ? accountPath(query.data.returnTo) : "/",
      query.data?.prompt === selectAccountPrompt,
    );
  });

  app.get("/auth/callback", async (context) => {
    const query = callbackQuerySchema.safeParse(context.req.query());
    const handshake = getCookie(context, cookies.handshake) ?? null;
    if (!query.success) return problem(context, "rejected", 400);
    const login = await accounts.completeLogin({...query.data, handshake});
    if (login.kind === "rejected") return problem(context, "rejected", 400);
    if (login.kind !== "signed_in") {
      return problem(context, login.kind, 403, {email: login.email});
    }
    const previous = getCookie(context, cookies.session);
    if (previous !== undefined) await accounts.signOut(previous);
    deleteCookie(context, cookies.handshake, {path: "/", secure});
    setCookie(context, cookies.session, login.token, {
      ...cookieOptions,
      expires: login.expiresAt,
    });
    return redirect(context, login.returnTo);
  });

  app.get("/enter", async (context) => {
    const query = enterQuerySchema.safeParse(context.req.query());
    if (!query.success) return problem(context, "rejected", 400);
    const {code_challenge: codeChallenge, prompt, state, workspace} = query.data;
    // The way back has no prompt, so the person chooses the account one time.
    const returnTo = `/enter?${new URLSearchParams({
      workspace,
      state,
      code_challenge: codeChallenge,
    }).toString()}`;
    const session = await sessionOf(context);
    if (session === null || prompt !== undefined) {
      return startLogin(context, returnTo, prompt !== undefined);
    }
    const entry = await accounts.enter(session.account, {
      codeChallenge,
      token: session.token,
      workspaceName: workspace,
    });
    if (entry === null) {
      return problem(context, "no_access", 403, {
        email: session.account.email,
        returnTo,
      });
    }
    const callback = new URL(
      "/auth/callback",
      workspaceOrigin(serviceOrigin, entry.workspaceName),
    );
    callback.searchParams.set("code", entry.code);
    callback.searchParams.set("state", state);
    return redirect(context, callback.toString());
  });

  app.post("/workspaces", formLimit, async (context) => {
    if (!signUp) return dependencies.unknownPath();
    const session = await sessionOf(context);
    if (session === null) return redirect(context, "/");
    const form = workspaceFormSchema.safeParse(await readForm(context, session.token));
    if (!form.success) return problem(context, "form_expired", 403);
    const name = form.data.name.trim().toLowerCase();
    const creation = await accounts.createWorkspace(session.account, {
      name,
      title: form.data.title,
    });
    if (creation.kind === "refused") {
      const {reason} = creation;
      if (reason === "not_found") return problem(context, "form_expired", 403);
      return home(context, session, {name, problem: reason, title: form.data.title});
    }
    dependencies.workspaceChanged(creation.workspace.name);
    const workspace = workspaceOrigin(serviceOrigin, creation.workspace.name);
    return redirect(context, `${workspace}/auth/login?returnTo=/`);
  });

  app.get(workspaceDeletionPath, async (context) => {
    const session = await sessionOf(context);
    if (session === null) return redirect(context, "/");
    const workspace = await accounts.findOwnedWorkspace(
      session.account,
      context.req.query("name") ?? "",
    );
    return workspace === null
      ? dependencies.unknownPath()
      : page(workspaceDeletion(context, session.token, workspace, false));
  });

  app.post(workspaceDeletionPath, formLimit, async (context) => {
    const session = await sessionOf(context);
    if (session === null) return redirect(context, "/");
    const form = confirmationFormSchema.safeParse(await readForm(context, session.token));
    if (!form.success) return problem(context, "form_expired", 403);
    const workspace = await accounts.findOwnedWorkspace(
      session.account,
      context.req.query("name") ?? "",
    );
    if (workspace === null) return dependencies.unknownPath();
    if (!confirms(form.data.confirmation, workspace.name)) {
      return page(workspaceDeletion(context, session.token, workspace, true), 422);
    }
    await accounts.removeWorkspace(session.account, workspace.name);
    dependencies.workspaceChanged(workspace.name);
    return redirect(context, "/");
  });

  app.get(accountDeletionPath, async (context) => {
    const session = await sessionOf(context);
    return session === null
      ? redirect(context, "/")
      : page(accountDeletion(context, session, null));
  });

  app.post(accountDeletionPath, formLimit, async (context) => {
    const session = await sessionOf(context);
    if (session === null) return redirect(context, "/");
    const form = confirmationFormSchema.safeParse(await readForm(context, session.token));
    if (!form.success) return problem(context, "form_expired", 403);
    if (!confirms(form.data.confirmation, session.account.email)) {
      return page(accountDeletion(context, session, {kind: "confirmation"}), 422);
    }
    const deletion = await accounts.deleteAccount(session.account);
    if (deletion.kind === "only_owner") {
      return page(accountDeletion(context, session, deletion), 409);
    }
    return withoutCookie(
      context,
      cookies.session,
      page(accountDeletedPageHtml(context.req.header("accept-language"))),
    );
  });

  /** Read the secret that this browser keeps while its person signs in. */
  const invitationSecretOf = (context: Context): string | null =>
    invitationSecretSchema.safeParse(getCookie(context, cookies.invitation)).data ?? null;
  const invitationEnded = (context: Context): Response => {
    return withoutCookie(
      context,
      cookies.invitation,
      problem(context, "invitation_ended", 404),
    );
  };

  app.get(invitationPath, async (context) => {
    const token = context.req.query("token");
    if (token !== undefined) {
      // The secret leaves the address, so the history, the provider, and the
      // stored login attempt do not get it.
      const secret = invitationSecretSchema.safeParse(token);
      if (!secret.success) return invitationEnded(context);
      setCookie(context, cookies.invitation, secret.data, {
        ...cookieOptions,
        maxAge: invitationCookieMaxAgeSeconds,
      });
      return redirect(context, invitationPath);
    }
    const secret = invitationSecretOf(context);
    if (secret === null) return invitationEnded(context);
    const session = await sessionOf(context);
    if (session === null) {
      return page(accountInvitationSignInPageHtml(
        invitationPath,
        context.req.header("accept-language"),
      ));
    }
    const offer = await accounts.findInvitation(secret);
    if (offer === null) return invitationEnded(context);
    if (offer.email !== session.account.email) {
      return problem(context, "invitation_other_email", 403, {
        email: session.account.email,
        returnTo: invitationPath,
      });
    }
    return page(accountInvitationPageHtml({
      account: session.account,
      action: invitationPath,
      csrfToken: csrfTokenOf(session.token),
      invitedBy: offer.invitedBy,
      role: offer.role,
      title: offer.workspaceTitle,
    }, context.req.header("accept-language")));
  });

  app.post(invitationPath, formLimit, async (context) => {
    const session = await sessionOf(context);
    if (session === null) return redirect(context, invitationPath);
    if (await readForm(context, session.token) === null) {
      return problem(context, "form_expired", 403);
    }
    const secret = invitationSecretOf(context);
    const joined = secret === null
      ? null
      : await accounts.acceptInvitation(session.account, secret);
    if (joined === null) return invitationEnded(context);
    deleteCookie(context, cookies.invitation, {path: "/", secure});
    const workspace = workspaceOrigin(serviceOrigin, joined.workspaceName);
    return redirect(context, `${workspace}/auth/login?returnTo=/`);
  });

  app.get(reportPath, (context) =>
    page(accountReportPageHtml({
      details: "",
      email: "",
      page: (context.req.query("page") ?? "").slice(0, 2_048),
      reason: null,
    }, null, context.req.header("accept-language"))));

  // The visitor has no session, so the form has no token. Another site can
  // still not send it, and the answer tells nothing about a private page.
  app.post(reportPath, limitForm(maximumReportBytes), async (context) => {
    const language = context.req.header("accept-language");
    const form = context.req.header("origin") === origin
      ? reportFormSchema.safeParse(await context.req.parseBody())
      : null;
    if (form === null || !form.success) return problem(context, "form_expired", 403);
    const result = await dependencies.submitReport(form.data);
    return result === "received"
      ? page(accountReportReceivedPageHtml(language))
      : page(accountReportPageHtml(form.data, result, language), 422);
  });

  app.post("/sign-out", formLimit, async (context) => {
    const session = await sessionOf(context);
    if (session === null) return redirect(context, "/");
    if (await readForm(context, session.token) === null) {
      return problem(context, "form_expired", 403);
    }
    await accounts.signOut(session.token);
    deleteCookie(context, cookies.session, {path: "/", secure});
    return redirect(context, "/");
  });

  return app;
}

/** Whether the person wrote the text that the page asked for. */
const confirms = (written: string, expected: string): boolean =>
  written.trim().toLowerCase() === expected;

function redirect(context: Context, location: string): Response {
  context.header("Cache-Control", "private, no-store");
  context.header("Referrer-Policy", "no-referrer");
  return context.redirect(location, 303);
}

/** The token of the forms of one session. It does not reveal the session. */
function csrfTokenOf(sessionToken: string): string {
  return digestIdentitySecret(`account-form:${sessionToken}`);
}

/** The path to open after a login. Only three pages of this host can be it. */
function accountPath(value: string): string {
  return value === invitationPath || /^\/enter\?[A-Za-z0-9_=&%.-]*$/u.test(value) ? value : "/";
}
