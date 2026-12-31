import {Popover} from "@base-ui/react/popover";
import {CheckIcon, FunnelIcon, PinIcon, SearchIcon, XIcon} from "lucide-react";
import {Icon} from "@/components/icon";
import {type ReactNode, useId, useLayoutEffect, useRef} from "react";

import type {ArtifactDetails, ArtifactPage} from "@/api/client";
import {currentLocale, formatNumber, plural, t} from "@/language/language";
import {accessSettingLabel, errorText, formatTimestamp} from "@/lib/presentation";
import {AdvancedSection} from "./advanced-section.tsx";
import type {ArtifactPicture as PictureIcon} from "../../../../src/core/drawn-icon.js";
import {ArtifactPicture} from "./artifact-picture.tsx";
import {formatDay, groupByPeriod} from "./catalog-periods.ts";
import {LibraryFolders} from "./library-folders.tsx";
import {ArtifactThumbnail} from "./library-peek.tsx";
import {MoveNotice, SelectionBar} from "./library-selection.tsx";
import {type ListPicture, ListPictureChoice, useListPicture} from "./list-picture-choice.tsx";
import {restrictsToSelf} from "./artifact-ownership.ts";
import {OtherProjectResults, SearchEverywhere} from "./other-project-results.tsx";
import {projectName} from "./project-name.ts";
import {AccessIcon} from "./review-icons.tsx";
import {CatalogLibraryFilters} from "./review-library.tsx";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";
import type {LibrarySelection} from "./use-library-selection.ts";
import type {OtherProjects} from "./use-other-projects.ts";

export function CatalogBrowser({
  actions, call = null, catalog, details, folderAction = null, layout, onEnterProject, onOpenFolder, onPoint, onSelect, onReveal,
  others, selectedArtifactId, selection = null,
}: {
  /** The controls at the end of the last row, or after the search of the library. */
  readonly actions: ReactNode;
  /** What a person can do first, over the list. */
  readonly call?: ReactNode;
  readonly catalog: ArtifactCatalog;
  readonly details: ArtifactDetails | null;
  /** The control beside the title of the folders. */
  readonly folderAction?: ReactNode;
  /** The library fills the window. The panel is beside an open artifact. */
  readonly layout: "library" | "panel";
  /** Continue the search in another project. */
  readonly onEnterProject: (projectId: string) => void;
  readonly onOpenFolder: (folderId: string) => void;
  /** The pointer or the focus came to a row. */
  readonly onPoint?: (id: string) => void;
  readonly onSelect: (artifact: ArtifactDetails["artifact"]) => void;
  readonly onReveal: () => void;
  readonly others: OtherProjects;
  readonly selectedArtifactId: string | null;
  /** Null for a list without a selection, and for a person who moves no artifact. */
  readonly selection?: LibrarySelection | null;
}) {
  const {items, query, searchInput, setQuery, constrained, loading, nextCursor, error, scrollTop, viewer} = catalog;
  const openOutside = !constrained && details !== null && !items.some(({artifact}) => artifact.id === details.artifact.id);
  const list = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useListPicture();
  const nextFocus = useRef<number | null>(null);
  const pagination = useRef<HTMLButtonElement>(null);
  const periodId = useId();
  useLayoutEffect(() => {
    if (list.current !== null) list.current.scrollTop = scrollTop.current;
  }, [scrollTop]);
  useLayoutEffect(() => {
    if (loading || nextFocus.current === null) return;
    const first = nextFocus.current;
    nextFocus.current = null;
    if (error !== null) return;
    // When the last page consumes the button, keep keyboard users in the
    // results. Do not steal focus from somebody already back in the preview.
    if (document.activeElement !== document.body && document.activeElement !== pagination.current) return;
    const newRow = list.current?.querySelectorAll<HTMLButtonElement>("[data-result]").item(first);
    newRow?.focus({preventScroll: true});
    newRow?.scrollIntoView({block: "nearest"});
  }, [loading, error, items.length]);
  const more = nextCursor !== null;
  const selected = selection?.selected ?? null;
  const selecting = selected !== null;
  const selectButton = useRef<HTMLButtonElement>(null);
  const wasSelecting = useRef(selecting);
  useLayoutEffect(() => {
    if (wasSelecting.current === selecting) return;
    wasSelecting.current = selecting;
    // The control that had the focus is not there any more.
    const place = selecting
      ? list.current?.querySelector<HTMLElement>('[data-result][aria-current="true"], [data-result]')
      : selectButton.current;
    place?.focus({preventScroll: true});
  }, [selecting]);
  // Another project adds its results to those of this one.
  const everywhere = others.available && others.wanted && !selecting;
  const found = items.length + (everywhere ? others.results.reduce((total, project) => total + project.items.length, 0) : 0);
  const moreFound = more || (everywhere && others.results.some((project) => project.more));
  const firstLoad = loading && items.length === 0;
  const empty = !loading && error === null && items.length === 0;
  const reset = (): void => {
    catalog.clearSearchAndFilters();
    searchInput.current?.focus();
  };
  const emptyFolder = catalog.folderFilter !== null && query.trim() === "" && catalog.commentFilter === "all"
    && catalog.tagFilters.length === 0 && !catalog.pinnedOnly;
  const noResults = others.current === null || !others.available
    ? t("No results for “{query}”.", {query: query.trim()})
    : t("No results for “{query}” in the project {project}.", {project: projectName(others.current), query: query.trim()});
  const row = (
    {artifact, commentCount, description, folderId, icon, pinned}: ArtifactPage["artifacts"][number],
    dated: boolean,
  ) => (
    <CatalogRow
      artifact={artifact}
      commentCount={commentCount}
      chosen={selected?.has(artifact.id) ?? null}
      dated={dated}
      description={description}
      folder={catalog.folderFilter === null
        ? catalog.folders.items.find(({id}) => id === folderId)?.name ?? null
        : null}
      icon={icon}
      key={artifact.id}
      large={layout === "library"}
      onClick={() => {
        if (selection === null || selected === null) onSelect(artifact);
        else selection.toggle(artifact);
      }}
      onPoint={() => onPoint?.(artifact.id)}
      owned={restrictsToSelf(viewer, artifact)}
      picture={picture}
      pinned={pinned}
      selected={artifact.id === selectedArtifactId}
    />
  );
  return (
    <>
      <div className="as-catalog__tools">
        <div className="as-search-group">
          <div className="as-search">
            <Icon icon={SearchIcon} />
            <input
              aria-label={t("Search artifacts")}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.nativeEvent.isComposing || query === "") return;
                event.stopPropagation();
                event.preventDefault();
                setQuery("");
              }}
              placeholder={t("Search artifacts…")}
              ref={searchInput}
              type="search"
              value={query}
            />
            {query === "" ? null : (
              <button aria-label={t("Clear search")} onClick={() => {
                setQuery("");
                searchInput.current?.focus();
              }} type="button">
                <Icon icon={XIcon} />
              </button>
            )}
          </div>
          <CatalogFilters catalog={catalog} />
          <ListPictureChoice onChoose={setPicture} picture={picture} />
          {layout === "library" ? actions : null}
        </div>
        <ActiveCriteria catalog={catalog} />
      </div>
      <div
        className="as-catalog-results"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !selecting || event.defaultPrevented) return;
          event.preventDefault();
          event.stopPropagation();
          selection?.cancel();
        }}
      >
        <div
          className="as-catalog__list"
          onScroll={(event) => { scrollTop.current = event.currentTarget.scrollTop; }}
          ref={list}
        >
          {call}
          {firstLoad ? <InlineState description={t("Reading this project.")} title={t("Loading artifacts")} /> : null}
          {openOutside && !firstLoad ? (
            <>
              <p className="as-catalog-pinned">{t("Open outside loaded results")}</p>
              <CatalogRow
                artifact={details.artifact}
                commentCount={null}
                dated
                onClick={onReveal}
                owned={restrictsToSelf(viewer, details.artifact)}
                picture={picture}
                selected
              />
            </>
          ) : null}
          {constrained || firstLoad ? null : (
            <LibraryFolders action={folderAction} catalog={catalog} onOpen={onOpenFolder} />
          )}
          {empty && !openOutside ? (
            constrained ? everywhere ? <p className="as-catalog-pinned">{noResults}</p> : (
              <div className="as-catalog-empty">
                {emptyFolder ? (
                  <InlineState
                    description={t("Select artifacts in the list of all artifacts, and move them to this folder.")}
                    title={t("This folder is empty")}
                  />
                ) : (
                  <InlineState
                    description={query.trim() === "" ? t("No artifacts match these filters.") : noResults}
                    title={t("No matching artifacts")}
                  />
                )}
                {others.available ? <SearchEverywhere catalog={catalog} others={others} /> : null}
                <button className="as-button" onClick={reset} type="button">
                  {emptyFolder ? t("Show all artifacts") : t("Clear search and filters")}
                </button>
              </div>
            ) : (
              <InlineState description={t("Publish an artifact to see it here.")} title={t("No artifacts yet")} />
            )
          ) : null}
          {catalog.sort === "newest" && layout === "panel"
            ? groupByPeriod(items, ({artifact}) => artifact.createdAt).map((period) => (
              <section aria-labelledby={`${periodId}-${period.key}`} className="as-catalog-period" key={period.key}>
                <h2 id={`${periodId}-${period.key}`}>{period.name}</h2>
                {period.items.map((item) => row(item, false))}
              </section>
            ))
            : items.map((item) => row(item, true))}
          {items.length > 0 && others.available && !others.wanted && !selecting
            ? <SearchEverywhere catalog={catalog} others={others} />
            : null}
          {everywhere && !firstLoad ? (
            <OtherProjectResults onEnter={onEnterProject} others={others} row={(item) => row(item, true)} />
          ) : null}
        </div>
        <footer className="as-catalog-pagination">
          {selection === null ? null : (
            <MoveNotice
              onOpenFolder={(folderId) => {
                selection.dismissResult();
                onOpenFolder(folderId);
              }}
              selection={selection}
            />
          )}
          {selection === null || !selecting ? null : <SelectionBar catalog={catalog} selection={selection} />}
          {error === null ? null : (
            <p role="alert">
              <strong>{error.cursor === null ? t("Catalog unavailable") : t("Couldn’t load more")}</strong>
              {errorText(error.error)}
            </p>
          )}
          {/* The number of the selected artifacts has this place. */}
          <span className={selecting && !moreFound ? "as-visually-hidden" : undefined} role="status">
            {loading ? t("Loading…") : moreFound || error !== null
              ? t("{count} loaded", {count: formatNumber(found)})
              : plural(found, "{count} artifact", "{count} artifacts")}
            {!loading && error === null && !more ? <span className="as-visually-hidden"> · {t("End of results")}</span> : null}
          </span>
          {selection === null || selecting || items.length === 0 ? null : (
            <button className="as-catalog__more" onClick={selection.start} ref={selectButton} type="button">
              {t("Select artifacts")}
            </button>
          )}
          {!more && error === null ? null : (
            <button
              aria-disabled={loading}
              className="as-catalog__more"
              onClick={() => {
                if (loading) return;
                nextFocus.current = error?.cursor === null ? 0 : items.length;
                if (error === null) void catalog.loadMore();
                else void catalog.retry();
              }}
              ref={pagination}
              type="button"
            >
              {error === null ? t("Load more") : t("Retry")}
            </button>
          )}
          {layout === "panel" ? actions : null}
        </footer>
      </div>
    </>
  );
}

function ActiveCriteria({catalog}: {readonly catalog: ArtifactCatalog}) {
  const {commentFilter, folderFilter, folders, pinnedOnly, tagFilters, sort, searchInput} = catalog;
  const folder = folders.items.find(({id}) => id === folderFilter);
  const criteria = [
    ...folderFilter === null ? [] : [{
      label: t("Folder: {name}", {name: folder?.name ?? t("unknown")}),
      remove: () => catalog.setFolderFilter(null),
    }],
    ...pinnedOnly ? [{label: t("Pinned"), remove: () => catalog.setPinnedOnly(false)}] : [],
    ...commentFilter === "all" ? [] : [{
      label: commentFilter === "with" ? t("With comments") : t("No comments"),
      remove: () => catalog.setCommentFilter("all"),
    }],
    ...tagFilters.map((tag) => ({
      label: tag, tag: true,
      remove: () => catalog.setTagFilters(tagFilters.filter((item) => item !== tag)),
    })),
    ...sort === "newest" ? [] : [{label: t("Most comments"), remove: () => catalog.setSort("newest")}],
  ];
  if (criteria.length === 0) return null;
  return (
    <div aria-label={t("Active filters and sort")} className="as-catalog-criteria" role="group">
      {criteria.map((criterion) => {
        const label = "tag" in criterion ? t("tag {name}", {name: criterion.label}) : criterion.label;
        return (
          <button
            aria-label={t("Remove {name}", {name: label})}
            key={label}
            onClick={(event) => {
              const target = event.currentTarget.nextElementSibling ?? event.currentTarget.previousElementSibling;
              criterion.remove();
              if (target instanceof HTMLButtonElement) target.focus();
              else searchInput.current?.focus();
            }}
            type="button"
          >
            {criterion.label}
            <Icon icon={XIcon} size={12} />
          </button>
        );
      })}
    </div>
  );
}

function CatalogRow({
  artifact, chosen = null, commentCount, dated, description = null, folder = null, icon = null, large = false, onClick, onPoint, owned, picture, pinned = false, selected,
}: {
  readonly artifact: ArtifactDetails["artifact"];
  /** Whether the selection has the artifact. Null when a click opens it. */
  readonly chosen?: boolean | null;
  readonly commentCount: number | null;
  /** Whether the row shows its date, because no period above it does. */
  readonly dated: boolean;
  readonly description?: string | null;
  /** The name of the folder, when the list shows more than one. */
  readonly folder?: string | null;
  readonly icon?: PictureIcon | null;
  /** A row of the library has the name in large letters, with the facts under it. */
  readonly large?: boolean;
  readonly onClick: () => void;
  readonly onPoint?: () => void;
  readonly owned: boolean;
  readonly picture: ListPicture;
  readonly pinned?: boolean;
  readonly selected: boolean;
}) {
  const created = formatTimestamp(artifact.createdAt);
  const access = accessSettingLabel(artifact.accessSetting, owned);
  const discussionLabel = commentCount === null
    ? t("Comment total unavailable")
    : plural(commentCount, "{count} open comment across versions", "{count} open comments across versions");
  const folderLabel = folder === null ? null : t("Folder: {name}", {name: folder});
  return (
    <button
      aria-checked={chosen ?? undefined}
      aria-current={selected ? "true" : undefined}
      aria-label={[
        artifact.name, access, discussionLabel, folderLabel, pinned ? t("Pinned by you") : null,
      ].filter((part) => part !== null).join(" · ")}
      className="as-artifact-card"
      data-selected={selected}
      data-large={large}
      data-result={commentCount === null ? undefined : true}
      onClick={onClick}
      onFocus={onPoint}
      onPointerEnter={onPoint}
      role={chosen === null ? undefined : "checkbox"}
      title={[artifact.name, description, folderLabel, `${access} · ${created}`, commentCount === 0 ? null : discussionLabel].filter((line) => line !== null).join("\n")}
      type="button"
    >
      {chosen === null ? null : (
        <span className="as-row-check">{chosen ? <Icon icon={CheckIcon} size={16} /> : null}</span>
      )}
      {picture === "icon" ? <ArtifactPicture artifact={artifact} icon={icon} /> : <ArtifactThumbnail artifact={artifact} icon={icon} />}
      <strong>{artifact.name}</strong>
      {pinned ? (
        <span className="as-catalog-pin">
          <Icon icon={PinIcon} size={14} />
        </span>
      ) : null}
      {large || commentCount === 0 ? null : <span className="as-artifact-card__counts">{commentCount ?? "–"}</span>}
      {/* Most artifacts are for the project, so only the other two levels have an icon. */}
      {large ? (
        <span className="as-artifact-card__facts">
          <time dateTime={artifact.createdAt}>{formatDay(artifact.createdAt)}</time>
          {folder === null ? null : <span className="as-artifact-card__folder">{folder}</span>}
        </span>
      ) : null}
      {artifact.accessSetting === "account_required" ? null : <AccessIcon access={artifact.accessSetting} />}
      {dated && !large ? (
        <time dateTime={artifact.createdAt}>
          {new Date(artifact.createdAt).toLocaleDateString(currentLocale(), {day: "numeric", month: "short"})}
        </time>
      ) : null}
    </button>
  );
}

function CatalogFilters({catalog}: {readonly catalog: ArtifactCatalog}) {
  const {commentFilter, knownTags, tagFilters, setTagFilters, setCommentFilter, sort, setSort} = catalog;
  const activeFilterCount = Number(commentFilter !== "all") + tagFilters.length
    + Number(catalog.folderFilter !== null) + Number(catalog.pinnedOnly);
  const tags = [...new Set([...knownTags, ...tagFilters])].toSorted();
  const toggleTag = (tag: string): void => {
    setTagFilters(
      tagFilters.includes(tag)
        ? tagFilters.filter((selected) => selected !== tag)
        : [...tagFilters, tag].toSorted(),
    );
  };

  return (
    <Popover.Root>
      <Popover.Trigger
        render={(
          <button
            aria-label={activeFilterCount === 0
              ? t("Filter artifacts. No filters applied.")
              : t("Filter artifacts. {count} applied.", {count: activeFilterCount})}
            className="as-catalog-filter-trigger"
            title={t("Filter and sort artifacts")}
            type="button"
          />
        )}
      >
        <Icon icon={FunnelIcon} />
        {activeFilterCount === 0 ? null : (
          <span aria-hidden="true" className="as-catalog-filter-trigger__count">
            {activeFilterCount}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          align="end"
          className="as-catalog-filter-positioner"
          sideOffset={6}
        >
          <Popover.Popup aria-label={t("Filter artifacts")} className="as-catalog-filter-popover">
            <label className="as-catalog-sort">
              {t("Sort by")}
              <select
                aria-label={t("Sort artifacts")}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (value === "comments" || value === "newest") setSort(value);
                }}
                value={sort}
              >
                <option value="newest">{t("Newest first")}</option>
                <option value="comments">{t("Most comments")}</option>
              </select>
            </label>
            <CatalogLibraryFilters catalog={catalog} />
            {activeFilterCount === 0 ? null : (
              <div className="as-catalog-filter-popover__actions">
                <button
                  className="as-catalog-filter-popover__clear"
                  onClick={catalog.clearFilters}
                  type="button"
                >
                  {t("Clear filters")}
                </button>
              </div>
            )}
            <AdvancedSection inUse={commentFilter !== "all" || tagFilters.length > 0}>
              <fieldset>
                <legend>{t("Comments")}</legend>
                {([
                  ["all", t("All artifacts")],
                  ["with", t("With comments")],
                  ["without", t("No comments")],
                ] as const).map(([value, label]) => (
                  <label className="as-catalog-filter-option" data-selected={commentFilter === value} key={value}>
                    <input
                      checked={commentFilter === value}
                      name="catalog-comment-filter"
                      onChange={() => setCommentFilter(value)}
                      type="radio"
                      value={value}
                    />
                    <span>{label}</span>
                    {commentFilter === value ? (
                      <Icon icon={CheckIcon} />
                    ) : null}
                  </label>
                ))}
              </fieldset>
              <fieldset>
                <legend>{t("Tags · match any")}</legend>
                <button
                  aria-pressed={tagFilters.length === 0}
                  className="as-catalog-filter-option"
                  data-selected={tagFilters.length === 0}
                  onClick={() => setTagFilters([])}
                  type="button"
                >
                  <span>{t("Any tag")}</span>
                  {tagFilters.length === 0 ? (
                    <Icon icon={CheckIcon} />
                  ) : null}
                </button>
                {tags.length === 0 ? (
                  <p className="as-catalog-filter-popover__empty">{t("No tags in the loaded catalog.")}</p>
                ) : tags.map((tag) => (
                  <label className="as-catalog-filter-option" data-selected={tagFilters.includes(tag)} key={tag}>
                    <input
                      checked={tagFilters.includes(tag)}
                      name="catalog-tag-filter"
                      onChange={() => toggleTag(tag)}
                      type="checkbox"
                      value={tag}
                    />
                    <span>{tag}</span>
                    {tagFilters.includes(tag) ? (
                      <Icon icon={CheckIcon} />
                    ) : null}
                  </label>
                ))}
              </fieldset>
            </AdvancedSection>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function InlineState({
  description,
  title,
  tone = "neutral",
}: {
  readonly description: string;
  readonly title: string;
  readonly tone?: "error" | "neutral";
}) {
  return (
    <div className="as-inline-state" data-tone={tone} role="status">
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}
