import type {Account} from "../core/account.js";
import type {MembershipRole} from "../core/identity.js";
import {
  escapeHtml,
  serverPageBrand,
  serverPageHtml,
  textsForBrowser,
} from "./server-page.js";
import {selectAccountPrompt} from "./sign-in-denied-page.js";

/** Why the form of a new workspace comes back to the person. */
export type WorkspaceFormProblem =
  | "invalid"
  | "limit"
  | "reserved"
  | "title"
  | "used";

/** Why the account host shows a page without the workspaces. */
export type AccountProblem =
  | "form_expired"
  | "invitation_ended"
  | "invitation_other_email"
  | "no_access"
  | "other_login"
  | "rejected"
  | "unavailable"
  | "unverified";

interface ProblemTexts {
  readonly text: string;
  readonly title: string;
}

interface AccountTexts {
  readonly address: string;
  readonly addressHelp: string;
  readonly create: string;
  readonly createTitle: string;
  readonly deleteAccount: string;
  readonly deleteWorkspace: string;
  readonly formProblems: Readonly<Record<WorkspaceFormProblem, string>>;
  readonly invitationAccept: string;
  readonly invitationSignIn: string;
  readonly invitationText: string;
  readonly invitationTitle: string;
  readonly name: string;
  readonly noWorkspace: string;
  readonly noWorkspaceClosed: string;
  readonly otherAccount: string;
  readonly problems: Readonly<Record<AccountProblem, ProblemTexts>>;
  readonly roles: Readonly<Record<MembershipRole, string>>;
  readonly signIn: string;
  readonly signInText: string;
  readonly signInTitle: string;
  readonly signedInAs: string;
  readonly signOut: string;
  readonly signUpText: string;
  readonly tag: string;
  readonly workspaces: string;
}

const english: AccountTexts = {
  address: "Address",
  addressHelp: "3 to 40 lowercase letters, digits, and hyphens. You cannot change the address later.",
  create: "Create workspace",
  createTitle: "Create a workspace",
  deleteAccount: "Delete account",
  deleteWorkspace: "Delete {workspace}",
  formProblems: {
    invalid: "This address is not valid. Use 3 to 40 lowercase letters, digits, and hyphens.",
    limit: "You already created the maximum number of workspaces.",
    reserved: "This address is reserved. Choose another one.",
    title: "Write a name with 1 to 60 characters.",
    used: "This address is already in use. Choose another one.",
  },
  invitationAccept: "Enter workspace",
  invitationSignIn: "Sign in with the email address that got the invitation.",
  invitationText: "{person} invited you to {workspace}. Your role: {role}.",
  invitationTitle: "You have an invitation",
  name: "Name",
  noWorkspace: "You do not belong to a workspace yet.",
  noWorkspaceClosed: "Ask an administrator of the workspace to add your email.",
  otherAccount: "Sign in with a different account",
  problems: {
    form_expired: {
      text: "The form is too old or it came from another page. Open your workspaces and try again.",
      title: "The form is not valid",
    },
    invitation_ended: {
      text: "It is old, used, or cancelled. Ask the person who invited you for a new one.",
      title: "This invitation is not valid",
    },
    invitation_other_email: {
      text: "You signed in as {email}. Sign in with the email address that got the invitation.",
      title: "This invitation is for another email",
    },
    no_access: {
      text: "You signed in as {email}. This address does not exist, or your email is not a member of it. Ask the person who sent you the link for an invitation.",
      title: "You cannot enter this workspace",
    },
    other_login: {
      text: "Another login already uses {email}. Sign in with that login.",
      title: "This email already has an account",
    },
    rejected: {
      text: "The sign-in took too long or started in another browser. Start it again.",
      title: "The sign-in did not complete",
    },
    unavailable: {
      text: "Try again in a moment.",
      title: "The sign-in is not available now",
    },
    unverified: {
      text: "Your sign-in provider did not confirm that {email} is verified. Verify the email at the provider and sign in again.",
      title: "Your email is not verified",
    },
  },
  roles: {administrator: "Admin", member: "Member", owner: "Owner"},
  signIn: "Sign in",
  signInText: "Sign in to see your workspaces.",
  signInTitle: "Sign in to Artifact Lib",
  signedInAs: "You signed in as {email}.",
  signOut: "Sign out",
  signUpText: "Sign in to see your workspaces or to create one.",
  tag: "en",
  workspaces: "Your workspaces",
};

const spanish: AccountTexts = {
  address: "Dirección",
  addressHelp: "De 3 a 40 letras minúsculas, números y guiones. No podrás cambiar la dirección después.",
  create: "Crear workspace",
  createTitle: "Crear un workspace",
  deleteAccount: "Eliminar cuenta",
  deleteWorkspace: "Eliminar {workspace}",
  formProblems: {
    invalid: "Esta dirección no es válida. Usa de 3 a 40 letras minúsculas, números y guiones.",
    limit: "Ya creaste el número máximo de workspaces.",
    reserved: "Esta dirección está reservada. Elige otra.",
    title: "Escribe un nombre de 1 a 60 caracteres.",
    used: "Esta dirección ya está en uso. Elige otra.",
  },
  invitationAccept: "Entrar en el workspace",
  invitationSignIn: "Inicia sesión con el correo electrónico que recibió la invitación.",
  invitationText: "{person} te invitó a {workspace}. Tu rol: {role}.",
  invitationTitle: "Tienes una invitación",
  name: "Nombre",
  noWorkspace: "Todavía no perteneces a ningún workspace.",
  noWorkspaceClosed: "Pide a un administrador del workspace que agregue tu correo electrónico.",
  otherAccount: "Iniciar sesión con otra cuenta",
  problems: {
    form_expired: {
      text: "El formulario es antiguo o llegó desde otra página. Abre tus workspaces e intenta de nuevo.",
      title: "El formulario no es válido",
    },
    invitation_ended: {
      text: "Venció, ya se usó o se canceló. Pide una nueva a la persona que te invitó.",
      title: "Esta invitación no es válida",
    },
    invitation_other_email: {
      text: "Iniciaste sesión como {email}. Inicia sesión con el correo electrónico que recibió la invitación.",
      title: "Esta invitación es para otro correo electrónico",
    },
    no_access: {
      text: "Iniciaste sesión como {email}. Esta dirección no existe, o tu correo electrónico no es miembro de ella. Pide una invitación a la persona que te envió el enlace.",
      title: "No puedes entrar en este workspace",
    },
    other_login: {
      text: "Otro inicio de sesión ya usa {email}. Inicia sesión con ese.",
      title: "Este correo electrónico ya tiene una cuenta",
    },
    rejected: {
      text: "El inicio de sesión tardó demasiado o empezó en otro navegador. Empieza de nuevo.",
      title: "El inicio de sesión no terminó",
    },
    unavailable: {
      text: "Intenta de nuevo en un momento.",
      title: "El inicio de sesión no está disponible ahora",
    },
    unverified: {
      text: "Tu proveedor de inicio de sesión no confirmó que {email} está verificado. Verifica el correo electrónico en el proveedor e inicia sesión de nuevo.",
      title: "Tu correo electrónico no está verificado",
    },
  },
  roles: {administrator: "Admin", member: "Miembro", owner: "Propietario"},
  signIn: "Iniciar sesión",
  signInText: "Inicia sesión para ver tus workspaces.",
  signInTitle: "Iniciar sesión en Artifact Lib",
  signedInAs: "Iniciaste sesión como {email}.",
  signOut: "Cerrar sesión",
  signUpText: "Inicia sesión para ver tus workspaces o para crear uno.",
  tag: "es",
  workspaces: "Tus workspaces",
};

const portuguese: AccountTexts = {
  address: "Endereço",
  addressHelp: "De 3 a 40 letras minúsculas, números e hifens. Não é possível mudar o endereço depois.",
  create: "Criar workspace",
  createTitle: "Criar um workspace",
  deleteAccount: "Excluir conta",
  deleteWorkspace: "Excluir {workspace}",
  formProblems: {
    invalid: "Este endereço não é válido. Use de 3 a 40 letras minúsculas, números e hifens.",
    limit: "Você já criou o número máximo de workspaces.",
    reserved: "Este endereço é reservado. Escolha outro.",
    title: "Escreva um nome de 1 a 60 caracteres.",
    used: "Este endereço já está em uso. Escolha outro.",
  },
  invitationAccept: "Entrar no workspace",
  invitationSignIn: "Entre com o e-mail que recebeu o convite.",
  invitationText: "{person} convidou você para {workspace}. Seu papel: {role}.",
  invitationTitle: "Você tem um convite",
  name: "Nome",
  noWorkspace: "Você ainda não participa de nenhum workspace.",
  noWorkspaceClosed: "Peça a um administrador do workspace que adicione seu e-mail.",
  otherAccount: "Entrar com outra conta",
  problems: {
    form_expired: {
      text: "O formulário é antigo ou veio de outra página. Abra seus workspaces e tente de novo.",
      title: "O formulário não é válido",
    },
    invitation_ended: {
      text: "Ele venceu, já foi usado ou foi cancelado. Peça um novo a quem convidou você.",
      title: "Este convite não é válido",
    },
    invitation_other_email: {
      text: "Você entrou como {email}. Entre com o e-mail que recebeu o convite.",
      title: "Este convite é para outro e-mail",
    },
    no_access: {
      text: "Você entrou como {email}. Este endereço não existe, ou seu e-mail não é membro dele. Peça um convite a quem enviou o link.",
      title: "Você não pode entrar neste workspace",
    },
    other_login: {
      text: "Outro login já usa {email}. Entre com esse login.",
      title: "Este e-mail já tem uma conta",
    },
    rejected: {
      text: "A entrada demorou demais ou começou em outro navegador. Comece de novo.",
      title: "A entrada não terminou",
    },
    unavailable: {
      text: "Tente de novo em um momento.",
      title: "A entrada não está disponível agora",
    },
    unverified: {
      text: "Seu provedor de entrada não confirmou que {email} está verificado. Verifique o e-mail no provedor e entre de novo.",
      title: "Seu e-mail não está verificado",
    },
  },
  roles: {administrator: "Admin", member: "Membro", owner: "Dono"},
  signIn: "Entrar",
  signInText: "Entre para ver seus workspaces.",
  signInTitle: "Entrar no Artifact Lib",
  signedInAs: "Você entrou como {email}.",
  signOut: "Sair",
  signUpText: "Entre para ver seus workspaces ou para criar um.",
  tag: "pt-BR",
  workspaces: "Seus workspaces",
};

const translations: ReadonlyMap<string, AccountTexts> = new Map([
  ["en", english],
  ["es", spanish],
  ["pt", portuguese],
]);

const accountStyles = [
  "h2{border-top:1px solid var(--border);font-size:1rem;margin:1.5rem 0 0;padding-top:1.5rem}",
  "ul{display:grid;gap:0.5rem;list-style:none;margin:0;padding:0}",
  "li a.remove{border:0;color:var(--subtle);font-size:0.78rem;padding:0.35rem 0.75rem 0;text-decoration:underline}",
  "li a:not(.remove){border:1px solid var(--border);border-radius:0.5rem;color:var(--text);display:block;overflow-wrap:anywhere;padding:0.6rem 0.75rem;text-decoration:none}",
  "li a:not(.remove):hover{border-color:var(--iris)}",
  "li span{color:var(--subtle);display:block;font-size:0.78rem;margin-top:0.15rem}",
  "label{display:block;font-size:0.82rem;font-weight:600;margin:0.9rem 0 0.3rem}",
  "input,select,textarea{background:var(--canvas);border:1px solid var(--border);border-radius:0.5rem;color:var(--text);font:inherit;font-size:0.9rem;min-width:0;padding:0.45rem 0.6rem;width:100%}",
  "a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--iris);outline-offset:2px}",
  "textarea{resize:vertical}",
  ".address{align-items:center;display:flex;gap:0.4rem}",
  ".address span{color:var(--subtle);font-size:0.82rem}",
  ".problem{border-left:3px solid var(--iris);font-size:0.82rem;line-height:1.5;margin:1rem 0 0;padding-left:0.6rem}",
  ".danger{background:#b3261e;color:#fff;margin-right:1rem}",
  "button{cursor:pointer;font-family:inherit}",
  "button.button{border:0}",
  ".quiet+.quiet{margin-left:1.25rem}",
  ".quiet{background:none;border:0;color:var(--iris);display:inline-block;font-size:0.82rem;margin-top:1.25rem;padding:0;text-decoration:underline}",
].join("");

/** The state of the page with the workspaces of one account. */
export interface AccountHome {
  readonly account: Account;
  readonly csrfToken: string;
  readonly deleteAccountUrl: string;
  /** What the person wrote in a form that the service refused. */
  readonly refused: {
    readonly name: string;
    readonly problem: WorkspaceFormProblem;
    readonly title: string;
  } | null;
  /** False hides the form, and the operator creates each workspace. */
  readonly signUp: boolean;
  readonly workspaces: readonly {
    /** The page that deletes it, for an owner. */
    readonly deleteUrl: string | null;
    readonly origin: string;
    readonly role: MembershipRole;
    readonly title: string;
  }[];
  /** The part of each address after the name, such as `.example.com`. */
  readonly workspaceSuffix: string;
}

/** The page of a person without a session. */
export function accountSignInPageHtml(
  signUp: boolean,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  return accountPage(texts, texts.signInTitle, [
    `<small>${signUp ? texts.signUpText : texts.signInText}</small>`,
    `<a class="button" href="/auth/login">${texts.signIn}</a>`,
  ]);
}

/** The page of an invitation for a person without a session. */
export function accountInvitationSignInPageHtml(
  /** The path that opens after the login. */
  returnTo: string,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  const query = new URLSearchParams({returnTo});
  return accountPage(texts, texts.invitationTitle, [
    `<small>${texts.invitationSignIn}</small>`,
    `<a class="button" href="/auth/login?${escapeHtml(query.toString())}">${texts.signIn}</a>`,
  ]);
}

/** What the page of an invitation shows to the invited person. */
export interface AccountInvitation {
  readonly account: Account;
  /** The path of the form that accepts the invitation. */
  readonly action: string;
  readonly csrfToken: string;
  readonly invitedBy: string;
  readonly role: MembershipRole;
  readonly title: string;
}

/** The invitation, with one button that accepts it. */
export function accountInvitationPageHtml(
  invitation: AccountInvitation,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  return accountPage(texts, texts.invitationTitle, [
    `<p>${withValues(texts.invitationText, {
      person: invitation.invitedBy,
      role: texts.roles[invitation.role],
      workspace: invitation.title,
    })}</p>`,
    `<small>${withEmail(texts.signedInAs, invitation.account.email)}</small>`,
    `<form action="${invitation.action}" method="post">`,
    csrfField(invitation.csrfToken),
    `<button class="button" type="submit">${texts.invitationAccept}</button>`,
    "</form>",
  ]);
}

/** The workspaces of the account, and the form of a new one. */
export function accountHomePageHtml(
  home: AccountHome,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  const none = home.signUp
    ? texts.noWorkspace
    : `${texts.noWorkspace} ${texts.noWorkspaceClosed}`;
  return accountPage(texts, texts.workspaces, [
    `<small>${withEmail(texts.signedInAs, home.account.email)}</small>`,
    home.workspaces.length === 0
      ? `<small>${none}</small>`
      : `<ul>${home.workspaces.map((workspace) => [
        `<li><a href="${escapeHtml(workspace.origin)}/auth/login?returnTo=/">`,
        `<strong>${escapeHtml(workspace.title)}</strong>`,
        `<span>${escapeHtml(new URL(workspace.origin).host)} · ${texts.roles[workspace.role]}</span>`,
        "</a>",
        workspace.deleteUrl === null
          ? ""
          : `<a class="remove" href="${escapeHtml(workspace.deleteUrl)}">${withValues(texts.deleteWorkspace, {workspace: workspace.title})}</a>`,
        "</li>",
      ].join("")).join("")}</ul>`,
    ...home.signUp ? workspaceForm(home, texts) : [],
    '<form action="/sign-out" method="post">',
    csrfField(home.csrfToken),
    `<button class="quiet" type="submit">${texts.signOut}</button>`,
    `<a class="quiet" href="${home.deleteAccountUrl}">${texts.deleteAccount}</a>`,
    "</form>",
  ]);
}

/** One page that says why the person cannot continue, and what to do. */
export function accountProblemPageHtml(
  problem: AccountProblem,
  email: string,
  /** The path that opens after the login with another account. */
  returnTo: string,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  const {text, title} = texts.problems[problem];
  const query = new URLSearchParams({prompt: selectAccountPrompt, returnTo});
  return accountPage(texts, title, [
    `<small>${withEmail(text, email)}</small>`,
    problem === "no_access" || problem === "other_login" || problem === "unverified" ||
        problem === "invitation_other_email"
      ? `<a class="button" href="/auth/login?${escapeHtml(query.toString())}">${texts.otherAccount}</a> `
      : "",
    problem === "other_login" || problem === "unverified"
      ? ""
      : `<p><a class="quiet" href="/">${texts.workspaces}</a></p>`,
  ]);
}

function workspaceForm(home: AccountHome, texts: AccountTexts): readonly string[] {
  const {refused} = home;
  return [
    `<h2>${texts.createTitle}</h2>`,
    '<form action="/workspaces" method="post">',
    csrfField(home.csrfToken),
    refused === null
      ? ""
      : `<p class="problem" data-problem="${refused.problem}" role="alert">${texts.formProblems[refused.problem]}</p>`,
    `<label for="title">${texts.name}</label>`,
    `<input autocomplete="organization" id="title" maxlength="60" name="title" required value="${escapeHtml(refused?.title ?? "")}">`,
    `<label for="name">${texts.address}</label>`,
    '<div class="address">',
    `<input aria-describedby="address-help" autocapitalize="none" autocomplete="off" id="name" maxlength="40" minlength="3" name="name" required spellcheck="false" value="${escapeHtml(refused?.name ?? "")}">`,
    `<span>${escapeHtml(home.workspaceSuffix)}</span>`,
    "</div>",
    `<small id="address-help">${texts.addressHelp}</small>`,
    `<button class="button" type="submit">${texts.create}</button>`,
    "</form>",
  ];
}

/** One page of the account host. The content is safe HTML. */
export function accountPage(
  texts: Pick<AccountTexts, "tag">,
  title: string,
  content: readonly string[],
): string {
  return serverPageHtml({
    content: [
      '<section aria-labelledby="account-title">',
      serverPageBrand,
      `<h1 id="account-title">${title}</h1>`,
      ...content,
      "</section>",
    ],
    styles: accountStyles,
    tag: texts.tag,
    title,
  });
}

/** The hidden field with the token of the forms of one session. */
export function csrfField(token: string): string {
  return `<input name="csrf" type="hidden" value="${escapeHtml(token)}">`;
}

function withEmail(text: string, email: string): string {
  return withValues(text, {email});
}

/** Put each value in its place. A value never becomes a place or markup. */
export function withValues(
  text: string,
  values: Readonly<Record<string, string>>,
): string {
  return text.replaceAll(/\{(\w+)\}/gu, (place, name: string) => {
    const value = values[name];
    return value === undefined ? place : `<strong>${escapeHtml(value)}</strong>`;
  });
}
