import type {Project} from "@/api/client";
import {searchable} from "@/lib/search";

import {projectName} from "./project-name.ts";

/** The projects that a person can choose, with the archived ones apart. */
interface ProjectLists {
  readonly active: readonly Project[];
  readonly archived: readonly Project[];
}

/** The projects whose name has the text, in the order of their names. */
export function arrangeProjects(projects: readonly Project[], search: string): ProjectLists {
  const term = searchable(search);
  const matching = projects
    .filter((project) => searchable(projectName(project)).includes(term))
    .toSorted((left, right) => projectName(left).localeCompare(projectName(right)));
  return {
    active: matching.filter(({archivedAt}) => archivedAt === null),
    archived: matching.filter(({archivedAt}) => archivedAt !== null),
  };
}
