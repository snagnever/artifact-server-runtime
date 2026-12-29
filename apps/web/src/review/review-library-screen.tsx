import {type ReactNode, type RefObject, useState} from "react";

import type {ArtifactCatalog} from "./use-artifact-catalog.ts";
import {t} from "@/language/language";
import {CatalogBrowser} from "./review-catalog.tsx";
import {LibraryPeek} from "./library-peek.tsx";
import {useWideLibrary} from "./use-wide-library.ts";

/** The start of Review: each artifact in large letters, and the page of one of them beside the list. */
export function ReviewLibraryScreen({actions, brand, catalog, lastOpenedId, onOpen, projectId, screenRef}: {
  readonly actions: ReactNode;
  /** The mark, and the name of the product or the choice of the project. */
  readonly brand: ReactNode;
  readonly catalog: ArtifactCatalog;
  /** The artifact that the person came back from. */
  readonly lastOpenedId: string | null;
  readonly onOpen: (id: string, version: string) => void;
  readonly projectId: string;
  readonly screenRef: RefObject<HTMLElement | null>;
}) {
  const [pointedId, setPointedId] = useState(lastOpenedId);
  const wide = useWideLibrary();
  const shown = catalog.items.find(({artifact}) => artifact.id === pointedId) ?? catalog.items[0];
  return (
    <main className="as-home" ref={screenRef}>
      <section aria-label={t("Artifact catalog")} className="as-home__list">
        <header className="as-home__brand">{brand}</header>
        <CatalogBrowser
          actions={actions}
          catalog={catalog}
          details={null}
          layout="library"
          onPoint={setPointedId}
          onReveal={() => undefined}
          onSelect={onOpen}
          selectedArtifactId={wide ? shown?.artifact.id ?? null : null}
        />
      </section>
      {wide && shown !== undefined ? (
        <LibraryPeek
          artifact={shown.artifact}
          onOpen={() => onOpen(shown.artifact.id, shown.artifact.currentVersionId)}
          projectId={projectId}
        />
      ) : null}
    </main>
  );
}
