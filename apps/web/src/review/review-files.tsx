import {DownloadIcon, FileTextIcon, SearchIcon} from "lucide-react";
import {Icon} from "@/components/icon";
import {useRef, useState} from "react";

import {api, type ArtifactVersion} from "@/api/client";
import {formatNumber, plural, t} from "@/language/language";
import {formatBytes} from "@/lib/presentation";

import {InspectorSection} from "./inspector-section.tsx";

interface ReviewDownload {
  readonly href: string;
  readonly label: string;
  readonly title: string;
}

export function reviewDownload(version: ArtifactVersion | null): ReviewDownload | null {
  if (version === null) return null;
  const {projectId, artifactId} = version.version;
  const entries = version.manifest.entries;
  const onlyEntry = entries.length === 1 ? entries[0] : undefined;
  if (onlyEntry !== undefined) {
    return {
      href: api.versionFileUrl(
        projectId,
        artifactId,
        version.version.id,
        onlyEntry.path,
      ),
      label: t("Download file"),
      title: t("Download {name}", {name: onlyEntry.path}),
    };
  }
  return {
    href: api.versionArchiveUrl(projectId, artifactId, version.version.id),
    label: t("Download version"),
    title: t("Download {count} files as a ZIP", {count: formatNumber(entries.length)}),
  };
}

export function ReviewDownloadControl({
  className,
  download,
}: {
  readonly className: string;
  readonly download: ReviewDownload | null;
}) {
  if (download === null) {
    return (
      <button aria-label={t("Download")} className={className} disabled type="button">
        <Icon icon={DownloadIcon} />
        <span className="as-button__label">{t("Download")}</span>
      </button>
    );
  }
  return (
    <a
      aria-label={download.label}
      className={className}
      download
      href={download.href}
      title={download.title}
    >
      <Icon icon={DownloadIcon} />
      <span className="as-button__label">{download.label}</span>
    </a>
  );
}

export function FilesInspector({
  onSelect, selectedPath, version,
}: {
  readonly onSelect: (path: string) => void;
  readonly selectedPath: string;
  readonly version: ArtifactVersion;
}) {
  const [search, setSearch] = useState("");
  const searchField = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const {entries, entryPath} = version.manifest;
  const {id, projectId, artifactId, number} = version.version;
  const selected = entries.find((entry) => entry.path === selectedPath);
  const query = search.trim().toLowerCase();
  const visible = query ? entries.filter(({path}) => path.toLowerCase().includes(query)) : entries;
  const clear = (): void => {
    setSearch("");
    searchField.current?.focus();
  };
  const download = reviewDownload(version);

  return (
    <InspectorSection anchor="files" count={entries.length} title={t("Files")}>
      <div className="as-files">
        <section aria-label={t("Selected file")} className="as-files__selected">
          <h3>{selected === undefined ? t("Missing file") : t("Viewing")} · v{number}</h3>
          <code>{selectedPath}</code>
          {selected === undefined ? null : (
            <p>
              {entryPath === selectedPath ? `${t("Entry file")} · ` : null}
              {selected.mediaType.split(";")[0]} · {formatBytes(selected.size)}
            </p>
          )}
          <div className="as-files__downloads">
            {selected === undefined ? null : (
              <a
                className="as-button as-button--secondary"
                download
                href={api.versionFileUrl(projectId, artifactId, id, selected.path)}
                title={t("Download {name}", {name: selected.path})}
              >
                <Icon icon={DownloadIcon} size={15} />
                {t("Download file")}
              </a>
            )}
            {download !== null && (entries.length > 1 || selected === undefined) ? (
              <a className="as-button" download href={download.href} title={download.title}>
                {entries.length > 1 ? t("Download version (ZIP)") : t("Download version")}
              </a>
            ) : null}
          </div>
        </section>
        {entries.length > 8 ? (
          <label className="as-files__search">
            <Icon icon={SearchIcon} size={16} />
            <input
              aria-label={t("Search file paths")}
              onChange={(event) => setSearch(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape" && search !== "") {
                  event.preventDefault();
                  event.stopPropagation();
                  clear();
                }
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  list.current?.querySelector("button")?.focus();
                }
              }}
              placeholder={t("Search file paths")}
              ref={searchField}
              type="search"
              value={search}
            />
          </label>
        ) : null}
        <div className="as-files__summary">
          <span role="status">
            {query ? t("{shown} of {total} files", {shown: formatNumber(visible.length), total: formatNumber(entries.length)}) : plural(entries.length, "{count} file", "{count} files")}
          </span>
          {query ? <button className="as-button" onClick={clear} type="button">{t("Clear search")}</button> : null}
        </div>
        {visible.length === 0 ? <p className="as-files__empty">{t("No paths match this search.")}</p> : null}
        <ol aria-label={t("Version files")} className="as-file-list" ref={list}>
          {visible.map((entry) => (
            <li key={entry.path}>
              <button
                aria-current={selectedPath === entry.path ? "true" : undefined}
                data-selected={selectedPath === entry.path}
                onClick={() => onSelect(entry.path)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                  event.preventDefault();
                  event.stopPropagation();
                  const buttons = Array.from(list.current?.querySelectorAll("button") ?? []);
                  const index = buttons.indexOf(event.currentTarget);
                  if (event.key === "ArrowUp" && index === 0) searchField.current?.focus();
                  else buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
                }}
                type="button"
              >
                <Icon icon={FileTextIcon} size={16} />
                <span className="as-file-list__identity">
                  <code>{entry.path}</code>
                  <small>
                    {entryPath === entry.path ? <strong>{t("Entry file")} ·{" "}</strong> : null}
                    {entry.mediaType.split(";")[0]}
                  </small>
                </span>
                <span className="as-file-list__size">{formatBytes(entry.size)}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </InspectorSection>
  );
}
