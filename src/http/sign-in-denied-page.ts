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

/**
 * Self-contained styles mirroring the application's sign-in gate (`.as-gate`
 * in apps/web/src/review/review.css) with its theme tokens resolved, so the
 * page matches the "Sign in required" gate without loading application assets.
 */
const pageStyles = [
  ":root{color-scheme:dark;--canvas:oklch(0.145 0.008 326);--text:oklch(0.985 0 0);--subtle:oklch(0.711 0.019 323.02);--border:oklch(1 0 0 / 10%);--iris:color-mix(in oklab,oklch(0.585 0.233 277.117) 70%,oklch(0.985 0 0));--action:oklch(0.398 0.195 277.366);--on-action:oklch(0.962 0.018 272.314)}",
  "@media (prefers-color-scheme:light){:root{color-scheme:light;--canvas:oklch(1 0 0);--text:oklch(0.145 0.008 326);--subtle:oklch(0.542 0.034 322.5);--border:oklch(0.922 0.005 325.62);--iris:oklch(0.511 0.262 276.966);--action:oklch(0.457 0.24 277.023);--on-action:oklch(0.962 0.018 272.314)}}",
  "*{box-sizing:border-box}",
  "body{margin:0;background:var(--canvas);color:var(--text);font-family:\"Atkinson Hyperlegible Next\",ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}",
  "main{align-items:center;display:flex;justify-content:center;min-height:100dvh;padding:1rem}",
  "section{background:var(--canvas);border:1px solid var(--border);max-width:28rem;padding:2rem;width:100%}",
  ".mark{align-items:center;background:var(--action);color:var(--on-action);display:flex;font-family:\"Atkinson Hyperlegible Mono\",ui-monospace,monospace;font-weight:600;height:2.5rem;justify-content:center;width:2.5rem}",
  ".eyebrow{color:var(--iris);font-family:\"Atkinson Hyperlegible Mono\",ui-monospace,monospace;font-size:0.7rem;letter-spacing:0.08em;margin:1.25rem 0 0;text-transform:uppercase}",
  "h1{font-size:1.4rem;margin:0.55rem 0 0}",
  "small{color:var(--subtle);display:block;font-size:0.82rem;line-height:1.5;margin:0.55rem 0 0}",
  "small:last-of-type{margin-bottom:1.25rem}",
  "strong{color:var(--text);font-weight:600;overflow-wrap:anywhere}",
  ".button{align-items:center;background:var(--action);color:var(--on-action);display:inline-flex;font-size:0.78rem;font-weight:600;justify-content:center;min-height:2.15rem;padding:0.35rem 0.7rem;text-decoration:none}",
  ".button:focus-visible{outline:2px solid var(--iris);outline-offset:2px}",
].join("");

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
      ["This person has not been admitted to the Artifact Server.", "Esta persona no está admitida en Artifact Server."],
      ["This person is not in a group admitted to the Artifact Server.", "Esta persona no está en un grupo admitido en Artifact Server."],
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
      ["This person has not been admitted to the Artifact Server.", "Esta pessoa não está admitida no Artifact Server."],
      ["This person is not in a group admitted to the Artifact Server.", "Esta pessoa não está em um grupo admitido no Artifact Server."],
    ]),
    tag: "pt-BR",
    title: "Esta conta não está admitida",
  }],
]);

/**
 * The first language of the browser that the page has, or English. Browsers
 * send their languages in the order that the person prefers.
 */
function textsFor(acceptLanguage: string | undefined): SignInDeniedTexts {
  for (const range of (acceptLanguage ?? "").split(",")) {
    const language = range.trim().split(/[-;]/u, 1)[0]?.toLowerCase() ?? "";
    const texts = translations.get(language);
    if (texts !== undefined) return texts;
  }
  return english;
}

/**
 * Render the page a browser sees when its provider account is not admitted.
 * The account-switch link starts a fresh login that asks the provider to let
 * the person choose another account instead of reusing the current session.
 */
export function signInDeniedPageHtml(
  page: SignInDeniedPage,
  acceptLanguage: string | undefined,
): string {
  const texts = textsFor(acceptLanguage);
  const email = `<strong data-provider-email>${escapeHtml(page.providerEmail)}</strong>`;
  const message = texts.messages.get(page.message) ?? page.message;
  const switchAccount = new URLSearchParams({
    prompt: selectAccountPrompt,
    returnTo: page.returnTo,
  });
  return [
    "<!doctype html>",
    `<html lang="${texts.tag}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${texts.title} · Artifact Server</title>`,
    `<style>${pageStyles}</style>`,
    "</head>",
    "<body>",
    "<main>",
    '<section aria-labelledby="sign-in-denied-title">',
    '<span aria-hidden="true" class="mark">A</span>',
    '<p class="eyebrow">Artifact Server</p>',
    `<h1 id="sign-in-denied-title">${texts.title}</h1>`,
    `<small>${texts.account.replace("{email}", () => email)}</small>`,
    `<small>${escapeHtml(message)} ${texts.help}</small>`,
    `<a class="button" href="/auth/login?${escapeHtml(switchAccount.toString())}">${texts.action}</a>`,
    "</section>",
    "</main>",
    "</body>",
    "</html>",
  ].join("");
}

function escapeHtml(value: string): string {
  return value.replace(/["&'<>]/gu, htmlEntity);
}

function htmlEntity(character: string): string {
  switch (character) {
    case '"':
      return "&quot;";
    case "&":
      return "&amp;";
    case "'":
      return "&#39;";
    case "<":
      return "&lt;";
    default:
      return "&gt;";
  }
}
