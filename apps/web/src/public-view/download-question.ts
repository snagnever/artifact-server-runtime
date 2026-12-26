import {formatBytes} from "@/lib/presentation";
import type {OpenConfirmation} from "@/page-runtime/confirmations";

/** Ask a person without an account whether to save one file of the page. */
export function downloadQuestion(
  {answer, confirmation: {file}}: OpenConfirmation,
): HTMLElement {
  const section = document.createElement("section");
  section.className = "download-question";
  section.setAttribute("aria-label", "Confirmation");
  const title = document.createElement("h2");
  title.textContent = "Save a file from this page?";
  const details = document.createElement("p");
  const name = document.createElement("strong");
  name.textContent = file.name;
  details.append(name, ` ${file.mediaType}, ${formatBytes(file.content.size)}`);
  section.append(
    title,
    details,
    button("Save file", () => answer(true)),
    button("Don’t save", () => answer(false)),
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
