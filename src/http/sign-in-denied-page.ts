import {
  escapeHtml,
  serverPageBrand,
  serverPageHtml,
  textsForBrowser,
} from "./server-page.js";

/** What the browser that just signed in may be told about a refused login. */
export interface SignInDeniedPage {
  /** Product explanation from the admission decision. */
  readonly message: string;
  /** The email the identity provider reported to this browser; untrusted. */
  readonly providerEmail: string;
  /** Sanitized application path the person was trying to reach. */
  readonly returnTo: string;
}

/** Query value `/auth/login` accepts to ask the provider for account choice. */
export const selectAccountPrompt = "select_account";

/** Response headers for the refused-login document; it loads nothing else. */
export const signInDeniedPageHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'",
  "Content-Type": "text/html; charset=utf-8",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
} as const satisfies Readonly<Record<string, string>>;

interface SignInDeniedTexts {
  readonly account: string;
  readonly action: string;
  readonly help: string;
  /** The translation of each explanation. English keeps the explanation. */
  readonly messages: ReadonlyMap<string, string>;
  readonly tag: string;
  readonly title: string;
}

const english: SignInDeniedTexts = {
  account: "Your sign-in provider signed you in as {email}.",
  action: "Sign in with a different account",
  help: "Ask an administrator to admit this account, or sign in with an account that has been admitted.",
  messages: new Map(),
  tag: "en",
  title: "This account is not admitted",
};

const translations: ReadonlyMap<string, SignInDeniedTexts> = new Map([
  ["en", english],
  ["es", {
    account: "Tu proveedor de inicio de sesión usó la cuenta {email}.",
    action: "Iniciar sesión con otra cuenta",
    help: "Pide a un administrador que admita esta cuenta, o inicia sesión con una cuenta admitida.",
    messages: new Map([
      ["The login provider did not assert this person's email address as verified, so they cannot be admitted.", "El proveedor de inicio de sesión no confirmó que el correo electrónico de esta persona está verificado, así que no se la puede admitir."],
      ["The login provider did not report this person's groups, so they cannot be admitted.", "El proveedor de inicio de sesión no informó los grupos de esta persona, así que no se la puede admitir."],
      ["The login provider did not verify the email address.", "El proveedor de inicio de sesión no verificó el correo electrónico."],
      ["This person has not been admitted to Artifact Lib.", "Esta persona no está admitida en Artifact Lib."],
      ["This person is not in a group admitted to Artifact Lib.", "Esta persona no está en un grupo admitido en Artifact Lib."],
    ]),
    tag: "es",
    title: "Esta cuenta no está admitida",
  }],
  ["pt", {
    account: "Seu provedor de entrada usou a conta {email}.",
    action: "Entrar com outra conta",
    help: "Peça a um administrador que admita esta conta, ou entre com uma conta admitida.",
    messages: new Map([
      ["The login provider did not assert this person's email address as verified, so they cannot be admitted.", "O provedor de entrada não confirmou que o e-mail desta pessoa está verificado, então ela não pode ser admitida."],
      ["The login provider did not report this person's groups, so they cannot be admitted.", "O provedor de entrada não informou os grupos desta pessoa, então ela não pode ser admitida."],
      ["The login provider did not verify the email address.", "O provedor de entrada não verificou o e-mail."],
      ["This person has not been admitted to Artifact Lib.", "Esta pessoa não está admitida no Artifact Lib."],
      ["This person is not in a group admitted to Artifact Lib.", "Esta pessoa não está em um grupo admitido no Artifact Lib."],
    ]),
    tag: "pt-BR",
    title: "Esta conta não está admitida",
  }],
]);

/**
 * Render the page a browser sees when its provider account is not admitted.
 * The account-switch link starts a fresh login that asks the provider to let
 * the person choose another account instead of reusing the current session.
 */
export function signInDeniedPageHtml(
  page: SignInDeniedPage,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  const email = `<strong data-provider-email>${escapeHtml(page.providerEmail)}</strong>`;
  const message = texts.messages.get(page.message) ?? page.message;
  const switchAccount = new URLSearchParams({
    prompt: selectAccountPrompt,
    returnTo: page.returnTo,
  });
  return serverPageHtml({
    content: [
      '<section aria-labelledby="sign-in-denied-title">',
      serverPageBrand,
      `<h1 id="sign-in-denied-title">${texts.title}</h1>`,
      `<small>${texts.account.replace("{email}", () => email)}</small>`,
      `<small>${escapeHtml(message)} ${texts.help}</small>`,
      `<a class="button" href="/auth/login?${escapeHtml(switchAccount.toString())}">${texts.action}</a>`,
      "</section>",
    ],
    tag: texts.tag,
    title: texts.title,
  });
}
