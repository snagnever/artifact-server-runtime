import {useCallback, useEffect, useMemo, useRef, useState} from "react";

import {api, type ArtifactPage, type Project} from "@/api/client";
import {arrangeProjects} from "./project-list.ts";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";

/** A pause in the typing before one search asks each project. */
const typingPauseMilliseconds = 250;
/** How many projects one search asks at the same time. */
const simultaneousProjects = 4;

interface ProjectResults {
  readonly items: ArtifactPage["artifacts"];
  /** The project has more results than this page. */
  readonly more: boolean;
  readonly project: Project;
}

interface Search {
  readonly failed: number;
  readonly loading: boolean;
  readonly results: readonly ProjectResults[];
}

const nothing: Search = {failed: 0, loading: false, results: []};

/**
 * Search the other projects of the person. The catalog searches one project, so
 * this asks each of the others with the same text and filters. A folder belongs
 * to one project, so its filter does not apply here.
 */
export function useOtherProjects(projects: readonly Project[], projectId: string, catalog: ArtifactCatalog) {
  const {commentFilter, pinnedOnly, sort, tagFilters} = catalog;
  const query = catalog.query.trim();
  const [wanted, setWanted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState<Search>(nothing);
  const others = useMemo(() => {
    const {active, archived} = arrangeProjects(projects, "");
    return [...active, ...archived].filter(({id}) => id !== projectId);
  }, [projectId, projects]);
  const generation = useRef(0);

  // The next search starts in one project again.
  if (wanted && query === "") setWanted(false);

  useEffect(() => {
    const current = ++generation.current;
    if (!wanted || query === "") {
      setSearch(nothing);
      return undefined;
    }
    setSearch((shown) => ({...shown, failed: 0, loading: true}));
    const found = new Map<string, ProjectResults>();
    const waiting = [...others];
    let failed = 0;
    const show = (loading: boolean): void => {
      if (current !== generation.current) return;
      const results = others.flatMap(({id}) => found.get(id) ?? []);
      setSearch({failed, loading, results});
    };
    const askNext = async (): Promise<void> => {
      const project = waiting.shift();
      if (project === undefined || current !== generation.current) return;
      try {
        const page = await api.artifacts(project.id, null, tagFilters, query, {
          comments: commentFilter, pinned: pinnedOnly, sort,
        });
        if (page.artifacts.length > 0) {
          found.set(project.id, {items: page.artifacts, more: page.nextCursor !== null, project});
        }
      } catch {
        failed += 1;
      }
      show(true);
      await askNext();
    };
    const timer = window.setTimeout(() => {
      void Promise.all(Array.from({length: simultaneousProjects}, askNext)).then(() => show(false));
    }, typingPauseMilliseconds);
    return () => {
      generation.current += 1;
      window.clearTimeout(timer);
    };
  }, [attempt, commentFilter, others, pinnedOnly, query, sort, tagFilters, wanted]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const start = useCallback(() => setWanted(true), []);
  return {
    ...search,
    /** Whether there is a text, and another project to search. */
    available: others.length > 0 && query !== "",
    current: projects.find(({id}) => id === projectId) ?? null,
    retry,
    start,
    wanted,
  };
}

export type OtherProjects = ReturnType<typeof useOtherProjects>;
