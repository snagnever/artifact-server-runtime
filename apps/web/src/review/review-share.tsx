import {ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, XIcon} from "lucide-react";
import {Icon} from "@/components/icon";
import {Popover} from "@base-ui/react/popover";
import {type RefObject, useCallback, useEffect, useId, useRef, useState} from "react";

import type {ArtifactDetails, ArtifactVersion, Principal, ReviewMode} from "@/api/client";
import {t} from "@/language/language";
import {Text} from "@/language/text";

import {CopyField} from "./copy-field.tsx";
import {ShareAccess} from "./review-share-access.tsx";
import {ReviewHint} from "./review-hint.tsx";
import {ShareIcon} from "./review-icons.tsx";
import {applicationHref, artifactLink, exactReviewLink} from "./review-routes.ts";
import {AgentReview} from "./review-share-agent.tsx";

/** The part of Share that a page asked Review to open. */
export type ShareRequest = "access" | "overview";

interface ReviewShareControlProps {
  /** The button that shows who can open the artifact. Its request opens Share beside it. */
  readonly accessAnchor: RefObject<HTMLButtonElement | null>;
  /** Hide the control for the access to the artifact. */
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

/** Who can open the artifact and its one link. Each other option is in Advanced. */
export function ReviewShareControl({
  accessAnchor, accessConcealed, canManageAccess, concealed, details, fragment, inApplication, initialMode, onArtifactChanged, onRefresh,
  onRequestOpened, principal, request, selectedPath, selectedVersion, supportsMode, triggerClassName,
}: ReviewShareControlProps) {
  const [open, setOpen] = useState(false);
  const [withAgent, setWithAgent] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [accessRequested, setAccessRequested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState(initialMode);
  const advancedId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const access = useRef<HTMLSelectElement>(null);
  const agents = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);

  const start = useCallback((requested: ShareRequest): void => {
    returning.current = false;
    setWithAgent(false);
    setAdvanced(false);
    setAccessRequested(requested === "access");
    setMode(supportsMode ? initialMode : null);
  }, [initialMode, supportsMode]);
  const updateOpen = (next: boolean): void => {
    if (busy && !next) return;
    if (next) start("overview");
    setOpen(next);
  };

  useEffect(() => {
    if (request === null) return;
    onRequestOpened();
    if (busy) return;
    start(request);
    setOpen(true);
  }, [busy, onRequestOpened, request, start]);

  useEffect(() => {
    if (withAgent) {
      returning.current = true;
      heading.current?.focus();
    } else if (returning.current) agents.current?.focus();
  }, [withAgent]);

  const release = details?.current;
  const path = pathIn(selectedVersion, selectedPath);
  // The current version can lack the open file. The link then opens its entry.
  const releasePath = pathIn(release ?? null, selectedPath);
  const currentPath = releasePath === release?.manifest.entryPath ? null : releasePath;
  const currentFragment = releasePath === selectedPath ? fragment : "";
  const isCurrent = selectedVersion?.version.id === release?.version.id;
  const canChangeAccess = canManageAccess && (accessRequested || !accessConcealed);
  // A page can hide the icon and still open this choice.
  const besideIcon = accessRequested && !accessConcealed;
  const opensInAnnotate = (mode ?? details?.artifact.reviewMode) === "annotate";

  return (
    <Popover.Root modal open={open} onOpenChange={updateOpen}>
      <ReviewHint hint={t("Copy the link, or change who can open it")}>
        <Popover.Trigger
          render={(
            <button
              aria-label={t("Share")}
              aria-hidden={concealed}
              className={concealed ? "as-share-anchor" : triggerClassName}
              disabled={details === null || selectedVersion === null}
              tabIndex={concealed ? -1 : undefined}
              type="button"
            />
          )}
        >
          <ShareIcon />
          <span className="as-button__label">{t("Share")}</span>
        </Popover.Trigger>
      </ReviewHint>
      {details === null || selectedVersion === null || release === undefined ? null : (
        <Popover.Portal>
          <Popover.Backdrop className="as-share-backdrop" />
          <Popover.Positioner
            align={besideIcon ? "start" : "end"}
            anchor={besideIcon ? accessAnchor : undefined}
            className="as-share-positioner"
            sideOffset={8}
          >
            <Popover.Popup
              aria-label={t("Share artifact")}
              className="as-share-popover"
              initialFocus={accessRequested && canChangeAccess ? access : heading}
            >
              <header className="as-share-popover__header">
                {withAgent ? (
                  <button
                    aria-label={t("Back to Share")}
                    className="as-icon-button"
                    onClick={() => setWithAgent(false)}
                    type="button"
                  >
                    <Icon icon={ChevronLeftIcon} />
                  </button>
                ) : null}
                <div>
                  <h2 ref={heading} tabIndex={-1}>
                    {withAgent ? t("Review with an agent") : t("Share “{name}”", {name: details.artifact.name})}
                  </h2>
                  {withAgent ? <p>{details.artifact.name}</p> : null}
                </div>
                <Popover.Close aria-label={t("Close Share")} className="as-icon-button" disabled={busy}>
                  <Icon icon={XIcon} />
                </Popover.Close>
              </header>

              {withAgent ? (
                <AgentReview
                  details={details}
                  path={path ?? selectedVersion.manifest.entryPath}
                  reviewLink={exactReviewLink(selectedVersion, {fragment, mode, path})}
                  selectedVersion={selectedVersion}
                />
              ) : (
                <>
                  {isCurrent && currentPath === null ? null : (
                    <p className="as-share-target">
                      {isCurrent
                        ? null
                        : (
                          <>
                            {t("You are viewing version {shown}. The link opens the current version, {current}.", {
                              current: release.version.number,
                              shown: selectedVersion.version.number,
                            })}{" "}
                          </>
                        )}
                      {currentPath === null
                        ? null
                        : <Text message="The link opens {path}." values={{path: <span>{currentPath}</span>}} />}
                    </p>
                  )}
                  <ShareAccess
                    busy={busy}
                    canChange={canChangeAccess}
                    details={details}
                    link={artifactLink(details.links.artifact, {fragment: currentFragment, mode, path: currentPath})}
                    onRefresh={onRefresh}
                    onSaved={onArtifactChanged}
                    principal={principal}
                    select={access}
                    setBusy={setBusy}
                  />
                  <button
                    aria-controls={advancedId}
                    aria-expanded={advanced}
                    className="as-share-row"
                    onClick={() => setAdvanced((shown) => !shown)}
                    type="button"
                  >
                    {t("Advanced")}
                    <Icon icon={advanced ? ChevronDownIcon : ChevronRightIcon} size={17} />
                  </button>
                  <div className="as-share-advanced" hidden={!advanced} id={advancedId}>
                    {supportsMode ? (
                      <label className="as-share-check">
                        <input
                          checked={opensInAnnotate}
                          onChange={(event) => {
                            const next = event.currentTarget.checked ? "annotate" : "interact";
                            setMode(next === details.artifact.reviewMode ? null : next);
                          }}
                          type="checkbox"
                        />
                        <span>{t("Open ready to comment")}{" "}<small>{t("Changes the link above")}</small></span>
                      </label>
                    ) : null}
                    <div>
                      <h3>{t("Page without the bar")}</h3>
                      <p>{details.artifact.accessSetting === "public_link" && isCurrent
                        ? t("The files of this version. The address is public only while this version is current.")
                        : t("The files of this version. A person must first open the version in Artifact Lib.")}</p>
                      <CopyField label={t("raw link")} value={selectedVersion.links.version} />
                    </div>
                    {inApplication ? null : (
                      <a
                        className="as-share-row"
                        href={applicationHref(details.artifact.projectId, details.artifact.id)}
                        rel="noopener"
                        target="_blank"
                      >
                        {t("Open as an app")}
                        <Icon icon={ChevronRightIcon} size={17} />
                      </a>
                    )}
                    <button
                      className="as-share-row"
                      disabled={busy}
                      onClick={() => setWithAgent(true)}
                      ref={agents}
                      type="button"
                    >
                      {t("Review with an agent")}
                      <Icon icon={ChevronRightIcon} size={17} />
                    </button>
                  </div>
                </>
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
