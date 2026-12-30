import {FolderIcon} from "lucide-react";
import {type ReactNode, useId, useState} from "react";

import {Icon} from "@/components/icon";
import {plural, t} from "@/language/language";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";

/** A longer list shows the rest after a click. */
const firstFolders = 8;

/** The folders of the project, before its artifacts. */
export function LibraryFolders({action, catalog, onOpen}: {
  readonly action: ReactNode;
  readonly catalog: ArtifactCatalog;
  readonly onOpen: (folderId: string) => void;
}) {
  const id = useId();
  const [all, setAll] = useState(false);
  const {items} = catalog.folders;
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={id} className="as-folders">
      <header>
        <h2 id={id}>{t("Folders")}</h2>
        {action}
      </header>
      <ul>
        {(all ? items : items.slice(0, firstFolders)).map((folder) => (
          <li key={folder.id}>
            <button className="as-folder" onClick={() => onOpen(folder.id)} title={folder.name} type="button">
              <Icon icon={FolderIcon} size={18} />
              <strong>{folder.name}</strong>
              <span aria-hidden="true">{folder.artifactCount}</span>
              <span className="as-visually-hidden">
                {plural(folder.artifactCount, "{count} artifact", "{count} artifacts")}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {all || items.length <= firstFolders ? null : (
        <button className="as-catalog__more" onClick={() => setAll(true)} type="button">
          {t("Show all folders ({count})", {count: items.length})}
        </button>
      )}
    </section>
  );
}
