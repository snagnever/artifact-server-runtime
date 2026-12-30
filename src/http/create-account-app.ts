import {type Context, Hono} from "hono";
import {bodyLimit} from "hono/body-limit";
import {deleteCookie, getCookie, setCookie} from "hono/cookie";
import {z} from "zod";

import {
  digestIdentitySecret,
  identitySecretsEqual,
} from "../application/installation-access.js";
import {type Account, accountHostName} from "../core/account.js";
import {workspaceOrigin} from "../core/workspace.js";
import type {AccountService} from "../external-storage/account-service.js";
import {
  type AccountHome,
  accountHomePageHtml,
  type AccountProblem,
  accountProblemPageHtml,
  accountSignInPageHtml,
} from "./account-pages.js";
import {selectAccountPrompt} from "./sign-in-denied-page.js";

export interface AccountAppDependencies {
  readonly accounts: AccountService;
  /** Tell the operator about a request that failed. */
  readonly reportFailure: (cause: unknown) => void;
  /** The parent origin of the workspaces, such as `https://example.com`. */
  readonly serviceOrigin: string;
  /** If each person with a verified address can create a workspace. */
  readonly signUp: boolean;
  /** The answer for a path that does not exist. */
  readonly unknownPath: () => Response;
  /** Use the new workspace in this process without a delay. */
  readonly workspaceCreated: (name: string) => void;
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
const workspaceFormSchema = z.object({
  name: z.string().max(200),
  title: z.string().max(400),
});
const csrfFormSchema = z.object({csrf: z.string().min(1).max(200)});
const loginHandshakeMaxAgeSeconds = 10 * 60;
const maximumFormBytes = 8 * 1_024;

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
    new Response(html, {headers: pageHeaders, status});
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
        workspaces: memberships.map(({name, role, title}) => ({
          origin: workspaceOrigin(serviceOrigin, name),
          role,
          title,
        })),
        workspaceSuffix: `.${serviceHost}`,
      }, context.req.header("accept-language")),
      refused === null ? 200 : 422,
    );
  };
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
  const formLimit = bodyLimit({
    maxSize: maximumFormBytes,
    onError: (context) => problem(context, "form_expired", 413),
  });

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
    dependencies.workspaceCreated(creation.workspace.name);
    const workspace = workspaceOrigin(serviceOrigin, creation.workspace.name);
    return redirect(context, `${workspace}/auth/login?returnTo=/`);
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

function redirect(context: Context, location: string): Response {
  context.header("Cache-Control", "private, no-store");
  context.header("Referrer-Policy", "no-referrer");
  return context.redirect(location, 303);
}

/** The token of the forms of one session. It does not reveal the session. */
function csrfTokenOf(sessionToken: string): string {
  return digestIdentitySecret(`account-form:${sessionToken}`);
}

/** The path to open after a login. Only two pages of this host can be it. */
function accountPath(value: string): string {
  return /^\/enter\?[A-Za-z0-9_=&%.-]*$/u.test(value) ? value : "/";
}
