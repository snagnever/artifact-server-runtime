import {Dialog} from "@base-ui/react/dialog";
import {useEffect, useState} from "react";

import {api, type ArtifactDetails} from "@/api/client";
import type {ArtifactPlacement, ListedFolder} from "@/api/library";
import {InspectorSection} from "./inspector-section.tsx";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";

const noFolder = "";

const errorFrom = (caught: Error | null, message: string): Error =>
  caught ?? new Error(message);

/** Show and change the folder and the pin of one artifact. */
export function LibraryInspector({artifact, canManage, catalog}: {
  readonly artifact: ArtifactDetails["artifact"];
  readonly canManage: boolean;
  readonly catalog: ArtifactCatalog;
}) {
  const {id, projectId} = artifact;
  const {folders, placementChanged} = catalog;
  const [placement, setPlacement] = useState<ArtifactPlacement | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [pending, setPending] = useState(false);

  // A change of the folders can rename or delete the folder of this artifact.
  useEffect(() => {
    let current = true;
    const load = async (): Promise<void> => {
      try {
        const loaded = await api.placement(projectId, id);
        if (current) setPlacement(loaded);
      } catch {
        if (current) setError(new Error("The folder and the pin did not load."));
      }
    };
    void load();
    return () => {
      current = false;
    };
  }, [folders.items, id, projectId]);

  const change = async (operation: () => Promise<ArtifactPlacement>): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      const changed = await operation();
      setPlacement(changed);
      placementChanged(changed);
    } catch (caught) {
      setError(errorFrom(caught instanceof Error ? caught : null, "The change failed."));
    } finally {
      setPending(false);
    }
  };
  const pinned = placement?.pinned ?? false;

  return (
    <InspectorSection
      action={canManage ? <ManageFoldersDialog catalog={catalog} projectId={projectId} /> : null}
      title="Library"
    >
      <div className="as-library">
        <label>
          Folder
          <select
            aria-label="Folder"
            disabled={!canManage || pending || placement === null}
            onChange={(event) => {
              const {value} = event.currentTarget;
              void change(() =>
                api.setFolder(projectId, id, value === noFolder ? null : value));
            }}
            value={placement?.folder?.id ?? noFolder}
          >
            <option value={noFolder}>No folder</option>
            {folders.items.map((folder) => (
              <option key={folder.id} value={folder.id}>{folder.name}</option>
            ))}
          </select>
        </label>
        <button
          aria-pressed={pinned}
          className="as-button"
          disabled={pending || placement === null}
          onClick={() => void change(() => api.setPinned(projectId, id, !pinned))}
          type="button"
        >
          {pinned ? "Unpin" : "Pin for me"}
        </button>
      </div>
      {error === null ? null : (
        <p className="as-library__error" role="alert">{error.message}</p>
      )}
    </InspectorSection>
  );
}

function ManageFoldersDialog({catalog, projectId}: {
  readonly catalog: ArtifactCatalog;
  readonly projectId: string;
}) {
  const {folderFilter, folders, setFolderFilter} = catalog;
  const [error, setError] = useState<Error | null>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);

  const change = async (operation: () => Promise<void>): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await operation();
      await folders.reload();
    } catch (caught) {
      setError(errorFrom(caught instanceof Error ? caught : null, "The change failed."));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog.Root onOpenChange={() => setError(null)}>
      <Dialog.Trigger className="as-inspector-section__action">Manage folders</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="as-confirm-dialog__backdrop" />
        <Dialog.Popup className="as-confirm-dialog">
          <Dialog.Title>Folders</Dialog.Title>
          <Dialog.Description>
            Everyone in this installation can see folder names. A folder does not change who can read an artifact.
          </Dialog.Description>
          <form
            className="as-library-folder"
            onSubmit={(event) => {
              event.preventDefault();
              void change(async () => {
                await api.createFolder(projectId, name);
                setName("");
              });
            }}
          >
            <input
              aria-label="New folder name"
              maxLength={80}
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder="New folder"
              value={name}
            />
            <button
              className="as-button as-button--primary"
              disabled={pending || name.trim() === ""}
              type="submit"
            >
              Create
            </button>
          </form>
          {folders.items.map((folder) => (
            <FolderRow
              folder={folder}
              key={folder.id}
              onDelete={() => change(async () => {
                await api.deleteFolder(projectId, folder.id);
                if (folderFilter === folder.id) setFolderFilter(null);
              })}
              onRename={(renamed) => change(async () => {
                await api.renameFolder(projectId, folder.id, renamed);
              })}
              pending={pending}
            />
          ))}
          {error === null ? null : (
            <p className="as-library__error" role="alert">{error.message}</p>
          )}
          <div className="as-confirm-dialog__actions">
            <Dialog.Close className="as-button">Done</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function FolderRow({folder, onDelete, onRename, pending}: {
  readonly folder: ListedFolder;
  readonly onDelete: () => Promise<void>;
  readonly onRename: (name: string) => Promise<void>;
  readonly pending: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [name, setName] = useState(folder.name);
  useEffect(() => setName(folder.name), [folder.name]);

  return (
    <form
      className="as-library-folder"
      onSubmit={(event) => {
        event.preventDefault();
        void onRename(name);
      }}
    >
      <input
        aria-label={`Name of folder ${folder.name}`}
        maxLength={80}
        onChange={(event) => setName(event.currentTarget.value)}
        value={name}
      />
      <button
        aria-label={`Rename folder ${folder.name}`}
        className="as-button"
        disabled={pending || name.trim() === "" || name === folder.name}
        type="submit"
      >
        Rename
      </button>
      <button
        aria-label={confirming
          ? `Confirm: delete folder ${folder.name}. Its artifacts stay.`
          : `Delete folder ${folder.name}`}
        className="as-button as-button--danger"
        disabled={pending}
        onBlur={() => setConfirming(false)}
        onClick={() => {
          if (confirming) void onDelete();
          else setConfirming(true);
        }}
        type="button"
      >
        {confirming ? "Confirm" : "Delete"}
      </button>
    </form>
  );
}

/** Select one folder or the pinned artifacts in the filters of the catalog. */
export function CatalogLibraryFilters({catalog}: {readonly catalog: ArtifactCatalog}) {
  const {folderFilter, folders, pinnedOnly, setFolderFilter, setPinnedOnly} = catalog;
  return (
    <>
      <label className="as-catalog-sort">
        Folder
        <select
          aria-label="Filter by folder"
          onChange={(event) => {
            const {value} = event.currentTarget;
            setFolderFilter(value === noFolder ? null : value);
          }}
          value={folderFilter ?? noFolder}
        >
          <option value={noFolder}>All artifacts</option>
          {folders.items.map(({artifactCount, id, name}) => (
            <option key={id} value={id}>{`${name} (${artifactCount})`}</option>
          ))}
        </select>
      </label>
      <label className="as-catalog-sort">
        Only my pinned artifacts
        <input
          checked={pinnedOnly}
          onChange={(event) => setPinnedOnly(event.currentTarget.checked)}
          type="checkbox"
        />
      </label>
    </>
  );
}
