import {t} from "@/language/language";
import {formatBytes} from "@/lib/presentation";
import {watchSettled} from "@/lib/settled";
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
  const save = button(t("Save file"), () => answer({result: null}));
  save.disabled = true;
  watchSettled(save, (settled) => {
    save.disabled = !settled;
  });
  section.append(
    title,
    details,
    save,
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
