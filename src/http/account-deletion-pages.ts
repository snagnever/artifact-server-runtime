import type {OnlyOwnedWorkspace} from "../core/account-deletion.js";
import {accountPage, csrfField, withValues} from "./account-pages.js";
import {escapeHtml, textsForBrowser} from "./server-page.js";

interface DeletionTexts {
  readonly account: string;
  readonly accountKept: string;
  readonly accountRemoved: string;
  readonly cancel: string;
  readonly confirm: string;
  readonly deleted: string;
  readonly deletedTitle: string;
  readonly onlyOwner: string;
  readonly refused: string;
  readonly tag: string;
  readonly workspace: string;
  readonly workspaceCloses: string;
  /** What happens with the data after some days, soon, or by the operator. */
  readonly workspaceData: {
    readonly days: string;
    readonly kept: string;
    readonly soon: string;
  };
}

const english: DeletionTexts = {
  account: "Delete your account",
  accountKept: "Your other pages stay in their workspaces for the people who use them. Their public links close. Your name leaves your comments, but the text of the comments stays.",
  accountRemoved: "Your sign-in, your place in each workspace, your keys, and your private pages go now. Nobody can undo this.",
  cancel: "Cancel",
  confirm: "Write {text} to confirm",
  deleted: "You can close this page.",
  deletedTitle: "We deleted your account",
  onlyOwner: "You are the only owner of {workspaces}. Give the role of owner to another person, or delete the workspace first.",
  refused: "The text is not the same. Write it again.",
  tag: "en",
  workspace: "Delete workspace",
  workspaceCloses: "{workspace} closes now for each member, and its public pages stop working.",
  workspaceData: {
    days: "The server deletes its data after {days} days. Until then, the operator of this service can restore it.",
    kept: "The data stays until the operator of this service deletes it.",
    soon: "The server deletes its data in a few minutes. After that, nobody can restore it.",
  },
};

const spanish: DeletionTexts = {
  account: "Eliminar tu cuenta",
  accountKept: "Tus otras páginas se quedan en sus workspaces para las personas que las usan. Sus enlaces públicos se cierran. Tu nombre sale de tus comentarios, pero el texto de los comentarios se queda.",
  accountRemoved: "Tu inicio de sesión, tu lugar en cada workspace, tus claves y tus páginas privadas se eliminan ahora. Nadie puede deshacerlo.",
  cancel: "Cancelar",
  confirm: "Escribe {text} para confirmar",
  deleted: "Puedes cerrar esta página.",
  deletedTitle: "Eliminamos tu cuenta",
  onlyOwner: "Eres el único propietario de {workspaces}. Da el rol de propietario a otra persona o elimina primero el workspace.",
  refused: "El texto no es igual. Escríbelo de nuevo.",
  tag: "es",
  workspace: "Eliminar workspace",
  workspaceCloses: "{workspace} se cierra ahora para cada miembro, y sus páginas públicas dejan de funcionar.",
  workspaceData: {
    days: "El servidor elimina sus datos después de {days} días. Hasta entonces, el operador de este servicio puede restaurarlo.",
    kept: "Los datos se quedan hasta que el operador de este servicio los elimine.",
    soon: "El servidor elimina sus datos en unos minutos. Después, nadie puede restaurarlo.",
  },
};

const portuguese: DeletionTexts = {
  account: "Excluir sua conta",
  accountKept: "Suas outras páginas ficam nos workspaces para as pessoas que as usam. Os links públicos delas são fechados. Seu nome sai dos seus comentários, mas o texto dos comentários fica.",
  accountRemoved: "Seu login, seu lugar em cada workspace, suas chaves e suas páginas privadas são excluídos agora. Ninguém pode desfazer isso.",
  cancel: "Cancelar",
  confirm: "Escreva {text} para confirmar",
  deleted: "Você pode fechar esta página.",
  deletedTitle: "Excluímos sua conta",
  onlyOwner: "Você é o único dono de {workspaces}. Dê o papel de dono a outra pessoa ou exclua o workspace primeiro.",
  refused: "O texto não é igual. Escreva de novo.",
  tag: "pt-BR",
  workspace: "Excluir workspace",
  workspaceCloses: "{workspace} fecha agora para todos os membros, e as páginas públicas dele param de funcionar.",
  workspaceData: {
    days: "O servidor exclui os dados depois de {days} dias. Até lá, o operador deste serviço pode restaurar o workspace.",
    kept: "Os dados ficam até o operador deste serviço os excluir.",
    soon: "O servidor exclui os dados em alguns minutos. Depois disso, ninguém pode restaurar o workspace.",
  },
};

const translations: ReadonlyMap<string, DeletionTexts> = new Map([
  ["en", english],
  ["es", spanish],
  ["pt", portuguese],
]);

/** The state of the page that deletes one workspace. */
export interface WorkspaceDeletionPage {
  /** The path of the form. */
  readonly action: string;
  readonly csrfToken: string;
  /** The text that the owner writes to confirm. */
  readonly name: string;
  /** True after an owner wrote another text. */
  readonly refused: boolean;
  readonly retentionDays: number | null;
  readonly title: string;
}

/** The page on which an owner deletes a workspace. */
export function workspaceDeletionPageHtml(
  {action, csrfToken, name, refused, retentionDays, title}: WorkspaceDeletionPage,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  const {days, kept, soon} = texts.workspaceData;
  return accountPage(texts, texts.workspace, [
    `<p>${withValues(texts.workspaceCloses, {workspace: title})}</p>`,
    `<p>${
      retentionDays === null
        ? kept
        : retentionDays === 0
        ? soon
        : withValues(days, {days: String(retentionDays)})
    }</p>`,
    ...confirmationForm(texts, {
      action,
      button: texts.workspace,
      csrfToken,
      problem: refused ? {kind: "confirmation", text: texts.refused} : null,
      text: name,
    }),
  ]);
}

/** Why the server did not delete the account. */
export type AccountDeletionRefusal =
  | {readonly kind: "confirmation"}
  | {
    readonly kind: "only_owner";
    readonly workspaces: readonly OnlyOwnedWorkspace[];
  };

/** The page on which a person deletes the account. */
export function accountDeletionPageHtml(
  {action, csrfToken, email, refused}: {
    readonly action: string;
    readonly csrfToken: string;
    readonly email: string;
    readonly refused: AccountDeletionRefusal | null;
  },
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  const problem = refused === null ? null : {
    kind: refused.kind,
    text: refused.kind === "confirmation"
      ? texts.refused
      : withValues(texts.onlyOwner, {
        workspaces: refused.workspaces.map(({title}) => title).join(", "),
      }),
  };
  return accountPage(texts, texts.account, [
    `<p>${texts.accountRemoved}</p>`,
    `<p>${texts.accountKept}</p>`,
    ...confirmationForm(texts, {
      action,
      button: texts.account,
      csrfToken,
      problem,
      text: email,
    }),
  ]);
}

/** The page of a person whose account the server deleted. */
export function accountDeletedPageHtml(acceptLanguage: string | undefined): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  return accountPage(texts, texts.deletedTitle, [`<small>${texts.deleted}</small>`]);
}

function confirmationForm(texts: DeletionTexts, form: {
  readonly action: string;
  readonly button: string;
  readonly csrfToken: string;
  /** Safe HTML that says why the form came back. */
  readonly problem: {readonly kind: string; readonly text: string} | null;
  readonly text: string;
}): readonly string[] {
  return [
    `<form action="${escapeHtml(form.action)}" method="post">`,
    csrfField(form.csrfToken),
    form.problem === null
      ? ""
      : `<p class="problem" data-problem="${form.problem.kind}" role="alert">${form.problem.text}</p>`,
    `<label for="confirmation">${withValues(texts.confirm, {text: form.text})}</label>`,
    '<input autocapitalize="none" autocomplete="off" id="confirmation" maxlength="400" name="confirmation" required spellcheck="false">',
    `<button class="button danger" type="submit">${form.button}</button>`,
    `<a class="quiet" href="/">${texts.cancel}</a>`,
    "</form>",
  ];
}
