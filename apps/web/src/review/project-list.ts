import type {Project} from "@/api/client";
import {searchable} from "@/lib/search";

/** The projects that a person can choose, with the archived ones apart. */
interface ProjectLists {
  readonly active: readonly Project[];
  readonly archived: readonly Project[];
}

/** The projects whose name has the text, in the order of their names. */
export function arrangeProjects(projects: readonly Project[], search: string): ProjectLists {
  const term = searchable(search);
  const matching = projects
    .filter(({name}) => searchable(name).includes(term))
    .toSorted((left, right) => left.name.localeCompare(right.name));
  return {
    active: matching.filter(({archivedAt}) => archivedAt === null),
    archived: matching.filter(({archivedAt}) => archivedAt !== null),
  };
}
