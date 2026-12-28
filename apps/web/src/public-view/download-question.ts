import {t} from "@/language/language";
import {formatBytes} from "@/lib/presentation";
import type {ConfirmationAnswer} from "@/page-runtime/confirmations";
import type {OfferedDownload} from "@/page-runtime/downloads";

/** Ask a person without an account whether to save one file of the page. */
export function downloadQuestion(
  file: OfferedDownload,
  answer: (answer: ConfirmationAnswer) => void,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "download-question";
  section.setAttribute("aria-label", t("Confirmation"));
  const title = document.createElement("h2");
  title.textContent = t("Save a file from this page?");
  const details = document.createElement("p");
  const name = document.createElement("strong");
  name.textContent = file.name;
  details.append(name, ` ${file.mediaType}, ${formatBytes(file.content.size)}`);
  section.append(
    title,
    details,
    button(t("Save file"), () => answer({result: null})),
    button(t("Don’t save"), () => answer({code: "declined"})),
  );
  return section;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.textContent = label;
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}
