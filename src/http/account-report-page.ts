import type {ReportForm, ReportRefusal} from "../external-storage/public-link-reports.js";
import {
  maximumReportDetailsLength,
  type PublicLinkReportReason,
  publicLinkReportReasons,
} from "../core/public-link-report.js";
import {accountPage} from "./account-pages.js";
import {escapeHtml, textsForBrowser} from "./server-page.js";

interface ReportTexts {
  readonly details: string;
  readonly email: string;
  readonly emailHelp: string;
  readonly intro: string;
  readonly page: string;
  readonly problems: Readonly<Record<ReportRefusal, string>>;
  readonly reason: string;
  readonly reasons: Readonly<Record<PublicLinkReportReason, string>>;
  readonly received: string;
  readonly receivedTitle: string;
  readonly send: string;
  readonly tag: string;
  readonly title: string;
}

const english: ReportTexts = {
  details: "What is wrong?",
  email: "Your email (optional)",
  emailHelp: "Only the operator of this service sees your email.",
  intro: "The people who manage this workspace and the operator of this service read your report.",
  page: "Address of the page",
  problems: {
    details: "Write what is wrong, with a maximum of 2,000 characters.",
    email: "This email is not valid. Correct it or leave the field empty.",
    page: "This is not the address of a public page. Copy the complete address from the browser.",
  },
  reason: "Reason",
  reasons: {
    copyright: "It copies my work without permission",
    deception: "It deceives people (a false login)",
    other: "Another reason",
    personal_data: "It shows personal data",
  },
  received: "Thank you. You can close this page.",
  receivedTitle: "We have your report",
  send: "Send report",
  tag: "en",
  title: "Report a page",
};

const spanish: ReportTexts = {
  details: "¿Qué está mal?",
  email: "Tu correo electrónico (opcional)",
  emailHelp: "Solo el operador de este servicio ve tu correo electrónico.",
  intro: "Las personas que administran este workspace y el operador de este servicio leen tu denuncia.",
  page: "Dirección de la página",
  problems: {
    details: "Escribe qué está mal, con un máximo de 2.000 caracteres.",
    email: "Este correo electrónico no es válido. Corrígelo o deja el campo vacío.",
    page: "Esta no es la dirección de una página pública. Copia la dirección completa del navegador.",
  },
  reason: "Motivo",
  reasons: {
    copyright: "Copia mi obra sin permiso",
    deception: "Engaña a las personas (sesión falsa)",
    other: "Otro motivo",
    personal_data: "Muestra datos personales",
  },
  received: "Gracias. Puedes cerrar esta página.",
  receivedTitle: "Recibimos tu denuncia",
  send: "Enviar denuncia",
  tag: "es",
  title: "Denunciar una página",
};

const portuguese: ReportTexts = {
  details: "O que está errado?",
  email: "Seu e-mail (opcional)",
  emailHelp: "Só o operador deste serviço vê seu e-mail.",
  intro: "As pessoas que administram este workspace e o operador deste serviço leem sua denúncia.",
  page: "Endereço da página",
  problems: {
    details: "Escreva o que está errado, com no máximo 2.000 caracteres.",
    email: "Este e-mail não é válido. Corrija ou deixe o campo vazio.",
    page: "Este não é o endereço de uma página pública. Copie o endereço completo do navegador.",
  },
  reason: "Motivo",
  reasons: {
    copyright: "Copia meu trabalho sem permissão",
    deception: "Engana as pessoas (login falso)",
    other: "Outro motivo",
    personal_data: "Mostra dados pessoais",
  },
  received: "Obrigado. Você pode fechar esta página.",
  receivedTitle: "Recebemos sua denúncia",
  send: "Enviar denúncia",
  tag: "pt-BR",
  title: "Denunciar uma página",
};

const translations: ReadonlyMap<string, ReportTexts> = new Map([
  ["en", english],
  ["es", spanish],
  ["pt", portuguese],
]);

const reasonOrder = [
  publicLinkReportReasons.deception,
  publicLinkReportReasons.personalData,
  publicLinkReportReasons.copyright,
  publicLinkReportReasons.other,
];

/** The form of a report. It has no script and needs no account. */
export function accountReportPageHtml(
  form: Omit<ReportForm, "reason"> & {readonly reason: PublicLinkReportReason | null},
  refusal: ReportRefusal | null,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  return accountPage(texts, texts.title, [
    `<small>${texts.intro}</small>`,
    '<form action="/report" method="post">',
    refusal === null
      ? ""
      : `<p class="problem" data-problem="${refusal}" role="alert">${texts.problems[refusal]}</p>`,
    `<label for="page">${texts.page}</label>`,
    `<input autocapitalize="none" autocomplete="off" id="page" maxlength="2048" name="page" required spellcheck="false" value="${escapeHtml(form.page)}">`,
    `<label for="reason">${texts.reason}</label>`,
    '<select id="reason" name="reason" required>',
    // Without a selection, the browser asks for one.
    '<option value=""></option>',
    ...reasonOrder.map((reason) =>
      `<option${reason === form.reason ? " selected" : ""} value="${reason}">${texts.reasons[reason]}</option>`),
    "</select>",
    `<label for="details">${texts.details}</label>`,
    `<textarea id="details" maxlength="${maximumReportDetailsLength}" name="details" required rows="4">${escapeHtml(form.details)}</textarea>`,
    `<label for="email">${texts.email}</label>`,
    `<input aria-describedby="email-help" autocomplete="email" id="email" maxlength="320" name="email" type="email" value="${escapeHtml(form.email)}">`,
    `<small id="email-help">${texts.emailHelp}</small>`,
    `<button class="button" type="submit">${texts.send}</button>`,
    "</form>",
  ]);
}

/** The answer after a report. It names nothing about the page. */
export function accountReportReceivedPageHtml(
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  return accountPage(texts, texts.receivedTitle, [`<small>${texts.received}</small>`]);
}
