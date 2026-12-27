import {PageHeader} from "@/components/product";
import {ShortcutList, SingleKeyChoice, useSingleKeyPreference} from "./review-shortcuts.tsx";

const repository = "https://github.com/snagnever/artifact-server-runtime";

const links = [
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
      <PageHeader title="Help" />
      <section aria-labelledby="help-links">
        <h2 id="help-links">Learn more</h2>
        <ul className="as-help__links">
          {links.map(({description, href, name}) => (
            <li key={href}>
              <a href={href} rel="noreferrer" target="_blank">{name}</a>
              <span>{description}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="help-shortcuts">
        <h2 id="help-shortcuts">Keyboard shortcuts in Review</h2>
        <div className="as-shortcut-list">
          <SingleKeyChoice {...preference} />
          <ShortcutList />
        </div>
      </section>
    </div>
  );
}
