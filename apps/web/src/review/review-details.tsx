import {Dialog} from "@base-ui/react/dialog";
import {type ReactNode, useEffect, useRef, useState} from "react";

import type {ArtifactDetails, ArtifactVersion, Principal, ReportedPageError} from "@/api/client";
import {t} from "@/language/language";
import {accessSettingLabel, errorText, formatTimestamp, sourceDriftDescription, sourceFreshnessLabel} from "@/lib/presentation";
import {AdvancedSection} from "./advanced-section.tsx";
import {ownsArtifact} from "./artifact-ownership.ts";
import {CopyField} from "./copy-field.tsx";
import {StatisticsSection} from "./artifact-statistics.tsx";
import {InspectorRow, InspectorSection} from "./inspector-section.tsx";
import {MemberViewSection, PageDataInspector} from "./page-data-consent.tsx";
import {LibraryInspector} from "./review-library.tsx";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";
import {ArtifactOwner} from "./review-owner.tsx";
import type {PageDataSession} from "./use-page-data.ts";
import {AccessIcon} from "./review-icons.tsx";

export function DetailsInspector({
  advanced,
  canManage,
  catalog,
  details,
  files,
  history,
  linkedArtifacts,
  onCapture,
  onOpenLive,
  onTagsChange,
  onTombstone,
  onTransferOwner,
  pageData,
  pageErrors,
  version,
  viewer,
}: {
  /** The technical items of the history, before those of the artifact. */
  readonly advanced: ReactNode;
  readonly canManage: boolean;
  readonly catalog: ArtifactCatalog;
  readonly details: ArtifactDetails;
  /** Null for a version with only one file. */
  readonly files: ReactNode;
  readonly history: ReactNode;
  readonly linkedArtifacts: boolean;
  readonly onCapture: () => Promise<void>;
  readonly onOpenLive: () => Promise<void>;
  readonly onTagsChange: (tags: readonly string[]) => Promise<void>;
  readonly onTombstone: () => Promise<boolean>;
  readonly onTransferOwner: (ownerPrincipalId: string) => Promise<void>;
  readonly pageData: PageDataSession;
  /** Null for a person who does not manage the artifact. */
  readonly pageErrors: readonly ReportedPageError[] | null;
  readonly version: ArtifactVersion;
  readonly viewer: Principal;
}) {
  const linkedDriftDescription = details.sourceBinding === undefined
    ? null
    : sourceDriftDescription(details.sourceBinding.status, "captured");
  return (
    <div className="as-inspector-stack">
      <InspectorSection title={t("About")}>
        <InspectorRow
          label={t("Owner")}
          value={(
            <ArtifactOwner
              artifact={details.artifact}
              key={details.artifact.id}
              onTransfer={onTransferOwner}
              viewer={viewer}
            />
          )}
        />
        <InspectorRow label={t("Created")} value={formatTimestamp(details.artifact.createdAt)} />
        <InspectorRow label={t("Who can open it")} value={<AccessPill artifact={details.artifact} viewer={viewer} />} />
      </InspectorSection>
      {history}
      {files}
      <LibraryInspector
        artifact={details.artifact}
        canManage={canManage}
        catalog={catalog}
        key={`library-${details.artifact.id}`}
      />
      <StatisticsSection
        artifactId={details.artifact.id}
        key={`statistics-${details.artifact.id}`}
        projectId={details.artifact.projectId}
      />
      <PageDataInspector session={pageData} />
      {details.sourceBinding === undefined ? null : (
        <InspectorSection title={t("Linked source")}>
          <InspectorRow label={t("state")} value={sourceFreshnessLabel(details.sourceBinding.status)} />
          <InspectorRow label={t("path")} mono value={details.sourceBinding.path} />
          {linkedDriftDescription === null ? null : (
            <p className="as-inspector-empty">{linkedDriftDescription}</p>
          )}
          <div className="as-inspector-actions">
            {canManage && details.sourceBinding.status !== "in-sync" ? (
              <button className="as-button as-button--primary" onClick={() => void onCapture()} type="button">
                {t("Capture current file")}
              </button>
            ) : null}
            {linkedArtifacts && details.links.live !== undefined ? (
              <button className="as-button" onClick={() => void onOpenLive()} type="button">
                {t("Open live file")}
              </button>
            ) : null}
          </div>
        </InspectorSection>
      )}
      {pageErrors === null || pageErrors.length === 0 ? null : <PageErrorsInspector errors={pageErrors} />}
      <AdvancedSection>
        {advanced}
        <InspectorSection title={t("Technical details")}>
          <InspectorRow label={t("Version")} value={`v${version.version.number}`} />
          <InspectorRow label={t("Entry file")} mono value={version.manifest.entryPath} />
          <InspectorRow label={t("Routing")} value={version.version.routingMode} />
          <InspectorRow label={t("Default mode")} value={details.artifact.reviewMode === "annotate" ? t("Annotate") : t("Interact")} />
        </InspectorSection>
        <TagsInspector
          artifact={details.artifact}
          canManage={canManage}
          key={details.artifact.id}
          onChange={onTagsChange}
        />
        <MemberViewSection session={pageData} />
        <InspectorSection title={t("Identifiers")}>
          <div className="as-detail-ids">
            <div>
              <span>{t("Version ID")} · v{version.version.number}</span>
              <CopyField label={t("version ID")} value={version.version.id} />
            </div>
            <div>
              <span>{t("Artifact ID")}</span>
              <CopyField label={t("artifact ID")} value={details.artifact.id} />
            </div>
            <div>
              <span>{t("Project ID")}</span>
              <CopyField label={t("project ID")} value={details.artifact.projectId} />
            </div>
          </div>
        </InspectorSection>
      </AdvancedSection>
      {canManage ? (
        <InspectorSection title={t("Delete")}>
          <TombstoneArtifactControl artifact={details.artifact} onConfirm={onTombstone} />
        </InspectorSection>
      ) : null}
    </div>
  );
}

/** What the browser reported for the pages of this version since Review opened. */
function PageErrorsInspector({errors}: {readonly errors: readonly ReportedPageError[]}) {
  return (
    <InspectorSection count={errors.length} title={t("Page errors")}>
      <ul className="as-page-errors">
        {errors.map(({kind, line, message, path, source}) => (
          <li key={JSON.stringify([kind, line, message, path, source])}>
            <span>{message}</span>
            <code>{source ?? path}{line === null ? "" : `:${line}`}</code>
          </li>
        ))}
      </ul>
      <p className="as-inspector-empty">
        {t("Your agent can read the errors of the current version and correct them.")}
      </p>
    </InspectorSection>
  );
}

function TagsInspector({
  artifact,
  canManage,
  onChange,
}: {
  readonly artifact: ArtifactDetails["artifact"];
  readonly canManage: boolean;
  readonly onChange: (tags: readonly string[]) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [pending, setPending] = useState(false);
  const [value, setValue] = useState(artifact.tags.join(", "));

  useEffect(() => {
    if (!editing) setValue(artifact.tags.join(", "));
  }, [artifact.tags, editing]);

  const trigger = useRef<HTMLButtonElement>(null);
  const parsed = value.split(",").map((tag) => tag.trim()).filter((tag) => tag !== "");
  const unchanged = parsed.length === artifact.tags.length
    && parsed.every((tag, index) => artifact.tags[index] === tag);
  const finish = (): void => {
    setEditing(false);
    window.requestAnimationFrame(() => trigger.current?.focus({preventScroll: true}));
  };
  const cancel = (): void => {
    finish();
    setError(null);
    setValue(artifact.tags.join(", "));
  };
  const save = async (): Promise<void> => {
    if (pending || unchanged || !canManage) return;
    setPending(true);
    setError(null);
    try {
      await onChange(parsed);
      finish();
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Tag update failed.")));
    } finally {
      setPending(false);
    }
  };

  return (
    <InspectorSection
      action={editing || !canManage ? null : (
        <button
          className="as-inspector-section__action"
          onClick={() => setEditing(true)}
          ref={trigger}
          type="button"
        >
          {t("Edit tags")}
        </button>
      )}
      count={artifact.tags.length}
      title={t("Tags")}
    >
      {editing && canManage ? (
        <form
          className="as-tag-editor"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label className="as-visually-hidden" htmlFor={`review-tags-${artifact.id}`}>
            {t("Tags")}
          </label>
          <input
            autoFocus
            disabled={pending}
            id={`review-tags-${artifact.id}`}
            onChange={(event) => setValue(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              event.stopPropagation();
              event.preventDefault();
              cancel();
            }}
            placeholder={t("draft, fieldwork")}
            value={value}
          />
          <p>{t("Separate tags with commas. Changes apply to the entire artifact.")}</p>
          {error === null ? null : (
            <p className="as-tag-editor__error" role="alert">{errorText(error)}</p>
          )}
          <div className="as-tag-editor__actions">
            <button className="as-button as-button--primary" disabled={pending || unchanged} type="submit">
              {pending ? t("Saving…") : t("Save tags")}
            </button>
            <button className="as-button" disabled={pending} onClick={cancel} type="button">
              {t("Cancel")}
            </button>
          </div>
        </form>
      ) : artifact.tags.length === 0 ? (
        <p className="as-inspector-empty">{t("No tags on this artifact.")}</p>
      ) : artifact.tags.map((tag) => (
        <span className="as-tag" key={tag}>{tag}</span>
      ))}
    </InspectorSection>
  );
}

function TombstoneArtifactControl({
  artifact,
  onConfirm,
}: {
  readonly artifact: ArtifactDetails["artifact"];
  readonly onConfirm: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const confirm = async (): Promise<void> => {
    if (pending || value !== artifact.name) return;
    setPending(true);
    const removed = await onConfirm();
    setPending(false);
    if (removed) setOpen(false);
  };
  return (
    <Dialog.Root onOpenChange={(nextOpen) => {
      if (pending) return;
      setOpen(nextOpen);
      if (!nextOpen) setValue("");
    }} open={open}>
      <Dialog.Trigger className="as-button as-button--danger">{t("Delete artifact")}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="as-confirm-dialog__backdrop" />
        <Dialog.Popup className="as-confirm-dialog">
          <Dialog.Title>{t("Delete {name}?", {name: artifact.name})}</Dialog.Title>
          <Dialog.Description>
            {t("People can no longer open the artifact, and its links stop. The server keeps a record of its versions. Type the artifact name to confirm.")}
          </Dialog.Description>
          <label>
            <span className="as-visually-hidden">{t("Artifact name")}</span>
            <input autoFocus disabled={pending} onChange={(event) => setValue(event.currentTarget.value)} value={value} />
          </label>
          <div className="as-confirm-dialog__actions">
            <Dialog.Close className="as-button" disabled={pending}>{t("Cancel")}</Dialog.Close>
            <button className="as-button as-button--danger" disabled={pending || value !== artifact.name} onClick={() => void confirm()} type="button">
              {pending ? t("Deleting…") : t("Delete artifact")}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function AccessPill({artifact, viewer}: {
  readonly artifact: ArtifactDetails["artifact"];
  readonly viewer: Principal;
}) {
  return (
    <span className="as-preview-access">
      <AccessIcon access={artifact.accessSetting} />
      {accessSettingLabel(artifact.accessSetting, ownsArtifact(viewer, artifact))}
    </span>
  );
}
