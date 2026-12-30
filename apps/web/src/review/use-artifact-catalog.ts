import {useCallback, useDeferredValue, useEffect, useEffectEvent, useRef, useState} from "react";

import type {ArtifactPlacement} from "@/api/library";
import {api, type ArtifactDetails, type ArtifactPage, type Principal} from "@/api/client";
import {useCommentPoll} from "@/components/comments/comment-poll";
import {t} from "@/language/language";

import {useProjectFolders} from "./use-project-folders.ts";

type CatalogCommentFilter = "all" | "with" | "without";
type CatalogSort = "comments" | "newest";
type CatalogItems = ArtifactPage["artifacts"];

/** How long a visible catalog waits before it reads its list again. */
const catalogPollIntervalMilliseconds = 15_000;

interface CatalogFailure {
  readonly error: Error;
  readonly cursor: string | null;
}

/** List state outlives a collapsed rail. Loading or filtering the catalog
 * never replaces a target already selected in the URL or the preview. */
export function useArtifactCatalog(
  projectId: string,
  details: ArtifactDetails | null,
  visible: boolean,
  viewer: Principal,
) {
  const [items, setItems] = useState<CatalogItems>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const searchQuery = useDeferredValue(query.trim());
  const [catalogCommentFilter, setCatalogCommentFilter] = useState<CatalogCommentFilter>("all");
  const [catalogTagFilters, setCatalogTagFilters] = useState<readonly string[]>([]);
  const [catalogKnownTags, setCatalogKnownTags] = useState<readonly string[]>([]);
  const [catalogSort, setCatalogSort] = useState<CatalogSort>("newest");
  const [catalogFolder, setCatalogFolder] = useState<string | null>(null);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const folders = useProjectFolders(projectId);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<CatalogFailure | null>(null);
  const catalogRequestGenerationRef = useRef(0);
  // A change that this browser made is newer than a list that was on its way.
  const editGenerationRef = useRef(0);
  const refreshingRef = useRef(false);
  const scrollTop = useRef(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const constrained = searchQuery !== "" || catalogCommentFilter !== "all" || catalogTagFilters.length > 0 ||
    catalogFolder !== null || pinnedOnly;
  useEffect(() => {
    if (details === null || details.artifact.tags.length === 0) return;
    setCatalogKnownTags((current) => [
      ...new Set([...current, ...details.artifact.tags]),
    ].toSorted());
  }, [details]);

  const editItems = useCallback((edit: (current: CatalogItems) => CatalogItems): void => {
    editGenerationRef.current += 1;
    setItems(edit);
  }, []);
  const learnTags = useCallback((listed: CatalogItems): void => {
    setCatalogKnownTags((current) => {
      const next = new Set([...current, ...listed.flatMap(({artifact}) => artifact.tags)]);
      return next.size === current.length ? current : [...next].toSorted();
    });
  }, []);

  const changeOpenComments = useCallback((artifactId: string, difference: number) => {
    editItems((current) => current.map((item) => item.artifact.id === artifactId
      ? {...item, commentCount: Math.max(0, item.commentCount + difference)}
      : item));
  }, [editItems]);

  const readPage = useCallback((cursor: string | null): Promise<ArtifactPage> =>
    api.artifacts(projectId, cursor, catalogTagFilters, searchQuery, {
      comments: catalogCommentFilter,
      folderId: catalogFolder,
      pinned: pinnedOnly,
      sort: catalogSort,
    }), [catalogCommentFilter, catalogFolder, catalogSort, catalogTagFilters, pinnedOnly, projectId, searchQuery]);

  const loadArtifacts = useCallback(async (cursor: string | null): Promise<void> => {
    if (projectId === "") {
      setListLoading(false);
      return;
    }
    const requestGeneration = ++catalogRequestGenerationRef.current;
    setListLoading(true);
    setListError(null);
    try {
      const page = await readPage(cursor);
      if (requestGeneration !== catalogRequestGenerationRef.current) return;
      learnTags(page.artifacts);
      setItems((current) => {
        if (cursor === null) return page.artifacts;
        // Sort keys (notably comment totals) can move between page requests.
        const combined = new Map(current.map((item) => [item.artifact.id, item]));
        for (const item of page.artifacts) combined.set(item.artifact.id, item);
        return [...combined.values()];
      });
      setNextCursor(page.nextCursor);
    } catch (caught) {
      if (requestGeneration === catalogRequestGenerationRef.current) {
        setListError({
          cursor,
          error: caught instanceof Error ? caught : new Error(t("Artifact list failed.")),
        });
      }
    } finally {
      if (requestGeneration === catalogRequestGenerationRef.current) {
        setListLoading(false);
      }
    }
  }, [learnTags, projectId, readPage]);

  useEffect(() => {
    setItems([]);
    setNextCursor(null);
    scrollTop.current = 0;
    void loadArtifacts(null);
    return () => {
      catalogRequestGenerationRef.current += 1;
    };
  }, [loadArtifacts]);

  /**
   * Read the loaded pages again without a loading state. Agents, the CLI and
   * other people publish while the catalog is open. A list that is older than
   * a load or a change of this browser is dropped, and the next poll reads it.
   */
  const refreshQuietly = async (): Promise<void> => {
    if (projectId === "" || listLoading || refreshingRef.current) return;
    const requestGeneration = catalogRequestGenerationRef.current;
    const editGeneration = editGenerationRef.current;
    // Agents and other people also change the folders that the list shows.
    void folders.reload();
    const fresh = new Map<string, CatalogItems[number]>();
    // A new artifact must not push the last row out of a complete list.
    const rowsToRead = nextCursor === null ? items.length + 1 : items.length;
    const readFrom = async (cursor: string | null): Promise<string | null> => {
      const page = await readPage(cursor);
      for (const item of page.artifacts) fresh.set(item.artifact.id, item);
      return page.nextCursor !== null && fresh.size < rowsToRead
        ? readFrom(page.nextCursor)
        : page.nextCursor;
    };
    let cursor: string | null;
    refreshingRef.current = true;
    try {
      cursor = await readFrom(null);
    } catch {
      // The list on screen stays readable, and the next poll tries again.
      return;
    } finally {
      refreshingRef.current = false;
    }
    if (
      requestGeneration !== catalogRequestGenerationRef.current
      || editGeneration !== editGenerationRef.current
    ) return;
    const listed = [...fresh.values()];
    learnTags(listed);
    // A failed page keeps its Retry button. Only a failed list is complete now.
    setListError((current) => current?.cursor === null ? null : current);
    setNextCursor(cursor);
    setItems((current) => JSON.stringify(current) === JSON.stringify(listed) ? current : listed);
  };
  useCommentPoll(refreshQuietly, visible, catalogPollIntervalMilliseconds);
  // A catalog that opens again shows what changed while it was closed.
  const refreshOnOpen = useEffectEvent(refreshQuietly);
  useEffect(() => {
    if (visible) void refreshOnOpen();
  }, [visible]);

  const clearFilters = useCallback((): void => {
    setCatalogCommentFilter("all");
    setCatalogTagFilters([]);
    setCatalogFolder(null);
    setPinnedOnly(false);
  }, []);
  const clearSearchAndFilters = useCallback((): void => {
    setQuery("");
    clearFilters();
  }, [clearFilters]);
  const changeProject = useCallback((): void => {
    setCatalogKnownTags([]);
    clearSearchAndFilters();
    setCatalogSort("newest");
  }, [clearSearchAndFilters]);
  /** Keep the search in another project. A folder belongs to one project. */
  const keepSearch = useCallback((): void => {
    setCatalogKnownTags([]);
    setCatalogFolder(null);
  }, []);
  const replaceArtifact = (artifact: ArtifactDetails["artifact"]): void => {
    editItems((current) => current.map((item) => item.artifact.id === artifact.id
      ? {...item, artifact}
      : item));
  };
  const renameArtifact = (id: string, name: string): void => {
    editItems((current) => current.map((item) => item.artifact.id === id
      ? {...item, artifact: {...item.artifact, name}}
      : item));
  };
  /** Show new folders and pins, and drop each row that left a filter. */
  const placementsChanged = (placements: readonly ArtifactPlacement[]): void => {
    const changed = new Map(placements.map((placement) => [placement.artifactId, placement]));
    editItems((current) => current.map((item) => {
      const placement = changed.get(item.artifact.id);
      return placement === undefined
        ? item
        : {...item, folderId: placement.folder?.id ?? null, pinned: placement.pinned};
    }));
    void folders.reload();
    if (catalogFolder !== null || pinnedOnly) void loadArtifacts(null);
  };
  const removeArtifact = (id: string): void => {
    editItems((current) => current.filter(({artifact}) => artifact.id !== id));
    void folders.reload();
    void loadArtifacts(null);
  };
  return {
    changeOpenComments,
    changeProject,
    clearFilters,
    clearSearchAndFilters,
    commentFilter: catalogCommentFilter,
    constrained,
    error: listError,
    folderFilter: catalogFolder,
    folders,
    items,
    keepSearch,
    knownTags: catalogKnownTags,
    loadMore: () => nextCursor === null || listLoading ? undefined : loadArtifacts(nextCursor),
    loading: listLoading,
    nextCursor,
    pinnedOnly,
    placementsChanged,
    query,
    removeArtifact,
    renameArtifact,
    replaceArtifact,
    retry: () => listError === null || listLoading ? undefined : loadArtifacts(listError.cursor),
    scrollTop,
    searchInput,
    setCommentFilter: setCatalogCommentFilter,
    setFolderFilter: setCatalogFolder,
    setPinnedOnly,
    setQuery,
    setSort: setCatalogSort,
    setTagFilters: setCatalogTagFilters,
    sort: catalogSort,
    tagFilters: catalogTagFilters,
    viewer,
  };
}

export type ArtifactCatalog = ReturnType<typeof useArtifactCatalog>;
