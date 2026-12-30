import {FolderIcon, FolderInputIcon, FolderXIcon} from "lucide-react";
import {useState} from "react";

import {Icon} from "@/components/icon";
import {Popover, PopoverContent, PopoverTitle, PopoverTrigger} from "@/components/ui/popover";
import {plural, t} from "@/language/language";
import {errorText} from "@/lib/presentation";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";
import type {LibrarySelection} from "./use-library-selection.ts";

/** The number of the selected artifacts, and what a person can do with them. */
export function SelectionBar({catalog, selection}: {
  readonly catalog: ArtifactCatalog;
  readonly selection: LibrarySelection;
}) {
  const count = selection.selected?.size ?? 0;
  return (
    <div aria-label={t("Selected artifacts")} className="as-selection-bar" role="group">
      <span role="status">
        {count === 0
          ? t("Select the artifacts that you want to put in a folder.")
          : plural(count, "{count} artifact selected", "{count} artifacts selected")}
      </span>
      <MoveToFolder catalog={catalog} disabled={count === 0} selection={selection} />
      <button className="as-button" disabled={selection.pending} onClick={selection.cancel} type="button">
        {t("Cancel")}
      </button>
    </div>
  );
}

function MoveToFolder({catalog, disabled, selection}: {
  readonly catalog: ArtifactCatalog;
  readonly disabled: boolean;
  readonly selection: LibrarySelection;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const {error, moveTo, moveToNew, pending} = selection;
  const close = (ended: boolean): void => {
    if (!ended) return;
    setOpen(false);
    setName("");
  };
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger className="as-button as-button--primary" disabled={disabled}>
        <Icon icon={FolderInputIcon} size={16} />
        {t("Move to a folder")}
      </PopoverTrigger>
      <PopoverContent align="end" className="as-project-popover as-move-menu" side="top" sideOffset={8}>
        <PopoverTitle className="as-visually-hidden">{t("Move to a folder")}</PopoverTitle>
        {catalog.folders.items.length === 0 ? null : (
          <div className="as-project-list">
            {catalog.folders.items.map((folder) => (
              <button
                className="as-project-option"
                disabled={pending}
                key={folder.id}
                onClick={() => void moveTo(folder).then(close)}
                type="button"
              >
                <Icon icon={FolderIcon} />
                <span className="as-project-option__identity">{folder.name}</span>
              </button>
            ))}
            <button
              className="as-project-option"
              disabled={pending}
              onClick={() => void moveTo(null).then(close)}
              type="button"
            >
              <Icon icon={FolderXIcon} />
              <span className="as-project-option__identity">{t("No folder")}</span>
            </button>
          </div>
        )}
        <form
          className="as-library-folder"
          onSubmit={(event) => {
            event.preventDefault();
            void moveToNew(name).then(close);
          }}
        >
          <input
            aria-label={t("New folder name")}
            maxLength={80}
            onChange={(event) => setName(event.currentTarget.value)}
            placeholder={t("New folder")}
            value={name}
          />
          <button className="as-button as-button--primary" disabled={pending || name.trim() === ""} type="submit">
            {t("Create and move")}
          </button>
        </form>
        {error === null ? null : <p className="as-library__error" role="alert">{errorText(error)}</p>}
      </PopoverContent>
    </Popover>
  );
}

/** What the last move did, with the way to the folder. */
export function MoveNotice({onOpenFolder, selection}: {
  readonly onOpenFolder: (folderId: string) => void;
  readonly selection: LibrarySelection;
}) {
  const {result} = selection;
  if (result === null) return null;
  const {failed, folder, moved} = result;
  return (
    <div className="as-catalog-notice">
      {moved === 0 ? null : (
        <span role="status">
          {folder === null
            ? plural(moved, "{count} artifact is now in no folder.", "{count} artifacts are now in no folder.")
            : plural(moved, "{count} artifact is now in {folder}.", "{count} artifacts are now in {folder}.", {folder: folder.name})}
        </span>
      )}
      {folder === null || moved === 0 ? null : (
        <button className="as-catalog__more" onClick={() => onOpenFolder(folder.id)} type="button">
          {t("Open the folder")}
        </button>
      )}
      {failed.length === 0 ? null : (
        <span className="as-library__error" role="alert">
          {t("These artifacts did not move: {names}", {names: failed.join(", ")})}
        </span>
      )}
    </div>
  );
}
