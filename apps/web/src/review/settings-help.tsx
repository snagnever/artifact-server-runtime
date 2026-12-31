import {PageHeader} from "@/components/product";
import {type PlainMessage, t} from "@/language/language";

import {startAddress} from "./review-routes.ts";
import {ShortcutList, SingleKeyChoice, useSingleKeyPreference} from "./review-shortcuts.tsx";

const repository = "https://github.com/snagnever/artifactlib";

const links: readonly {
  readonly description: PlainMessage;
  readonly href: string;
  readonly name: PlainMessage;
}[] = [
  {description: "How to review, share, and connect", href: `${repository}/tree/main/docs`, name: "Guides"},
  {description: "The code of this server", href: repository, name: "Source code"},
  {
    description: "Artifact Server, the project that this server extends",
    href: "https://github.com/plannotator/artifact-server",
    name: "Original project",
  },
];

/** The keyboard shortcuts of Review, and the places with more information. */
export function HelpScreen() {
  const preference = useSingleKeyPreference();
  return (
    <div className="as-help">
      <PageHeader title={t("Help")} />
      <section aria-labelledby="help-links">
        <h2 id="help-links">{t("Learn more")}</h2>
        <ul className="as-help__links">
          <li>
            <a href={startAddress}>{t("First steps")}</a>
            <span>{t("Connect your AI, or open the example")}</span>
          </li>
          {links.map(({description, href, name}) => (
            <li key={href}>
              <a href={href} rel="noreferrer" target="_blank">{t(name)}</a>
              <span>{t(description)}</span>
            </li>
          ))}
          <li>
            <a href="/review/settings/licenses">{t("Open source licenses")}</a>
            <span>{t("The original project, the libraries, and the fonts of this server")}</span>
          </li>
        </ul>
      </section>
      <section aria-labelledby="help-shortcuts">
        <h2 id="help-shortcuts">{t("Keyboard shortcuts")}</h2>
        <div className="as-shortcut-list">
          <SingleKeyChoice {...preference} />
          <ShortcutList />
        </div>
      </section>
    </div>
  );
}
