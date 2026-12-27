import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Globe02Icon,
  SecurityLockIcon,
  Share01Icon,
} from "@hugeicons/core-free-icons";
import {HugeiconsIcon} from "@hugeicons/react";
import {Popover} from "@base-ui/react/popover";
import {useEffect, useRef, useState} from "react";

import type {ArtifactDetails, ArtifactVersion, Principal, ReviewMode} from "@/api/client";
import {CopyField} from "./copy-field.tsx";
import {ShareAccess} from "./review-share-access.tsx";
import {applicationHref, currentReviewLink, exactReviewLink} from "./review-routes.ts";
import {AgentReview} from "./review-share-agent.tsx";

type ShareScreen = "access" | "agents" | "overview";

/** The part of Share that a page asked Review to open. */
export type ShareRequest = "access" | "overview";

interface ReviewShareControlProps {
  /** Hide the button for the access to the artifact. */
  readonly accessConcealed: boolean;
  readonly canManageAccess: boolean;
  /** Hide the Share button. A request can still open Share. */
  readonly concealed: boolean;
  readonly details: ArtifactDetails | null;
  /** The window of an installed artifact does not offer itself again. */
  readonly inApplication: boolean;
  /** The `#name` of the open page. */
  readonly fragment: string;
  readonly initialMode: ReviewMode | null;
  readonly onArtifactChanged: (artifact: ArtifactDetails["artifact"]) => void;
  readonly onRefresh: () => Promise<void>;
  readonly onRequestOpened: () => void;
  readonly principal: Principal;
  readonly request: ShareRequest | null;
  readonly selectedPath: string | null;
  readonly selectedVersion: ArtifactVersion | null;
  readonly supportsMode: boolean;
  readonly triggerClassName: string;
}

/** Both headers offer the same Review link of the current version, latest release and raw entry URLs. */
export function ReviewShareControl({
  accessConcealed, canManageAccess, concealed, details, fragment, inApplication, initialMode, onArtifactChanged, onRefresh,
  onRequestOpened, principal, request, selectedPath, selectedVersion, supportsMode, triggerClassName,
}: ReviewShareControlProps) {
  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState<ShareScreen>("overview");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState(initialMode);
  const heading = useRef<HTMLHeadingElement>(null);
  const backTo = useRef<"agents" | "access" | null>(null);
  const manage = useRef<HTMLButtonElement>(null);
  const agents = useRef<HTMLButtonElement>(null);

  const updateOpen = (next: boolean): void => {
    if (busy && !next) return;
    if (next) {
      backTo.current = null;
      setScreen("overview");
      setNotice(null);
      setMode(supportsMode ? initialMode : null);
    }
    setOpen(next);
  };

  useEffect(() => {
    if (request === null) return;
    onRequestOpened();
    if (busy) return;
    backTo.current = null;
    setNotice(null);
    setMode(supportsMode ? initialMode : null);
    setScreen(request === "access" && canManageAccess ? "access" : "overview");
    setOpen(true);
  }, [busy, canManageAccess, initialMode, onRequestOpened, request, supportsMode]);

  useEffect(() => {
    if (screen === "overview") {
      if (backTo.current === "access") manage.current?.focus();
      if (backTo.current === "agents") agents.current?.focus();
      return;
    }
    heading.current?.focus();
  }, [screen]);

  const release = details?.current;
  const path = pathIn(selectedVersion, selectedPath);
  const exactLink = selectedVersion === null ? "" : exactReviewLink(
    selectedVersion.links.review, selectedVersion.version.id, {fragment, mode, path},
  );
  // The current release can lack the open file. The link then opens its entry.
  const releasePath = pathIn(release ?? null, selectedPath);
  const currentPath = releasePath === release?.manifest.entryPath ? null : releasePath;
  const reviewLink = selectedVersion === null
    ? ""
    : currentReviewLink(selectedVersion.links.review, {
      fragment: releasePath === selectedPath ? fragment : "",
      mode,
      path: currentPath,
    });
  const isPublic = details?.artifact.accessSetting === "public_link";
  const restricted = details?.artifact.accessSetting === "restricted";
  const isCurrent = selectedVersion?.version.id === release?.version.id;
  const overview = screen === "overview";
  const showOverview = (): void => setScreen("overview");
  const openScreen = (next: "access" | "agents"): void => {
    setNotice(null);
    backTo.current = next;
    setScreen(next);
  };

  return (
    <Popover.Root modal open={open} onOpenChange={updateOpen}>
      <Popover.Trigger
        render={(
          <button
            aria-label="Share"
            aria-hidden={concealed}
            className={concealed ? "as-share-anchor" : triggerClassName}
            disabled={details === null || selectedVersion === null}
            tabIndex={concealed ? -1 : undefined}
            type="button"
          />
        )}
      >
        <HugeiconsIcon aria-hidden="true" icon={Share01Icon} strokeWidth={1.8} />
        <span className="as-button__label">Share</span>
      </Popover.Trigger>
      {details === null || selectedVersion === null || release === undefined ? null : (
        <Popover.Portal>
          <Popover.Backdrop className="as-share-backdrop" />
          <Popover.Positioner align="end" className="as-share-positioner" sideOffset={8}>
            <Popover.Popup
              aria-label="Share artifact"
              className="as-share-popover"
              initialFocus={heading}
            >
              <header className="as-share-popover__header">
                {overview ? null : (
                  <button
                    aria-label="Back to Share"
                    className="as-icon-button"
                    disabled={busy}
                    onClick={showOverview}
                    type="button"
                  >
                    <HugeiconsIcon aria-hidden="true" icon={ArrowLeft01Icon} strokeWidth={1.8} />
                  </button>
                )}
                <div>
                  <h2 ref={heading} tabIndex={-1}>
                    {overview ? details.artifact.name : screen === "access" ? "Artifact access" : "Review with an agent"}
                  </h2>
                  {overview ? null : <p>{details.artifact.name}</p>}
                </div>
                <Popover.Close aria-label="Close Share" className="as-icon-button" disabled={busy}>
                  <HugeiconsIcon aria-hidden="true" icon={Cancel01Icon} strokeWidth={1.8} />
                </Popover.Close>
              </header>

              {overview ? (
                <div className="as-share-overview">
                  <section className="as-share-review">
                    <h3>Link to this page</h3>
                    <p className="as-share-path">{currentPath ?? release.manifest.entryPath}</p>
                    <p>Always opens the current version, now v{release.version.number}.</p>
                    <p>{restricted
                      ? "Only the owner and installation administrators can open this discussion."
                      : "Opens the discussion for people with server access."}</p>
                    {supportsMode ? (
                      <label className="as-share-mode">
                        Open in
                        <select
                          value={mode ?? ""}
                          onChange={(event) => {
                            const next = event.currentTarget.value;
                            setMode(next === "interact" || next === "annotate" ? next : null);
                          }}
                        >
                          <option value="">Default ({details.artifact.reviewMode === "annotate" ? "Annotate" : "Interact"})</option>
                          <option value="interact">Interact</option>
                          <option value="annotate">Annotate</option>
                        </select>
                      </label>
                    ) : null}
                    <CopyField action="Copy link" label="Review link" primary value={reviewLink} />
                    {isCurrent ? null : (
                      <div>
                        <h4>Version {selectedVersion.version.number} only</h4>
                        <p>You are viewing this version. This link never opens another one.</p>
                        <CopyField label={`link to version ${selectedVersion.version.number}`} value={exactLink} />
                      </div>
                    )}
                    {inApplication ? null : (
                      <a
                        className="as-button as-button--secondary"
                        href={applicationHref(details.artifact.projectId, details.artifact.id)}
                        rel="noopener"
                        target="_blank"
                      >
                        Open as an app
                      </a>
                    )}
                  </section>
                  <section className="as-share-files">
                    <header>
                      <h3>Without comments</h3>
                      {canManageAccess && !accessConcealed ? (
                        <button className="as-button" onClick={() => openScreen("access")} ref={manage} type="button">
                          Manage access
                        </button>
                      ) : null}
                    </header>
                    <p className="as-share-audience">
                      <HugeiconsIcon aria-hidden="true" icon={isPublic ? Globe02Icon : SecurityLockIcon} size={15} />
                      {isPublic
                        ? "Anyone with the link can open the current release on this server."
                        : restricted
                          ? "Restricted files. Only the owner and installation administrators have access."
                          : "Signed-in members can open these files from Review."}
                    </p>
                    {notice === null ? null : (
                      <p className="as-share-message" data-tone="notice" role="status">{notice}</p>
                    )}
                    <div>
                      <h4>Latest release</h4>
                      <p>Follows the current release, now v{release.version.number} · {release.manifest.entryPath}</p>
                      {isPublic ? null : <p>This link works only while the release is public.</p>}
                      <CopyField label="latest link" value={details.links.artifact} />
                    </div>
                    <div>
                      <h4>Raw version {selectedVersion.version.number}</h4>
                      <p>
                        {isCurrent && isPublic ? "Public while current" : restricted ? "Restricted" : "Private"} · {selectedVersion.manifest.entryPath}
                      </p>
                      {isPublic && isCurrent ? null : <p>Open raw from Review first to authorize this browser.</p>}
                      <CopyField label="raw link" value={selectedVersion.links.version} />
                    </div>
                  </section>
                  <button
                    className="as-share-agents"
                    onClick={() => openScreen("agents")}
                    ref={agents}
                    type="button"
                  >
                    Review with an agent
                    <HugeiconsIcon aria-hidden="true" icon={ArrowRight01Icon} size={17} />
                  </button>
                </div>
              ) : screen === "agents" ? (
                <AgentReview
                  details={details}
                  path={path ?? selectedVersion.manifest.entryPath}
                  reviewLink={exactLink}
                  selectedVersion={selectedVersion}
                />
              ) : (
                <ShareAccess
                  busy={busy}
                  details={details}
                  onCancel={showOverview}
                  onRefresh={onRefresh}
                  principal={principal}
                  onSaved={(artifact, message) => {
                    onArtifactChanged(artifact);
                    setNotice(message);
                    showOverview();
                  }}
                  setBusy={setBusy}
                  viewing={selectedVersion.version.number}
                />
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}

function pathIn(version: ArtifactVersion | null, path: string | null): string | null {
  return version?.manifest.entries.some((entry) => entry.path === path) === true ? path : null;
}
