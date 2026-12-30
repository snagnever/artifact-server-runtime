import type {ReactNode} from "react";

import type {ArtifactPage} from "@/api/client";
import {plural, t} from "@/language/language";
import {projectName} from "./project-name.ts";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";
import type {OtherProjects} from "./use-other-projects.ts";

type Item = ArtifactPage["artifacts"][number];

/** Continue the search of one project in the others. */
export function SearchEverywhere({catalog, others}: {
  readonly catalog: ArtifactCatalog;
  readonly others: OtherProjects;
}) {
  return (
    <button
      className="as-button as-search-everywhere"
      onClick={() => {
        others.start();
        // This button leaves, and the person can change the text.
        catalog.searchInput.current?.focus();
      }}
      type="button"
    >
      {t("Search in all projects")}
    </button>
  );
}

/** Show what the search finds in the other projects, under the name of each one. */
export function OtherProjectResults({onEnter, others, row}: {
  /** Continue the same search in one of the projects. */
  readonly onEnter: (projectId: string) => void;
  readonly others: OtherProjects;
  readonly row: (item: Item) => ReactNode;
}) {
  const {failed, loading, results, retry} = others;
  return (
    <>
      {results.map(({items, more, project}) => (
        <section aria-label={projectName(project)} className="as-catalog-period" key={project.id}>
          <h2>
            {project.archivedAt === null
              ? t("In the project {project}", {project: projectName(project)})
              : t("In the archived project {project}", {project: projectName(project)})}
          </h2>
          {items.map((item) => row(item))}
          {more ? (
            <button className="as-catalog__more" onClick={() => onEnter(project.id)} type="button">
              {t("Show all results of {project}", {project: projectName(project)})}
            </button>
          ) : null}
        </section>
      ))}
      <p className="as-catalog-pinned" role="status">
        {loading
          ? t("Searching the other projects…")
          : results.length === 0 && failed === 0 ? t("No results in the other projects.") : null}
      </p>
      {loading || failed === 0 ? null : (
        <div className="as-catalog-notice" role="alert">
          {plural(failed, "The search failed in {count} project.", "The search failed in {count} projects.")}
          <button className="as-catalog__more" onClick={retry} type="button">{t("Try again")}</button>
        </div>
      )}
    </>
  );
}
