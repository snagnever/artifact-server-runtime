import {useCallback, useDeferredValue, useEffect, useEffectEvent, useRef, useState, type Dispatch, type SetStateAction} from "react";

import type {ArtifactPlacement} from "@/api/library";
import {api, type ArtifactDetails, type ArtifactPage} from "@/api/client";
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
  setSelectedArtifactId: Dispatch<SetStateAction<string | null>>,
  visible: boolean,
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

  const incrementCommentTotal = useCallback((artifactId: string) => {
    editItems((current) => current.map((item) => item.artifact.id === artifactId
      ? {...item, commentCount: item.commentCount + 1}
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
      if (cursor === null) {
        setSelectedArtifactId((current) => {
          return current ?? page.artifacts[0]?.artifact.id ?? null;
        });
      }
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
  }, [learnTags, projectId, readPage, setSelectedArtifactId]);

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
    if (items.length === 0) {
      setSelectedArtifactId((current) => current ?? listed[0]?.artifact.id ?? null);
    }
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
  const replaceArtifact = (artifact: ArtifactDetails["artifact"]): void => {
    editItems((current) => current.map((item) => item.artifact.id === artifact.id
      ? {...item, artifact}
      : item));
  };
  /** Show a new folder or pin, and drop the row if it left a filter. */
  const placementChanged = ({artifactId, folder, pinned}: ArtifactPlacement): void => {
    editItems((current) => current.map((item) => item.artifact.id === artifactId
      ? {...item, folderId: folder?.id ?? null, pinned}
      : item));
    void folders.reload();
    if (catalogFolder !== null || pinnedOnly) void loadArtifacts(null);
  };
  const removeArtifact = (id: string): void => {
    editItems((current) => current.filter(({artifact}) => artifact.id !== id));
    void loadArtifacts(null);
  };
  return {
    changeProject,
    clearFilters,
    clearSearchAndFilters,
    commentFilter: catalogCommentFilter,
    constrained,
    error: listError,
    folderFilter: catalogFolder,
    folders,
    incrementCommentTotal,
    items,
    knownTags: catalogKnownTags,
    loadMore: () => nextCursor === null || listLoading ? undefined : loadArtifacts(nextCursor),
    loading: listLoading,
    nextCursor,
    pinnedOnly,
    placementChanged,
    query,
    removeArtifact,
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
  };
}

export type ArtifactCatalog = ReturnType<typeof useArtifactCatalog>;
