import {serverPageBrand, serverPageHtml, textsForBrowser} from "./server-page.js";
import {signInDeniedPageHeaders} from "./sign-in-denied-page.js";

/** Response headers of the page. It loads nothing else. */
export const tooManyRequestsPageHeaders = signInDeniedPageHeaders;

const english = {
  help: "Wait {seconds} seconds, and then load the page again.",
  tag: "en",
  title: "There were too many requests",
};

const translations: ReadonlyMap<string, typeof english> = new Map([
  ["en", english],
  ["es", {
    help: "Espera {seconds} segundos y luego vuelve a cargar la página.",
    tag: "es",
    title: "Hubo demasiadas solicitudes",
  }],
  ["pt", {
    help: "Espere {seconds} segundos e depois carregue a página de novo.",
    tag: "pt-BR",
    title: "Houve pedidos demais",
  }],
]);

/** The page that a browser shows when its address or person is above a limit. */
export function tooManyRequestsPageHtml(
  seconds: number,
  acceptLanguage: string | undefined,
): string {
  const texts = textsForBrowser(translations, english, acceptLanguage);
  return serverPageHtml({
    content: [
      '<section aria-labelledby="too-many-requests-title">',
      serverPageBrand,
      `<h1 id="too-many-requests-title">${texts.title}</h1>`,
      `<small>${texts.help.replace("{seconds}", String(seconds))}</small>`,
      "</section>",
    ],
    tag: texts.tag,
    title: texts.title,
  });
}
