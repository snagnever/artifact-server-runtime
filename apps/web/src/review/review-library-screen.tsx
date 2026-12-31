import {type ReactNode, type RefObject, useState} from "react";

import type {ArtifactDetails} from "@/api/client";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";
import {t} from "@/language/language";
import {CatalogBrowser} from "./review-catalog.tsx";
import {ManageFoldersDialog} from "./review-library.tsx";
import {LibraryPeek} from "./library-peek.tsx";
import {useLibrarySelection} from "./use-library-selection.ts";
import type {OtherProjects} from "./use-other-projects.ts";
import {useWideLibrary} from "./use-wide-library.ts";

/** The start of Review: each artifact in large letters, and the page of one of them beside the list. */
export function ReviewLibraryScreen({
  actions, brand, call, canManage, catalog, lastOpenedId, onEnterProject, onOpen, onOpenFolder, others, projectId, screenRef,
}: {
  readonly actions: ReactNode;
  /** The mark, and the name of the product or the choice of the project. */
  readonly brand: ReactNode;
  /** What a person can do first, over the list. */
  readonly call: ReactNode;
  /** Whether the person changes the folders of this project. */
  readonly canManage: boolean;
  readonly catalog: ArtifactCatalog;
  /** The artifact that the person came back from. */
  readonly lastOpenedId: string | null;
  readonly onEnterProject: (projectId: string) => void;
  readonly onOpen: (artifact: ArtifactDetails["artifact"]) => void;
  readonly onOpenFolder: (folderId: string) => void;
  readonly others: OtherProjects;
  readonly projectId: string;
  readonly screenRef: RefObject<HTMLElement | null>;
}) {
  const [pointedId, setPointedId] = useState(lastOpenedId);
  const wide = useWideLibrary();
  const selection = useLibrarySelection(projectId, catalog);
  const listed = [...catalog.items, ...others.results.flatMap(({items}) => items)];
  const shown = listed.find(({artifact}) => artifact.id === pointedId) ?? listed[0];
  return (
    <main className="as-home" ref={screenRef}>
      <section aria-label={t("Artifact catalog")} className="as-home__list">
        <header className="as-home__brand">{brand}</header>
        <CatalogBrowser
          actions={actions}
          call={call}
          catalog={catalog}
          details={null}
          folderAction={canManage ? <ManageFoldersDialog catalog={catalog} projectId={projectId} /> : null}
          layout="library"
          onEnterProject={onEnterProject}
          onOpenFolder={onOpenFolder}
          onPoint={setPointedId}
          onReveal={() => undefined}
          onSelect={onOpen}
          others={others}
          selectedArtifactId={wide ? shown?.artifact.id ?? null : null}
          selection={canManage ? selection : null}
        />
      </section>
      {wide && shown !== undefined ? (
        <LibraryPeek
          artifact={shown.artifact}
          icon={shown.icon}
          onOpen={selection.selected === null ? () => onOpen(shown.artifact) : null}
        />
      ) : null}
    </main>
  );
}
