import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  CompassIcon,
  DatabaseIcon,
  ExternalLinkIcon,
  EyeOffIcon,
  FileTextIcon,
  HistoryIcon,
  InfoIcon,
  LayoutGridIcon,
  LinkIcon,
  MaximizeIcon,
  MessageSquareIcon,
  MonitorDownIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PencilIcon,
  RefreshCwIcon,
  SettingsIcon,
  TextCursorInputIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {Icon, type IconDrawing} from "@/components/icon";

import {setDraftPrincipal} from "@/components/comments/comment-drafts";
import {useCommentPoll} from "@/components/comments/comment-poll";
import {
  api,
  ApiError,
  type AccessContext,
  type ArtifactDetails,
  type ArtifactVersion,
  type Project,
  type ProjectAccess,
  type ReviewMode,
  type Session,
} from "@/api/client";
import {plural, type PlainMessage, t} from "@/language/language";
import {useLanguage} from "@/language/use-language";
import {errorText} from "@/lib/presentation";
import {scrollReader} from "@/review-frame/page-scroll";
import {fragmentSchema} from "@/review-frame/protocol";
import {CatalogBrowser, InlineState} from "./review-catalog.tsx";
import {useArtifactCatalog} from "./use-artifact-catalog.ts";
import {useFolderSteps} from "./use-folder-steps.ts";
import {useOtherProjects} from "./use-other-projects.ts";
import {ArtifactName} from "./artifact-name.tsx";
import {type ArtifactDialog, DeleteArtifactDialog, RenameArtifactDialog} from "./artifact-dialogs.tsx";
import {AppMark, AppName} from "./app-mark.tsx";
import {FocusBarMark, FocusControlsDock, FocusMenuMark} from "./focus-bar-mark.tsx";
import {
  isDirectAdministrator,
  isDirectHuman,
  mayChangeRestriction,
  mayCreateProject,
  restrictsToSelf,
} from "./artifact-ownership.ts";
import {CommentMentions, useCommentMentions} from "@/components/comments/comment-mentions";
import {ReviewMentions} from "./review-mentions.tsx";
import {PassageHint, passageHintText, usePassageChoice} from "./passage-hint.tsx";
import {useReviewComments} from "./use-review-comments.ts";
import {dataFileKind} from "./data-file-kind.ts";
import {
  ReviewCommentsInspector,
  type ReviewCommentsInspectorHandle,
} from "./review-comments.tsx";
import {CompareVersions, useVersionComparison} from "./review-comparison.tsx";
import {ReviewPreview} from "./review-preview.tsx";
import {ReviewProjectPicker} from "./review-project-picker.tsx";
import {ReviewAccountMenu} from "./review-account-menu.tsx";
import {projectName} from "./project-name.ts";
import {ReviewGate} from "./review-gate.tsx";
import {ReviewWorkspaceName, useWorkspaceChoices} from "./review-workspace-menu.tsx";
import {forgetSignOut, SignInGate} from "./sign-in-gate.tsx";
import {PageTypedFields} from "./page-typed-fields.ts";
import {
  isSettingsPath,
  isStartPath,
  projectAddress,
  readApplicationArtifactId,
  readReviewLocation,
  rememberReview,
  reviewDestination,
  reviewHref,
  startAddress,
} from "./review-routes.ts";
import type {ReviewSettings as SettingsScreen} from "./review-settings.tsx";
import {ConnectCall} from "./connect-call.tsx";
import {isFirstVisit} from "./first-visit.ts";
import type {StartScreen as FirstSteps} from "./start-screen.tsx";
import {ReviewSidePanel} from "./review-side-panel.tsx";
import {FilesInspector, reviewDownload, ReviewDownloadControl} from "./review-files.tsx";
import {DetailsInspector} from "./review-details.tsx";
import {ActivityInspector, VersionsInspector, type VersionListItem} from "./review-history.tsx";
import {ReviewHint, ReviewHintProvider} from "./review-hint.tsx";
import {AccessButton, AccessMark} from "./review-icons.tsx";
import {type DetailsAnchor, focusDetailsAnchor} from "./inspector-section.tsx";
import {DataInspector, useStoredData} from "./stored-data.tsx";
import {ReviewMoreItem, ReviewMoreMenu} from "./review-more-menu.tsx";
import {ReviewNotice} from "./review-notice.tsx";
import {ReviewShareControl, type ShareRequest} from "./review-share.tsx";
import type {PageSelection} from "./review-document-frame.tsx";
import type {OpenPanel} from "@/page-runtime/protocol";
import type {PageBox} from "@/review-frame/protocol";
import {PageCommentCard} from "./page-comment-card.tsx";
import {PageCommentList} from "./page-comment-list.tsx";
import {PagePlace} from "./page-comment-place.ts";
import {PageCommentThread} from "./page-comment-thread.tsx";
import {anchorOfTarget, proposedAnchor} from "./page-comments.ts";
import {ReviewDraftComposer} from "./review-draft-composer.tsx";
import {SelectionComposer, useSelectionEditor} from "./review-selection.tsx";
import {ReviewLibraryScreen} from "./review-library-screen.tsx";
import {ReviewKeyboardShortcuts, SingleKeyShortcuts, useReviewShortcuts} from "./review-shortcuts.tsx";
import {isInstalledWindow, useApplicationWindow} from "./use-application-window.ts";
import {useHiddenPanelButtons, usePageActions} from "./use-page-actions.ts";
import {usePageReport} from "./use-page-report.ts";
import {useRecordedView} from "./use-recorded-view.ts";
import {usePageData} from "./use-page-data.ts";
import {useBarOnScroll} from "./use-bar-on-scroll.ts";
import {phoneScreen, useReviewPanels} from "./use-review-panels.ts";
import {useReviewResizablePanel} from "./use-review-resizable-panel.ts";
import {useTabMarker} from "./use-tab-marker.ts";
import {resolveArtifactEntry} from "./artifact-entry.ts";
import {ThemeChoiceField} from "./review-theme-choice.tsx";
import {useReviewTheme} from "./review-theme.ts";
import {VersionNotice} from "./version-notice.tsx";
import {useWebmcp, type WebmcpBindings} from "./webmcp.tsx";

const PageStartDialog = lazy(async () => ({default: (await import("./start-dialogs.tsx")).PageStartDialog}));

type InspectorTab = "comments" | "data" | "details";
/** What the card of the comments shows. A new comment on a selection comes before it. */
type PageCard = {readonly versionId: string | null} & (
  | {readonly shows: "list" | "note"}
  | {readonly shows: "thread"; readonly threadId: string}
);
/** From this width, the comments in full screen have a card. Below it, a sheet. */
const cardScreen = window.matchMedia("(min-width: 68.001rem)");
const wideScreen = window.matchMedia("(min-width: 1360px)");

function subscribeToWidth(update: () => void): () => void {
  wideScreen.addEventListener("change", update);
  return () => wideScreen.removeEventListener("change", update);
}

function subscribeToCardWidth(update: () => void): () => void {
  cardScreen.addEventListener("change", update);
  return () => cardScreen.removeEventListener("change", update);
}

const catalogMinimumWidth = 240;
const catalogMaximumWidth = 520;
const inspectorMinimumWidth = 240;
const inspectorMaximumWidth = 480;
const markdownSourceAnnotationLabel: PlainMessage = "Comments are paused while Source is shown. Switch to Preview to comment.";

/** Start the artifact-first Artifact Server review application. */
/** A comment, and the version that it is on. */
interface PlacedThread {
  readonly artifactId: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly versionId: string;
}

export function ReviewApp() {
  // Each component translates its texts, so all of them render again.
  useLanguage();
  const inSettings = isSettingsPath(window.location.pathname);
  const [ReviewSettings, setReviewSettings] = useState<typeof SettingsScreen | null>(null);
  const [StartScreen, setStartScreen] = useState<typeof FirstSteps | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    setDraftPrincipal(session?.principal.id ?? null);
  }, [session]);
  const accessContextRef = useRef<AccessContext | null>(null);
  const bootstrapInFlightRef = useRef(false);
  const [projects, setProjects] = useState<readonly Project[]>([]);
  const [hasMembers, setHasMembers] = useState(false);
  const [sessionState, setSessionState] = useState<
    "loading" | "ready" | "unauthenticated"
  >("loading");
  // The server refused a session that this tab used.
  const [ended, setEnded] = useState(false);
  const hadSessionRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);

  const bootstrap = useCallback(async (): Promise<void> => {
    if (bootstrapInFlightRef.current) return;
    bootstrapInFlightRef.current = true;
    setSessionState("loading");
    setError(null);
    try {
      const [loadedAccessContext, initialSession] = await Promise.all([
        api.accessContext(),
        api.session().then(
          (value) => ({kind: "authenticated" as const, value}),
          (cause: unknown) => ({cause, kind: "failed" as const}),
        ),
      ]);
      accessContextRef.current = loadedAccessContext;
      setHasMembers(loadedAccessContext.accessMode === "private_team");
      let loadedSession: Session;
      if (initialSession.kind === "authenticated") {
        loadedSession = initialSession.value;
      } else if (
        loadedAccessContext.accessMode === "local_owner"
        && initialSession.cause instanceof ApiError
        && initialSession.cause.status === 401
      ) {
        await api.localOwnerSession();
        loadedSession = await api.session();
      } else {
        throw initialSession.cause;
      }
      // On Settings routes, fetch the screens and their styles alongside the project list.
      const [loadedProjects, screens] = await Promise.all([
        api.projects(),
        inSettings ? import("./review-settings.tsx").catch(() => null) : null,
      ]);
      const start = await loadStart(loadedSession, loadedProjects);
      setReviewSettings(() => screens?.ReviewSettings ?? null);
      setStartScreen(() => start);
      setSession(loadedSession);
      setProjects(loadedProjects);
      setSessionState("ready");
      hadSessionRef.current = true;
      forgetSignOut();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setSession(null);
        setSessionState("unauthenticated");
      } else {
        setError(
          caught instanceof Error
            ? caught
            : new Error(t("Artifact Lib could not start.")),
        );
        setSessionState("ready");
      }
    } finally {
      bootstrapInFlightRef.current = false;
    }
  }, [inSettings]);

  useEffect(() => {
    void bootstrap();
    const expire = (): void => {
      if (accessContextRef.current?.accessMode === "local_owner") {
        void bootstrap();
        return;
      }
      // The first request of a visitor without a session gets the same answer.
      setEnded(hadSessionRef.current);
      setSession(null);
      setSessionState("unauthenticated");
    };
    window.addEventListener("artifact-session-expired", expire);
    return () => window.removeEventListener("artifact-session-expired", expire);
  }, [bootstrap]);

  const createProject = useCallback(async (name: string, access: ProjectAccess): Promise<Project> => {
    const created = await api.createProject(name, access);
    setProjects((current) => [
      ...current.filter((project) => project.id !== created.id),
      created,
    ]);
    return created;
  }, []);
  const loadProjects = useCallback(async (): Promise<readonly Project[]> => {
    const loaded = await api.projects();
    setProjects(loaded);
    return loaded;
  }, []);

  if (sessionState === "loading") {
    return (
      <ReviewGate
        description={t("Checking your session and loading your projects.")}
        title={inSettings ? t("Opening Settings") : t("Opening Artifact Lib")}
      />
    );
  }
  if (sessionState === "unauthenticated") {
    return <SignInGate ended={ended} />;
  }
  if (error !== null) {
    return (
      <ReviewGate
        action={<button className="as-button" onClick={() => void bootstrap()} type="button">{t("Try again")}</button>}
        description={errorText(error)}
        title={t("Artifact Lib unavailable")}
      />
    );
  }
  if (session === null) return null;

  if (inSettings) {
    if (ReviewSettings === null) {
      // A failed module download can stay cached until the document reloads.
      const {href} = reviewDestination(session.principal.id, projects);
      return (
        <ReviewGate
          action={(
            <div className="as-gate__actions">
              <button className="as-button as-button--primary" onClick={() => window.location.reload()} type="button">
                {t("Reload settings")}
              </button>
              <a className="as-button as-button--secondary" href={href}>{t("Back to artifacts")}</a>
            </div>
          )}
          description={t("This page couldn’t finish loading. Reload to try again or go back to your artifacts.")}
          title={t("Settings unavailable")}
        />
      );
    }
    return (
      <ReviewSettings
        hasMembers={hasMembers}
        onProjectsChanged={loadProjects}
        projects={projects}
        session={session}
      />
    );
  }

  if (StartScreen !== null) return <StartScreen projects={projects} session={session} />;

  const {artifactId: linkedArtifactId, mode, path, projectId: requested} = readReviewLocation();
  if (linkedArtifactId !== null && requested === null) {
    return <ArtifactLinkGate artifactId={linkedArtifactId} mode={mode} path={path} />;
  }
  if (requested !== null && !projects.some((project) => project.id === requested)) {
    return (
      <ReviewGate
        action={<a className="as-button as-button--primary" href="/review/settings/projects">{t("View projects")}</a>}
        description={t("This project does not exist or you no longer have access to it.")}
        title={t("Project unavailable")}
      />
    );
  }

  return (
    <ArtifactReview
      hasMembers={hasMembers}
      onCreateProject={createProject}
      projects={projects}
      session={session}
    />
  );
}

/**
 * The first steps, at their own address or in place of an empty library at the
 * first visit. If the screen cannot load, the library opens.
 */
async function loadStart(
  session: Session,
  projects: readonly Project[],
): Promise<typeof FirstSteps | null> {
  const {pathname, search} = window.location;
  const first = pathname === "/review" && search === "" && await isFirstVisit(session.principal, projects);
  if (!first && !isStartPath(pathname)) return null;
  try {
    const {StartScreen} = await import("./start-screen.tsx");
    if (first) window.history.replaceState(null, "", startAddress);
    return StartScreen;
  } catch {
    return null;
  }
}

/** Continue an artifact link after the person got a session. */
function ArtifactLinkGate({artifactId, mode, path}: {
  readonly artifactId: string;
  readonly mode: ReviewMode | null;
  readonly path: string | null;
}) {
  const [state, setState] = useState<"failed" | "opening" | "unavailable">("opening");
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const address = await resolveArtifactEntry({artifactId, mode, path});
        if (!current) return;
        if (address === null) setState("unavailable");
        else window.location.replace(address);
      } catch {
        if (current) setState("failed");
      }
    })();
    return () => {
      current = false;
    };
  }, [artifactId, mode, path]);
  if (state === "opening") {
    return <ReviewGate description={t("Finding the current version.")} title={t("Opening the artifact")} />;
  }
  return (
    <ReviewGate
      action={state === "failed" ? (
        <button className="as-button as-button--primary" onClick={() => window.location.reload()} type="button">
          {t("Try again")}
        </button>
      ) : <a className="as-button as-button--primary" href="/review">{t("View artifacts")}</a>}
      description={state === "failed"
        ? t("The server did not answer. Check your connection.")
        : t("This artifact does not exist, or you do not have access to it. Ask the person who sent you the link.")}
      title={t("Artifact unavailable")}
    />
  );
}

/** One version that the person sees, and the version that is current. */
interface VersionPair {
  readonly current: string;
  readonly shown: string;
}

/** The `#name` of the address, or an empty text for one that no page can use. */
function readFragment(): string {
  const {data = ""} = fragmentSchema.safeParse(window.location.hash);
  return data;
}

/** The address without the `#name`, which changes while a page stays open. */
function documentAddress(): string {
  return window.location.href.split("#", 1)[0] ?? "";
}

/** Whether the person has text in a field of Review, such as a comment. */
function isWritingInReview(): boolean {
  const field = document.activeElement;
  return (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)
    && field.value !== "";
}

function ArtifactReview({
  hasMembers,
  onCreateProject,
  projects,
  session,
}: {
  /** Whether other people use this installation, so that they can mention this one. */
  readonly hasMembers: boolean;
  readonly onCreateProject: (name: string, access: ProjectAccess) => Promise<Project>;
  readonly projects: readonly Project[];
  readonly session: Session;
}) {
  // An installed artifact has its own address and no way to another artifact.
  const [applicationArtifactId] = useState(readApplicationArtifactId);
  const inApplication = applicationArtifactId !== null;
  const theme = useReviewTheme();
  const initialLocation = useMemo(() => {
    const location = readReviewLocation();
    return applicationArtifactId === null ? location : {
      ...location,
      artifactId: applicationArtifactId,
      mode: "interact" as const,
      path: null,
      versionId: null,
      view: "focus" as const,
    };
  }, [applicationArtifactId]);
  const initialProjectId = initialLocation.projectId
    ?? projects.find((project) => project.archivedAt === null)?.id
    ?? projects[0]?.id
    ?? "";
  const [projectId, setProjectId] = useState(initialProjectId);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(
    initialLocation.artifactId,
  );
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    initialLocation.versionId,
  );
  // An address that names a version is a link to exactly that version.
  const [exactVersionId, setExactVersionId] = useState(initialLocation.versionId);
  // The person knows that this version is not the current one.
  const [acknowledged, setAcknowledged] = useState<VersionPair | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(
    initialLocation.path,
  );
  // The `#name` belongs to one page. Another page opens at its start.
  const pageKey = `${selectedArtifactId} ${selectedPath}`;
  const [namedView, setNamedView] = useState(() => ({fragment: readFragment(), pageKey}));
  const fragment = namedView.pageKey === pageKey ? namedView.fragment : "";
  const pageFragment = useMemo(() => ({
    onChange: (changed: string) => setNamedView({fragment: changed, pageKey}),
    value: fragment,
  }), [fragment, pageKey]);
  const [modeOverride, setModeOverride] = useState(initialLocation.mode);
  const [reviewModeRestoration, setReviewModeRestoration] = useState(0);
  const [detailRecord, setDetails] = useState<ArtifactDetails | null>(null);
  const details = detailRecord?.artifact.id === selectedArtifactId
    && detailRecord.artifact.projectId === projectId ? detailRecord : null;
  const [versions, setVersions] = useState<readonly VersionListItem[]>([]);
  const comparison = useVersionComparison(
    projectId, selectedArtifactId, versions, details?.artifact.currentVersionId,
  );
  const [loadedVersion, setSelectedVersion] = useState<ArtifactVersion | null>(null);
  // Never display old bytes or link controls while the new URL is loading.
  const selectedVersion = details?.current.version.id === selectedVersionId
    ? details.current
    : details !== null && loadedVersion?.version.id === selectedVersionId
      && loadedVersion.version.artifactId === selectedArtifactId ? loadedVersion : null;
  const currentVersionId = details?.artifact.currentVersionId ?? null;
  // Only an exact link and an earlier version stay in the address, so a reload
  // of an ordinary address shows the current version.
  const addressVersionId = selectedVersionId === exactVersionId
      || selectedVersionId !== currentVersionId
    ? selectedVersionId
    : null;
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<Error | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("comments");
  const [opening, setOpening] = useState(false);
  const [focusMode, setFocusMode] = useState(initialLocation.view === "focus");
  const [focusCommentsOpen, setFocusCommentsOpen] = useState(() => window.history.state === "review-comments");
  const sheetLocation = useRef<string | null>(focusCommentsOpen ? documentAddress() : null);
  // The page of an installed artifact starts without the controls over it.
  const [focusControlsCollapsed, setFocusControlsCollapsed] = useState(
    () => inApplication && isInstalledWindow(),
  );
  const [focusOptionsOpen, setFocusOptionsOpen] = useState(false);
  const [headerOptionsOpen, setHeaderOptionsOpen] = useState(false);
  const [artifactDialog, setArtifactDialog] = useState<ArtifactDialog | null>(null);
  const [startDialog, setStartDialog] = useState<"compare" | "connect" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const clearNotice = useCallback(() => setNotice(null), []);
  const [focusControlsInstant, setFocusControlsInstant] = useState(false);
  // Markdown Preview or Source; kept while moving between versions and files.
  const [markdownSourceView, setMarkdownSourceView] = useState(false);
  const [htmlAnnotateModeActive, setHtmlAnnotateModeActive] = useState(
    initialLocation.mode === "annotate",
  );
  // History restores the URL's mode; refreshing details preserves manual choices.
  const reviewModeContext = `${projectId}:${selectedArtifactId}:${modeOverride}:${reviewModeRestoration}`;
  const reviewModeInitializationRef = useRef({
    context: reviewModeContext,
    initialized: initialLocation.mode !== null,
  });
  const workspaces = useWorkspaceChoices(session.capabilities.workspaces);
  const changeHtmlAnnotateMode = useCallback((
    active: boolean | ((current: boolean) => boolean),
  ): void => {
    reviewModeInitializationRef.current.initialized = true;
    setHtmlAnnotateModeActive(active);
  }, []);
  useEffect(() => {
    const initialization = reviewModeInitializationRef.current;
    if (initialization.context !== reviewModeContext) {
      initialization.context = reviewModeContext;
      initialization.initialized = modeOverride !== null;
      setHtmlAnnotateModeActive(modeOverride === "annotate");
    }
    if (
      !initialization.initialized
      && details?.artifact.id === selectedArtifactId
      && details.artifact.projectId === projectId
    ) {
      initialization.initialized = true;
      setHtmlAnnotateModeActive(details.artifact.reviewMode === "annotate");
    }
  }, [details, modeOverride, projectId, reviewModeContext, selectedArtifactId]);
  const openedForSelection = useRef(false);
  const focusCommentsButtonRef = useRef<HTMLButtonElement>(null);
  const focusAccessRef = useRef<HTMLButtonElement>(null);
  const headerAccessRef = useRef<HTMLButtonElement>(null);
  const focusOptionsButtonRef = useRef<HTMLButtonElement>(null);
  const headerOptionsButtonRef = useRef<HTMLButtonElement>(null);
  const focusControlsRestoreRef = useRef<HTMLButtonElement>(null);
  const focusBarRef = useRef<HTMLDivElement>(null);
  const focusMenuMarkRef = useRef<HTMLSpanElement>(null);
  const activePath = selectedPath ?? selectedVersion?.manifest.entryPath ?? null;
  // One file needs no list of files. A path that this version lacks does.
  const filesOfVersion = selectedVersion === null ? null
    : selectedVersion.manifest.entries.length > 1
      || !selectedVersion.manifest.entries.some(({path}) => path === activePath);
  // Keep the last answer while the next version loads, so no tab moves.
  const [hasFileList, setHasFileList] = useState(false);
  if (filesOfVersion !== null && filesOfVersion !== hasFileList) setHasFileList(filesOfVersion);
  const editor = useSelectionEditor(
    session.principal.id, selectedArtifactId, selectedVersionId, activePath,
  );
  const targeting = editor.active !== null && inspectorTab === "comments";
  const {
    catalog: catalogPanelRef, catalogOpen, desktop, drawersMove, inspector: inspectorPanelRef, inspectorOpen,
    leaving, overlay, phone, preview: previewPanelRef, setCatalogOpen, setInspectorOpen,
  } = useReviewPanels({focusMode, targeting});
  const commentsInspectorRef = useRef<ReviewCommentsInspectorHandle>(null);
  // In full screen, the comments get a card over the page and no panel.
  const cardFits = useSyncExternalStore(subscribeToCardWidth, () => cardScreen.matches);
  const [selectionPlace] = useState(() => new PagePlace({followsSize: false}));
  const [markPlace] = useState(() => new PagePlace({followsSize: true}));
  const placeSelection = useCallback((box: PageBox) => selectionPlace.set(box), [selectionPlace]);
  const [chosenCard, setPageCard] = useState<PageCard | null>(null);
  const commentCardRef = useRef<HTMLElement>(null);
  const wide = useSyncExternalStore(subscribeToWidth, () => wideScreen.matches);
  const catalogResize = useReviewResizablePanel({
    defaultWidth: wide ? 260 : 248,
    maxWidth: catalogMaximumWidth,
    minWidth: catalogMinimumWidth,
    onClick: () => setCatalogOpen(false),
    onSnapClose: () => setCatalogOpen(false),
    onSnapOpen: () => setCatalogOpen(true),
    side: "left",
    storageKey: "artifact-review-catalog-width",
  });
  const inspectorResize = useReviewResizablePanel({
    defaultWidth: 320,
    maxWidth: inspectorMaximumWidth,
    minWidth: inspectorMinimumWidth,
    onClick: () => closeInspector(),
    onSnapClose: () => setInspectorOpen(false),
    onSnapOpen: () => setInspectorOpen(true),
    side: "right",
    storageKey: "artifact-review-inspector-width",
  });
  const followCommentVersion = useCallback((versionId: string): void => {
    setDetailError(null);
    setSelectedVersionId(versionId);
    setSelectedPath(null);
  }, []);
  // No open artifact means the library. An installed artifact has no library.
  const inLibrary = selectedArtifactId === null && !inApplication;
  const lastOpenedId = useRef(selectedArtifactId);
  const libraryRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selectedArtifactId !== null) lastOpenedId.current = selectedArtifactId;
  }, [selectedArtifactId]);
  const wasInLibrary = useRef(inLibrary);
  useEffect(() => {
    if (wasInLibrary.current === inLibrary) return;
    wasInLibrary.current = inLibrary;
    const place = inLibrary
      ? libraryRef.current?.querySelector<HTMLElement>('[data-result][aria-current="true"]')
      : previewPanelRef.current;
    place?.focus({preventScroll: true});
  }, [inLibrary, previewPanelRef]);
  const catalog = useArtifactCatalog(
    projectId, details, inLibrary || (catalogOpen && !focusMode), session.principal,
  );
  const {changeProject: changeCatalogProject, items: catalogItems, keepSearch, setFolderFilter} = catalog;
  const otherProjects = useOtherProjects(projects, projectId, catalog);
  /** The project of the search that found an artifact of another project. */
  const searchedFrom = useRef<string | null>(null);
  const folderSteps = useFolderSteps(setFolderFilter);
  const comments = useReviewComments({
    onCurrentVersion: (versionId) => void checkCurrentVersion(versionId),
    onOpenChanged: catalog.changeOpenComments,
    activePath,
    artifactId: selectedArtifactId,
    openPath: (path) => selectManifestPath(path),
    onVersionChanged: followCommentVersion,
    openOther: (thread) => openThread({...thread, threadId: thread.id}),
    projectId,
    showsOthers: selectedVersionId === currentVersionId && versions.length > 1,
    versionId: selectedVersionId,
    versions,
  });
  const {otherThreads, threads: versionThreads} = comments;
  const shownThreads = useMemo(() => [...versionThreads, ...otherThreads], [otherThreads, versionThreads]);
  const commentMentions = useCommentMentions({
    artifactId: selectedArtifactId,
    principalId: session.principal.id,
    projectId,
    threads: shownThreads,
  });
  /** The comment that the person opened on its own version. */
  const [requestedThread, setRequestedThread] = useState<PlacedThread | null>(null);
  const showRequestedThread = useEffectEvent((mention: PlacedThread): void => {
    const path = comments.threads.find(({id}) => id === mention.threadId)?.path ?? null;
    if (path !== null) selectManifestPath(path);
    comments.selectThread(mention.threadId);
    setRequestedThread(null);
  });
  const requestedThreadLoaded = requestedThread !== null && activePath !== null
    && requestedThread.artifactId === selectedArtifactId
    && comments.threads.some(({id}) => id === requestedThread.threadId);
  useEffect(() => {
    if (requestedThreadLoaded && requestedThread !== null) showRequestedThread(requestedThread);
  }, [requestedThread, requestedThreadLoaded]);
  const cardThread = chosenCard?.shows === "thread"
    ? shownThreads.find(({id}) => id === chosenCard.threadId) ?? null : null;
  // Another version, and a comment that someone removed, have no card.
  const pageCard = chosenCard === null || chosenCard.versionId !== selectedVersionId
    || (chosenCard.shows === "thread" && cardThread === null) ? null : chosenCard;
  const cardOpen = focusMode && cardFits && !focusCommentsOpen && (editor.active !== null || pageCard !== null);
  const listOpen = cardOpen && editor.active === null && pageCard?.shows === "list";
  const placeMark = (threadId: string, box: PageBox | null): void => {
    // A resolved comment has no mark, but its card stays where it is.
    const {state} = comments.threads.find(({id}) => id === threadId) ?? {};
    if (box !== null || state === "open") markPlace.set(box);
  };
  // The next page reports its own marks.
  useEffect(() => markPlace.set(null), [markPlace, pageKey, selectedVersionId]);
  const pageData = usePageData(projectId, selectedArtifactId);
  const managesPage = details !== null && mayChangeRestriction(session.principal, details.artifact);
  const pageReport = usePageReport({
    artifactId: selectedArtifactId,
    projectId,
    reports: managesPage && selectedVersionId === currentVersionId,
    versionId: selectedVersionId,
  });
  useRecordedView(projectId, details?.artifact.id ?? null);
  const [typedFields] = useState(() => new PageTypedFields());
  const checkingVersion = useRef(false);
  const applicationWindow = useApplicationWindow(inApplication ? details?.artifact ?? null : null);
  /** Move the focus to the comments in the bar, or to More when no comment is open. */
  const focusBar = useCallback((): void => {
    (focusCommentsButtonRef.current ?? focusOptionsButtonRef.current)?.focus({preventScroll: true});
  }, []);
  const [shareRequest, setShareRequest] = useState<ShareRequest | null>(null);
  const clearShareRequest = useCallback(() => setShareRequest(null), []);
  const openCommentCount = shownThreads.filter(
    (thread) => thread.state === "open",
  ).length;

  // Browser agent tools (WebMCP): the ref hands the adapter live view state
  // each render; registration itself lives entirely in webmcp.tsx.
  const webmcpRef = useRef<WebmcpBindings>({
    getSnapshot: () => webmcpSnapshot(),
    openArtifact: () => undefined,
    reloadComments: () => Promise.resolve(),
  });
  const webmcpSnapshot = (): ReturnType<WebmcpBindings["getSnapshot"]> => ({
    artifact: details === null ? null : {
      currentVersionId: details.artifact.currentVersionId,
      id: details.artifact.id,
      name: details.artifact.name,
    },
    loading: detailLoading || comments.loading
      || (selectedArtifactId !== null && selectedVersion === null),
    projectId,
    projectName: projects.find((project) => project.id === projectId)?.name ?? null,
    replies: comments.repliesByThread,
    threads: comments.threads,
    version: selectedVersion === null ? null : {
      createdAt: selectedVersion.version.createdAt,
      id: selectedVersion.version.id,
    },
  });
  webmcpRef.current = {
    getSnapshot: webmcpSnapshot,
    openArtifact: (artifactId, versionId) => {
      setDetailError(null);
      setSelectedArtifactId(artifactId);
      setSelectedVersionId(versionId);
      setSelectedPath(null);
    },
    reloadComments: comments.reload,
  };
  useWebmcp(webmcpRef);

  const selectedProject = projects.find((project) => project.id === projectId) ?? null;
  const selectedIndex = catalogItems.findIndex(
    ({artifact}) => artifact.id === selectedArtifactId,
  );
  const selectedItem = selectedIndex < 0 ? null : catalogItems[selectedIndex] ?? null;
  const [detailAttempt, setDetailAttempt] = useState(0);
  const filteredOut = details !== null && selectedIndex < 0 && !catalog.loading
    && catalog.error === null && catalog.constrained && catalog.nextCursor === null;
  const titleArtifactName = details?.artifact.name ?? selectedItem?.artifact.name ?? null;
  const titleProjectName = selectedProject === null ? null : projectName(selectedProject);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = reviewDocumentTitle(titleArtifactName, titleProjectName);
    return () => {
      document.title = previousTitle;
    };
  }, [titleArtifactName, titleProjectName]);

  useEffect(() => {
    if (selectedArtifactId === null || projectId === "") {
      setDetails(null);
      setVersions([]);
      setSelectedVersion(null);
      return undefined;
    }
    let current = true;
    setDetailLoading(true);
    setDetailError(null);
    void (async () => {
      try {
        const [loadedDetails, loadedVersions] = await Promise.all([
          api.artifact(projectId, selectedArtifactId),
          api.versions(projectId, selectedArtifactId),
        ]);
        if (!current) return;
        setDetails(loadedDetails);
        setVersions(loadedVersions);
        setSelectedVersionId((selected) => {
          return selected ?? loadedDetails.current.version.id;
        });
      } catch (caught) {
        if (!current) return;
        setDetails(null);
        setVersions([]);
        setSelectedVersion(null);
        setDetailError(
          caught instanceof Error ? caught : new Error(t("Artifact details failed.")),
        );
      } finally {
        if (current) setDetailLoading(false);
      }
    })();
    return () => {
      current = false;
    };
  }, [detailAttempt, projectId, selectedArtifactId]);

  // An address without a version, also one of the browser history, shows the
  // current version.
  useEffect(() => {
    if (selectedVersionId === null && currentVersionId !== null) {
      setSelectedVersionId(currentVersionId);
    }
  }, [currentVersionId, selectedVersionId]);

  const shownVersion = useRef(selectedVersionId);
  useEffect(() => {
    shownVersion.current = selectedVersionId;
  }, [selectedVersionId]);

  const activeArtifact = useRef(selectedArtifactId);
  useEffect(() => {
    activeArtifact.current = selectedArtifactId;
    return () => { activeArtifact.current = null; };
  }, [selectedArtifactId]);

  const refreshLinkedDetails = useCallback(async (): Promise<void> => {
    if (selectedArtifactId === null || projectId === "") return;
    try {
      const latest = await api.artifact(projectId, selectedArtifactId);
      if (activeArtifact.current === selectedArtifactId) setDetails(latest);
    } catch {
      // Ambient freshness never replaces the last readable artifact state.
    }
  }, [projectId, selectedArtifactId]);

  useCommentPoll(
    refreshLinkedDetails,
    session.capabilities.linkedArtifacts && details?.sourceBinding !== undefined,
  );

  useEffect(() => {
    if (
      details === null
      || details.artifact.id !== selectedArtifactId
      || selectedArtifactId === null
      || selectedVersionId === null
    ) {
      setSelectedVersion(null);
      return undefined;
    }
    if (selectedVersionId === details.current.version.id) {
      setSelectedVersion(details.current);
      return undefined;
    }
    // Metadata changes never invalidate immutable bytes, focus or scroll.
    if (selectedVersion?.version.id === selectedVersionId) return undefined;
    let current = true;
    setSelectedVersion(null);
    void (async () => {
      try {
        const loaded = await api.version(
          projectId,
          selectedArtifactId,
          selectedVersionId,
        );
        if (current) setSelectedVersion(loaded);
      } catch (caught) {
        if (!current) return;
        setDetailError(
          caught instanceof Error ? caught : new Error(t("Version loading failed.")),
        );
      }
    })();
    return () => {
      current = false;
    };
  }, [details, projectId, selectedArtifactId, selectedVersionId, selectedVersion?.version.id]);

  useEffect(() => {
    if (inApplication) {
      const {pathname, search} = window.location;
      window.history.replaceState(window.history.state, "", `${pathname}${search}${fragment}`);
      return;
    }
    const href = reviewHref({
      artifactId: selectedArtifactId,
      mode: modeOverride,
      path: selectedPath,
      projectId,
      versionId: addressVersionId,
      view: focusMode ? "focus" : null,
    }, fragment);
    window.history.replaceState(window.history.state, "", href);
    // A failed or incomplete navigation must not displace the last usable return link.
    if (selectedArtifactId !== null && selectedVersion === null) return;
    if (selectedPath !== null && !selectedVersion?.manifest.entries.some(({path}) => path === selectedPath)) return;
    rememberReview({
      file: activePath,
      href,
      number: selectedVersion?.version.number ?? null,
      principalId: session.principal.id,
    });
  }, [
    activePath, addressVersionId, focusMode, fragment, inApplication, modeOverride, projectId, selectedArtifactId, selectedPath,
    selectedVersion, session.principal.id,
  ]);

  // A phone's Back gesture dismisses a discussion before leaving its target.
  // Keep these entries local to browser history so copying a link still opens
  // the document. Returning to an unchanged URL must not reset the page mode.
  const openCommentsPanel = (): void => {
    setPageCard(null);
    if (desktop && !inApplication) {
      openPanelBesidePage("comments");
      return;
    }
    if (phoneScreen.matches && !focusCommentsOpen && window.history.state !== "review-comments") {
      sheetLocation.current = documentAddress();
      window.history.pushState("review-comments", "");
    }
    setFocusCommentsOpen(true);
  };
  const openFocusComments = (): void => {
    if (!cardFits) {
      openCommentsPanel();
      return;
    }
    // The text of a new comment stays as a draft.
    if (editor.active !== null) editor.close(editor.active);
    selectionPlace.set(null);
    setPageCard({shows: "list", versionId: selectedVersionId});
  };
  const showCommentCard = (threadId: string): void => {
    if (editor.active !== null) editor.close(editor.active);
    setPageCard({shows: "thread", threadId, versionId: selectedVersionId});
  };
  const closePageCard = (): void => {
    if (listOpen) {
      if (barHidden) focusControlsRestoreRef.current?.focus({preventScroll: true});
      else focusBar();
    }
    if (pageCard?.shows === "thread") comments.selectThread(null);
    setPageCard(null);
  };
  const leaveCard = useEffectEvent((): void => {
    if (!focusMode || focusCommentsOpen || (editor.active === null && pageCard === null)) return;
    if (editor.active !== null) openedForSelection.current = true;
    openCommentsPanel();
  });
  useEffect(() => {
    // The person rotated a tablet. The sheet continues with the same draft.
    if (!cardFits) leaveCard();
  }, [cardFits]);
  /** The panel has what the card shows. It has only the draft of a note. */
  const continuesInPanel = editor.active !== null || (pageCard !== null && pageCard.shows !== "note");
  const composeNote = (): void => {
    if (focusMode && cardFits && !focusCommentsOpen) {
      if (editor.active === null) {
        selectionPlace.set(null);
        setPageCard({shows: "note", versionId: selectedVersionId});
      }
      window.requestAnimationFrame(() => commentCardRef.current?.querySelector("textarea")?.focus());
      return;
    }
    openPagePanel("comments");
    window.requestAnimationFrame(() => commentsInspectorRef.current?.compose());
  };
  const shownAddress = useRef<string | null>(null);
  useEffect(() => {
    shownAddress.current = documentAddress();
  });
  const restoreReview = useEffectEvent((event: PopStateEvent) => {
    const sameDocument = sheetLocation.current === documentAddress();
    if (sameDocument && (event.state === "review-comments" || focusCommentsOpen)) {
      setFocusCommentsOpen(event.state === "review-comments");
      if (event.state !== "review-comments") {
        openedForSelection.current = false;
        focusBar();
      }
      return;
    }
    // The person changed only the name in the address, or went back to one.
    const hash = readFragment();
    if (hash !== fragment && documentAddress() === shownAddress.current) {
      setNamedView({fragment: hash, pageKey});
      return;
    }
    if (inApplication) {
      setSelectedPath(null);
      return;
    }
    const restored = readReviewLocation();
    setNamedView({fragment: hash, pageKey: `${restored.artifactId} ${restored.path}`});
    if (restored.projectId !== null) {
      // A result of another project returns to the search that found it.
      if (restored.projectId !== projectId) {
        if (otherProjects.wanted) keepSearch();
        else changeCatalogProject();
      }
      setProjectId(restored.projectId);
    }
    if (restored.artifactId === null) searchedFrom.current = null;
    if (restored.artifactId === null) folderSteps.follow(event);
    if (phoneScreen.matches) {
      setCatalogOpen(event.state === "review-catalog");
      setInspectorOpen(false);
    }
    setFocusCommentsOpen(event.state === "review-comments");
    setSelectedArtifactId(restored.artifactId);
    setModeOverride(restored.mode);
    setReviewModeRestoration((restoration) => restoration + 1);
    setExactVersionId(restored.versionId);
    setSelectedVersionId(restored.versionId
      ?? (restored.artifactId === selectedArtifactId ? currentVersionId : null));
    setSelectedPath(restored.path);
    setFocusMode(restored.view === "focus");
    // The card over the page had this comment. The panel continues with it.
    if (cardOpen && restored.view !== "focus" && continuesInPanel) setInspectorOpen(true);
    setPageCard(null);
  });
  useEffect(() => {
    const restore = (event: PopStateEvent) => restoreReview(event);
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  const openRawArtifact = async (): Promise<void> => {
    if (selectedArtifactId === null || selectedVersionId === null) return;
    const popup = window.open("about:blank", "_blank");
    if (popup === null) {
      setDetailError(new Error(t("Your browser blocked the new tab. Allow pop-ups for this server and try again.")));
      return;
    }
    popup.opener = null;
    setOpening(true);
    setDetailError(null);
    try {
      const issued = await api.contentSession(
        projectId,
        selectedArtifactId,
        selectedVersionId,
      );
      popup.location.replace(issued.bootstrapUrl);
    } catch (caught) {
      popup.close();
      if (activeArtifact.current !== selectedArtifactId) return;
      setDetailError(
        caught instanceof Error ? caught : new Error(t("Artifact opening failed.")),
      );
    } finally {
      setOpening(false);
    }
  };

  const canComment = selectedProject?.archivedAt === null
    && (
      (
        session.principal.kind === "human"
        && session.principal.authorizedByPrincipalId === null
      )
      || session.principal.capabilities.includes("comment:write")
    );
  const owned = details !== null && restrictsToSelf(session.principal, details.artifact);
  const canManageAccess = (
    (
      session.principal.kind === "human"
      && session.principal.authorizedByPrincipalId === null
    )
    || session.principal.capabilities.includes("artifact:manage:any")
  );
  const canManageArtifacts = selectedProject?.archivedAt === null && canManageAccess;
  const canDeleteAnyComment = isDirectAdministrator(session.principal) || session.principal.capabilities.includes("artifact:manage:any");
  const previewKind = reviewPreviewKind(selectedVersion, selectedPath);
  // Markdown Source shows the original text, which has no annotation surface.
  const annotationPaused = previewKind === "markdown" && markdownSourceView;
  const canToggleMode = (previewKind === "html" || previewKind === "markdown") && canComment;
  // An HTML page and a Markdown page report their scroll. Review reads the rest.
  const [readScroll] = useState(scrollReader);
  const scrollBar = useBarOnScroll({
    bar: focusBarRef,
    inUse: focusCommentsOpen || focusOptionsOpen || listOpen
      || (canToggleMode && htmlAnnotateModeActive && !annotationPaused),
    pageKey: `${pageKey} ${selectedVersionId}`,
  });
  const barHidden = focusControlsCollapsed || scrollBar.away;
  const showBarAgain = scrollBar.show;
  const download = reviewDownload(selectedVersion);
  const selectArtifact = useCallback((artifactId: string, versionId?: string): void => {
    setDetailError(null);
    setSelectedArtifactId(artifactId);
    setSelectedVersionId(versionId ?? null);
    setRequestedThread(null);
    setSelectedPath(null);
  }, []);
  /**
   * Show an artifact of a list. From the library, and from the catalog of a
   * phone, it fills the window. The panels stay around it when the person
   * chooses it in the catalog beside the page.
   */
  const openArtifact = useCallback((
    {currentVersionId: versionId, id: artifactId, projectId: nextProjectId}: ArtifactDetails["artifact"],
  ): void => {
    openedForSelection.current = false;
    const fullScreen = inLibrary || phoneScreen.matches;
    const href = reviewHref({
      artifactId,
      mode: modeOverride,
      path: null,
      projectId: nextProjectId,
      versionId: null,
      view: fullScreen ? "focus" : null,
    });
    if (fullScreen && !inLibrary) window.history.replaceState("review-catalog", "");
    // A second click on the open artifact must not add a step to Back.
    if (new URL(href, window.location.origin).href !== documentAddress()) {
      window.history.pushState(null, "", href);
    }
    if (nextProjectId !== projectId) {
      searchedFrom.current ??= projectId;
      keepSearch();
      setProjectId(nextProjectId);
    }
    selectArtifact(artifactId, versionId);
    if (!fullScreen) return;
    if (phoneScreen.matches) setCatalogOpen(false);
    setFocusCommentsOpen(false);
    setFocusControlsCollapsed(false);
    setFocusMode(true);
    previewPanelRef.current?.focus({preventScroll: true});
  }, [inLibrary, keepSearch, modeOverride, previewPanelRef, projectId, selectArtifact, setCatalogOpen]);
  const selectProject = (nextProjectId: string, leaveCatalog = changeCatalogProject): void => {
    searchedFrom.current = null;
    if (nextProjectId !== projectId) {
      leaveCatalog();
      setSelectedArtifactId(null);
      setSelectedVersionId(null);
      setSelectedPath(null);
      setFocusMode(false);
      lastOpenedId.current = null;
    }
    setProjectId(nextProjectId);
  };
  const selectManifestPath = (path: string): void => {
    if (path === activePath) return;
    if (inApplication) window.history.pushState(null, "");
    else window.history.pushState(null, "", reviewHref({
      artifactId: selectedArtifactId,
      mode: modeOverride,
      path,
      projectId,
      versionId: addressVersionId,
      view: focusMode ? "focus" : null,
    }));
    setSelectedPath(path);
  };
  const changeTags = async (tags: readonly string[]): Promise<void> => {
    if (details === null) return;
    const changed = await api.changeTags(
      details.artifact.projectId,
      details.artifact.id,
      details.artifact.currentVersionId,
      tags,
      crypto.randomUUID(),
    );
    updateArtifact(changed.artifact);
  };
  const renameArtifact = async (name: string): Promise<void> => {
    if (details === null) return;
    const {artifact} = details;
    const stored = await api.renameArtifact(artifact.projectId, artifact.id, name);
    setDetails((current) => current?.artifact.id === artifact.id
      ? {...current, artifact: {...current.artifact, name: stored}}
      : current);
    catalog.renameArtifact(artifact.id, stored);
  };
  const updateArtifact = (artifact: ArtifactDetails["artifact"]): void => {
    setDetails((current) => current?.artifact.id === artifact.id
      ? {...current, artifact}
      : current);
    catalog.replaceArtifact(artifact);
  };
  const refreshRelease = async (): Promise<void> => {
    if (selectedArtifactId === null) return;
    const [latest, history] = await Promise.all([
      api.artifact(projectId, selectedArtifactId),
      api.versions(projectId, selectedArtifactId),
    ]);
    if (activeArtifact.current !== selectedArtifactId) return;
    setDetails(latest);
    setVersions(history);
    updateArtifact(latest.artifact);
  };
  /** Read the current version again and show it, unless the person moved on. */
  const showCurrentVersion = async (typed: "drop" | "keep"): Promise<void> => {
    if (selectedArtifactId === null) return;
    const [latest, history] = await Promise.all([
      api.artifact(projectId, selectedArtifactId),
      api.versions(projectId, selectedArtifactId),
    ]);
    if (typed === "keep" && activePath !== null) {
      await typedFields.keep({artifactId: selectedArtifactId, path: activePath});
    }
    if (activeArtifact.current !== selectedArtifactId) return;
    const {current} = latest;
    setDetails(latest);
    setVersions(history);
    updateArtifact(latest.artifact);
    if (shownVersion.current !== selectedVersionId) return;
    setExactVersionId(null);
    setSelectedVersionId(current.version.id);
    setSelectedPath((path) =>
      current.manifest.entries.some((entry) => entry.path === path) ? path : null
    );
  };
  const openPublishedVersion = async (): Promise<void> => {
    if (selectedArtifactId === null) return;
    try {
      await showCurrentVersion("drop");
    } catch {
      if (activeArtifact.current !== selectedArtifactId) return;
      setDetailError(new Error(t("The page published a new version, but Artifact Lib could not open it. Reload this tab.")));
    }
  };
  const openNewVersion = async (): Promise<void> => {
    setDetailError(null);
    try {
      await showCurrentVersion("keep");
    } catch {
      setDetailError(new Error(t("Artifact Lib could not open the current version. Try again.")));
    }
  };
  /**
   * React to the current version that each poll reports. A page that the person
   * uses changes to the new version. A version that the person comments on, and
   * a version of an exact link, stay open with a notice.
   */
  const checkCurrentVersion = async (reported: string): Promise<void> => {
    if (currentVersionId === null || reported === currentVersionId || checkingVersion.current) return;
    checkingVersion.current = true;
    const follows = selectedVersionId === currentVersionId
      && selectedVersionId !== exactVersionId
      && !htmlAnnotateModeActive
      && editor.active === null
      && pageActions.confirmation === null
      && !pageData.asking
      && !isWritingInReview();
    try {
      await (follows ? showCurrentVersion("keep") : refreshRelease());
    } catch {
      // The next poll tries again. The open version stays readable.
    } finally {
      checkingVersion.current = false;
    }
  };
  const transferOwnership = async (ownerPrincipalId: string): Promise<void> => {
    if (details === null) return;
    const {artifact} = details;
    try {
      const changed = await api.transferOwnership(
        artifact.projectId, artifact.id, artifact.currentVersionId, ownerPrincipalId, crypto.randomUUID(),
      );
      updateArtifact(changed.artifact);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "IDENTITY_NOT_FOUND") {
        throw new Error(
          t("That person is no longer an active member, so they cannot own this artifact. Choose another member."),
          {cause: caught},
        );
      }
      if (caught instanceof ApiError && caught.status === 409) {
        try {
          await refreshRelease();
        } catch (failure) {
          throw new Error(t("The artifact changed. We couldn’t reload it. Refresh the page before changing the owner."), {cause: failure});
        }
        throw new Error(
          t("This artifact changed while you were choosing. Review the latest version and try again."),
          {cause: caught},
        );
      }
      throw caught;
    }
  };
  const openPagePanel = (panel: OpenPanel): void => {
    if (panel === "connect" || panel === "compare") setStartDialog(panel);
    else if (panel !== "comments") {
      if (focusMode) showFocusControls();
      setShareRequest(panel === "people" ? "access" : "overview");
    } else if (focusMode) openFocusComments();
    else {
      if (phoneScreen.matches) setCatalogOpen(false);
      setInspectorTab("comments");
      setInspectorOpen(true);
    }
  };
  const annotating = htmlAnnotateModeActive && !annotationPaused;
  const passageChoice = usePassageChoice(annotating, editor.active !== null);
  const showSelection = (selection: PageSelection | null): void => {
    editor.receive(selection);
    if (editor.isPending()) return;
    if (selection !== null) passageChoice.select(selection);
    if (selection === null) {
      if (openedForSelection.current) {
        // The sheet opened only for this comment, so the page returns.
        if (focusMode) closeFocusComments();
      }
      openedForSelection.current = false;
      return;
    }
    setInspectorTab("comments");
    setPageCard(null);
    if (focusMode) {
      if (cardFits && !focusCommentsOpen) return;
      if (!focusCommentsOpen) openedForSelection.current = true;
      openFocusComments();
    } else {
      if (phoneScreen.matches) setCatalogOpen(false);
      setInspectorOpen(true);
    }
  };
  const pageSelections = useRef(0);
  const pageActions = usePageActions(selectedArtifactId, openPagePanel, {
    allowed: canComment && activePath !== null,
    open: (target) => {
      if (target === null) {
        composeNote();
        return;
      }
      if (activePath === null) return;
      // The page names the target and not its place.
      selectionPlace.set(null);
      // The selections of the preview have positive numbers.
      pageSelections.current -= 1;
      showSelection({
        anchor: anchorOfTarget(target),
        edit: () => undefined,
        keys: [],
        path: activePath,
        serial: pageSelections.current,
      });
    },
    post: (body, target, idempotencyKey) =>
      comments.submit(
        body,
        proposedAnchor(target),
        target === null ? null : activePath,
        idempotencyKey,
      ),
  }, {
    allowed: selectedProject?.archivedAt === null,
    open: () => void openPublishedVersion(),
  });
  const hiddenButtons = useHiddenPanelButtons(
    selectedArtifactId, pageData.runtime, previewKind === "html",
  );
  /** The person can read what the page keeps for everyone. */
  const keepsData = pageData.runtime?.viewer.manager === true && !pageData.asMember
    && Object.keys(pageData.runtime.declaration?.data?.collections ?? {}).length > 0;
  // A page that does not ask for its data reads no declaration. The menu needs it.
  const menuOpen = focusOptionsOpen || headerOptionsOpen;
  const {load: loadPageData, runtime: pageRuntime} = pageData;
  useEffect(() => {
    if (menuOpen && pageRuntime === null) loadPageData().catch(() => undefined);
  }, [loadPageData, menuOpen, pageRuntime]);
  const storedData = useStoredData({
    artifactId: selectedArtifactId, projectId, session: pageData,
    shown: focusMode || !inspectorOpen ? null : inspectorTab,
  });
  // The open tab stays after a person deletes the last record in its table.
  const hasData = storedData.error !== null || (storedData.stored !== null
    && (inspectorTab === "data" || storedData.stored.collections.length > 0))
    || (inspectorTab === "data" && keepsData);
  const {comments: commentsHidden, people: peopleHidden, share: shareHidden} = hiddenButtons;
  // The number agrees with the Comments tab, which a page can hide.
  const inspectorBadge = commentsHidden ? 0 : openCommentCount;
  useEffect(() => {
    // The panel must not open on a tab that has no button.
    if (commentsHidden) setInspectorTab((tab) => tab === "comments" ? "details" : tab);
  }, [commentsHidden]);
  useEffect(() => {
    // The next artifact can have no data, and its panel has no Data tab.
    if (!hasData) setInspectorTab((tab) => tab === "data" ? "details" : tab);
  }, [hasData]);
  const showButtons = commentsHidden || peopleHidden || shareHidden ? (
    <button className="as-button" onClick={hiddenButtons.showAgain} type="button">
      {t("Show the buttons")}
    </button>
  ) : null;
  const share = {
    accessConcealed: peopleHidden,
    canManageAccess,
    concealed: shareHidden,
    inApplication,
    onRequestOpened: clearShareRequest,
    principal: session.principal,
    details,
    fragment,
    initialMode: modeOverride,
    onArtifactChanged: updateArtifact,
    onRefresh: refreshRelease,
    selectedPath,
    selectedVersion,
    supportsMode: previewKind === "html" || previewKind === "markdown",
  };
  const artifactName = titleArtifactName === null ? null : (
    <ArtifactName
      key={selectedArtifactId}
      name={titleArtifactName}
      onRename={details !== null && canManageArtifacts ? renameArtifact : null}
    />
  );
  /** The icon stays without its action when the page hides the people panel. */
  const accessControl = (anchor: RefObject<HTMLButtonElement | null>) => details === null ? null
    : peopleHidden ? <AccessMark access={details.artifact.accessSetting} owned={owned} /> : (
      <AccessButton
        access={details.artifact.accessSetting}
        anchor={anchor}
        canChange={canManageAccess}
        disabled={selectedVersion === null}
        onOpen={() => setShareRequest("access")}
        owned={owned}
      />
    );
  // Comment and the number are one control, and a number of zero says nothing.
  // Without Comment, this button is the only way in the bar to the discussion.
  const commentsShown = focusCommentsOpen || listOpen;
  const showsCommentsButton = (commentsShown || !commentsHidden)
    && (openCommentCount > 0 || !canToggleMode);
  const makeVersionCurrent = async (
    versionId: string,
    expectedCurrentVersionId: string,
  ): Promise<boolean> => {
    if (details === null) return false;
    setDetailError(null);
    try {
      // Keep both the release and its manifest consistent even if the follow-up
      // history request fails. The write still checks the confirmed current ID.
      const target = selectedVersion?.version.id === versionId
        ? selectedVersion
        : await api.version(projectId, details.artifact.id, versionId);
      const restored = await api.restore(
        details.artifact.projectId,
        details.artifact.id,
        expectedCurrentVersionId,
        versionId,
        crypto.randomUUID(),
      );
      if (activeArtifact.current !== selectedArtifactId) return true;
      updateArtifact(restored.artifact);
      setDetails((previous) => previous?.artifact.id === selectedArtifactId
        ? {...previous, current: target} : previous);
      // The person chose this version, so the page shows it, unless the person moved on.
      if (versionId !== selectedVersionId && shownVersion.current === selectedVersionId) {
        setExactVersionId(null);
        setSelectedVersionId(versionId);
        setSelectedPath((path) => target.manifest.entries.some((entry) => entry.path === path) ? path : null);
      }
      try {
        await refreshRelease();
      } catch {
        if (activeArtifact.current === selectedArtifactId) {
          setDetailError(new Error(t("The release changed, but history could not refresh. Reload to check the latest activity.")));
        }
      }
      return true;
    } catch (caught) {
      if (activeArtifact.current !== selectedArtifactId) return false;
      if (caught instanceof ApiError && caught.status === 409) {
        try {
          await refreshRelease();
        } catch {
          setDetailError(new Error(
            t("The current version changed. Nothing was updated. Reload this tab before you try again."),
          ));
          return false;
        }
        setDetailError(new Error(
          t("The current version changed. Your request was canceled. Check the updated versions before trying again."),
        ));
        return false;
      }
      setDetailError(
        caught instanceof Error ? caught : new Error(t("The version could not be made current.")),
      );
      return false;
    }
  };
  const acknowledgeVersion = (shown: string): void => {
    if (currentVersionId !== null) setAcknowledged({current: currentVersionId, shown});
  };
  const otherVersionIsCurrent = selectedVersion !== null && currentVersionId !== null
    && selectedVersionId !== currentVersionId
    && (acknowledged?.shown !== selectedVersionId || acknowledged.current !== currentVersionId);
  const openHistoryFile = (versionId: string, path: string): void => {
    window.history.pushState(null, "", reviewHref({
      artifactId: selectedArtifactId,
      mode: modeOverride,
      path,
      projectId,
      versionId,
      view: null,
    }));
    setDetailError(null);
    acknowledgeVersion(versionId);
    setSelectedVersionId(versionId);
    setSelectedPath(path);
    if (window.matchMedia("(max-width: 1180px)").matches) setInspectorOpen(false);
  };
  const captureLinkedArtifact = async (): Promise<void> => {
    if (details === null) return;
    setDetailLoading(true);
    setDetailError(null);
    try {
      const captured = await api.captureArtifact(
        details.artifact.projectId,
        details.artifact.id,
        details.artifact.currentVersionId,
        crypto.randomUUID(),
      );
      const [loadedDetails, loadedVersions] = await Promise.all([
        api.artifact(details.artifact.projectId, details.artifact.id),
        api.versions(details.artifact.projectId, details.artifact.id),
      ]);
      if (activeArtifact.current !== selectedArtifactId) return;
      setDetails(loadedDetails);
      setVersions(loadedVersions);
      setSelectedVersionId(captured.version.id);
      updateArtifact(loadedDetails.artifact);
    } catch (caught) {
      setDetailError(caught instanceof Error ? caught : new Error(t("Linked artifact capture failed.")));
    } finally {
      setDetailLoading(false);
    }
  };
  const openLinkedArtifact = async (): Promise<void> => {
    if (details === null) return;
    const popup = window.open("about:blank", "_blank");
    setDetailError(null);
    try {
      const issued = await api.liveSession(details.artifact.projectId, details.artifact.id);
      if (popup === null) window.location.assign(issued.bootstrapUrl);
      else {
        popup.opener = null;
        popup.location.replace(issued.bootstrapUrl);
      }
    } catch (caught) {
      popup?.close();
      setDetailError(caught instanceof Error ? caught : new Error(t("Live artifact opening failed.")));
    }
  };
  const tombstoneArtifact = async (): Promise<boolean> => {
    if (details === null) return false;
    setDetailError(null);
    try {
      await api.deleteArtifact(
        details.artifact.projectId,
        details.artifact.id,
        details.artifact.currentVersionId,
        crypto.randomUUID(),
      );
      if (activeArtifact.current !== selectedArtifactId) return true;
      catalog.removeArtifact(details.artifact.id);
      setNotice(t("“{name}” was deleted.", {name: details.artifact.name}));
      setSelectedArtifactId(null);
      setSelectedVersionId(null);
      setSelectedPath(null);
      setFocusMode(false);
      setDetails(null);
      setVersions([]);
      return true;
    } catch (caught) {
      setDetailError(caught instanceof Error ? caught : new Error(t("Artifact deletion failed.")));
      return false;
    }
  };
  const enterFocusMode = useCallback((): void => {
    window.history.pushState(null, "", reviewHref({
      artifactId: selectedArtifactId,
      mode: modeOverride,
      path: selectedPath,
      projectId,
      versionId: addressVersionId,
      view: "focus",
    }, fragment));
    setFocusCommentsOpen(false);
    setFocusControlsCollapsed(false);
    setFocusMode(true);
  }, [addressVersionId, fragment, modeOverride, projectId, selectedArtifactId, selectedPath]);
  const exitFocusMode = useCallback((): void => {
    const href = reviewHref({
      artifactId: selectedArtifactId,
      mode: modeOverride,
      path: selectedPath,
      projectId,
      versionId: addressVersionId,
      view: null,
    }, fragment);
    if (inApplication) {
      // Review is outside the installed window, so the browser opens it.
      window.open(href, "_blank", "noopener");
      return;
    }
    if (phoneScreen.matches) setCatalogOpen(false);
    window.history.pushState(null, "", href);
    setFocusCommentsOpen(false);
    setPageCard(null);
    setFocusControlsCollapsed(false);
    setFocusMode(false);
  }, [
    addressVersionId, fragment, inApplication, modeOverride, projectId, selectedArtifactId, selectedPath,
    setCatalogOpen,
  ]);
  /** Give the page a frame and put a panel beside it. */
  const openPanelBesidePage = (tab: InspectorTab, anchor?: DetailsAnchor): void => {
    if (focusMode) exitFocusMode();
    if (inApplication) return;
    if (phoneScreen.matches) setCatalogOpen(false);
    setInspectorTab(tab);
    setInspectorOpen(true);
    window.requestAnimationFrame(() => {
      if (anchor !== undefined) {
        focusDetailsAnchor(inspectorPanelRef.current, anchor);
        return;
      }
      inspectorPanelRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?.focus({preventScroll: true});
    });
  };
  const closeInspector = (): void => {
    setInspectorOpen(false);
    window.requestAnimationFrame(() => {
      if (desktop) previewPanelRef.current?.querySelector<HTMLElement>('[data-open-panel="inspector"]')?.focus({preventScroll: true});
    });
  };
  const viewFiles = (): void => openPanelBesidePage("details", "files");
  const viewHistory = (): void => openPanelBesidePage("details", "history");
  const closeFocusComments = useCallback((): void => {
    openedForSelection.current = false;
    if (window.history.state === "review-comments" && sheetLocation.current === documentAddress()) {
      window.history.back();
    } else {
      setFocusCommentsOpen(false);
    }
    if (barHidden) focusControlsRestoreRef.current?.focus({preventScroll: true});
    else focusBar();
  }, [barHidden, focusBar]);
  const shortcuts = useReviewShortcuts((command) => {
    switch (command) {
      case "close":
        if (editor.active !== null) editor.close(editor.active);
        else if (cardOpen) closePageCard();
        else if (focusMode && focusCommentsOpen) closeFocusComments();
        else if (overlay === "inspector") setInspectorOpen(false);
        else if (overlay === "catalog") setCatalogOpen(false);
        else if (htmlAnnotateModeActive && (canToggleMode || detailLoading) && !annotationPaused) {
          changeHtmlAnnotateMode(false);
        }
        else if (focusMode && !inApplication) exitFocusMode();
        break;
      case "search":
        if (inApplication) break;
        if (!inLibrary) {
          if (focusMode) exitFocusMode();
          if (overlay === "inspector") setInspectorOpen(false);
          setCatalogOpen(true);
        }
        window.requestAnimationFrame(() => catalog.searchInput.current?.focus());
        break;
      case "comment":
        if (!canComment || selectedVersion === null) break;
        composeNote();
        break;
      case "focus":
        if (inApplication) break;
        if (focusMode) {
          exitFocusMode();
          // The card over the page had this comment. The panel continues with it.
          if (cardOpen && continuesInPanel) {
            setInspectorTab("comments");
            setInspectorOpen(true);
          }
        } else if (selectedVersion !== null) enterFocusMode();
        break;
      case "inspector":
        if (inLibrary) break;
        if (!focusMode) {
          if (inspectorOpen) closeInspector();
          else setInspectorOpen(true);
        }
        else if (focusCommentsOpen) closeFocusComments();
        else if (listOpen) closePageCard();
        else openFocusComments();
        break;
      case "catalog":
        if (!focusMode && !inLibrary) setCatalogOpen(!catalogOpen);
        break;
      case "previous":
      case "next": {
        if (inLibrary) {
          const rows = [...libraryRef.current?.querySelectorAll<HTMLElement>("[data-result]") ?? []];
          const shown = rows.findIndex((row) => row.getAttribute("aria-current") === "true");
          rows[shown + (command === "next" ? 1 : -1)]?.focus();
          break;
        }
        if (cardOpen) {
          const rows = [...commentCardRef.current?.querySelectorAll<HTMLElement>("[data-comment-row]") ?? []];
          const shown = rows.findIndex((row) => row === document.activeElement);
          rows[shown + (command === "next" ? 1 : -1)]?.focus();
          break;
        }
        if (inApplication || overlay === "inspector" || focusCommentsOpen || filteredOut) break;
        const next = catalogItems[selectedIndex + (command === "next" ? 1 : -1)];
        if (next !== undefined) selectArtifact(next.artifact.id, next.artifact.currentVersionId);
        break;
      }
    }
  });
  const covered = overlay !== null && !(overlay === "inspector" && targeting);
  const commentHint = annotationPaused
    ? t(markdownSourceAnnotationLabel)
    : annotating
    ? t("Select text or click an element to comment. Press Escape to use the page.")
    : t("Comment on a part of the page");
  const addComment = (className: string) => canToggleMode ? (
    <>
      <ReviewHint hint={commentHint}>
        <button
          aria-description={commentHint}
          aria-label={t("Add comment")}
          aria-pressed={annotating}
          className={className}
          data-active={annotating}
          disabled={annotationPaused}
          onClick={({detail}) => {
            changeHtmlAnnotateMode(!annotating);
            // A click without a pointer comes from the keyboard.
            if (!annotating) passageChoice.start(detail === 0 ? "keyboard" : "pointer");
          }}
          type="button"
        >
          <Icon icon={PencilIcon} />
          <span className="as-button__label">{t("Comment##the action")}</span>
        </button>
      </ReviewHint>
      <span className="as-visually-hidden" role="status">
        {annotationPaused ? t(markdownSourceAnnotationLabel) : !annotating ? null
          : passageChoice.hint === "keyboard" ? passageHintText("keyboard") : commentHint}
      </span>
    </>
  ) : null;
  const projectHref = projectAddress(projectId);
  /** Show the library, without a reload of the application. */
  const showLibrary = (): void => {
    openedForSelection.current = false;
    // A result of another project returns to the search that found it, as Back does.
    const origin = searchedFrom.current;
    searchedFrom.current = null;
    const returns = origin !== null && origin !== projectId && otherProjects.wanted;
    if (selectedArtifactId !== null) {
      window.history.pushState(null, "", returns ? projectAddress(origin) : projectHref);
    }
    if (returns) {
      keepSearch();
      setProjectId(origin);
    }
    setSelectedArtifactId(null);
    setSelectedVersionId(null);
    setSelectedPath(null);
    setDetailError(null);
    setCatalogOpen(false);
    setFocusCommentsOpen(false);
    setFocusMode(false);
  };
  const commentsAction = commentsShown ? t("Hide comments") : t("Show comments");
  const hideFocusControls = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    previewPanelRef.current?.focus({preventScroll: true});
    setFocusControlsCollapsed(true);
    if (event.detail === 0) {
      window.requestAnimationFrame(() => {
        focusControlsRestoreRef.current?.focus({preventScroll: true});
      });
    }
  };
  const showFocusControls = (): void => {
    showBarAgain();
    setFocusControlsCollapsed(false);
    window.requestAnimationFrame(focusBar);
  };
  useEffect(() => {
    if (!focusMode) return undefined;
    const revealFocusControls = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const isShortcut = (event.metaKey || event.ctrlKey)
        && !event.altKey
        && !event.shiftKey
        && (event.code === "Backslash" || event.key === "\\");
      if (
        !isShortcut
        || event.defaultPrevented
        || event.isComposing
        || target?.closest('[role="dialog"], [data-slot="popover-content"]')
      ) {
        return;
      }
      event.preventDefault();
      setFocusControlsInstant(true);
      setFocusControlsCollapsed(false);
      showBarAgain();
      window.requestAnimationFrame(() => {
        focusBar();
        window.requestAnimationFrame(() => setFocusControlsInstant(false));
      });
    };
    window.addEventListener("keydown", revealFocusControls);
    return () => window.removeEventListener("keydown", revealFocusControls);
  }, [focusBar, focusMode, showBarAgain]);
  const returnHome = (event: ReactMouseEvent<HTMLAnchorElement>): void => {
    if (
      event.button !== 0
      || event.metaKey
      || event.ctrlKey
      || event.shiftKey
      || event.altKey
    ) {
      return;
    }
    event.preventDefault();
    showLibrary();
  };
  const brandMark = (
    <a
      aria-label="Artifact Lib"
      className="as-catalog__brand"
      href={projectHref}
      onClick={returnHome}
      title={t("All artifacts")}
    >
      <AppMark className="as-catalog__brand-mark" />
    </a>
  );
  const brand = (
    <div className="as-catalog__context">
      {brandMark}
      {workspaces === null ? null : <ReviewWorkspaceName choices={workspaces} />}
      {projects.length === 1 ? (
        workspaces === null
          ? <AppName className="as-catalog__title" />
          : null
      ) : (
        <ReviewProjectPicker
          canCreate={mayCreateProject(session.principal)}
          onCreate={onCreateProject}
          onSelect={(nextProjectId) => selectProject(nextProjectId)}
          projects={projects}
          selectedProjectId={projectId}
        />
      )}
    </div>
  );
  /** Open the version that the comment is on, with the comment beside it. */
  const openThread = (mention: PlacedThread): void => {
    const href = reviewHref({
      artifactId: mention.artifactId,
      mode: null,
      path: null,
      projectId: mention.projectId,
      versionId: mention.versionId,
      view: null,
    });
    // The person got access to this project after the application started.
    if (!projects.some(({id}) => id === mention.projectId)) {
      window.location.assign(href);
      return;
    }
    if (new URL(href, window.location.origin).href !== documentAddress()) {
      window.history.pushState(null, "", href);
    }
    openedForSelection.current = false;
    if (mention.projectId !== projectId) {
      changeCatalogProject();
      setProjectId(mention.projectId);
    }
    setModeOverride(null);
    setExactVersionId(mention.versionId);
    selectArtifact(mention.artifactId, mention.versionId);
    setRequestedThread(mention);
    setFocusCommentsOpen(false);
    setFocusMode(false);
    if (phoneScreen.matches) setCatalogOpen(false);
    setInspectorTab("comments");
    setInspectorOpen(true);
  };
  const settingsLink = (
    <a
      aria-label={t("Open settings")}
      className="as-icon-button"
      href="/review/settings"
      title={t("Open settings")}
    >
      <Icon icon={SettingsIcon} />
    </a>
  );
  const headerActions = (
    <div className="as-header-actions">
      <ReviewMentions hasMembers={hasMembers} onOpen={openThread} />
      {isDirectHuman(session.principal) ? (
        <a aria-label={t("First steps")} className="as-icon-button" href={startAddress} title={t("First steps")}>
          <Icon icon={CompassIcon} />
        </a>
      ) : null}
      {settingsLink}
      {hasMembers ? <ReviewAccountMenu workspaces={workspaces} /> : null}
    </div>
  );
  /** What a person does to the artifact itself, in both ⋯ menus. */
  const artifactItems = details === null ? null : (
    <>
      {keepsData && !inApplication ? (
        <ReviewMoreItem icon={DatabaseIcon} onSelect={() => openPanelBesidePage("data")}>
          {t("Page data")}
        </ReviewMoreItem>
      ) : null}
      {canManageArtifacts ? (
        <ReviewMoreItem icon={TextCursorInputIcon} onSelect={() => setArtifactDialog("rename")}>
          {t("Rename")}
        </ReviewMoreItem>
      ) : null}
    </>
  );
  /** The last item, apart from the others. An installed artifact has no place to go after a deletion. */
  const deleteItem = details === null || !canManageArtifacts || inApplication ? null : (
    <ReviewMoreItem icon={Trash2Icon} onSelect={() => setArtifactDialog("delete")}>
      {t("Delete artifact")}
    </ReviewMoreItem>
  );
  const isCurrent = selectedVersionId === currentVersionId;
  const otherFile = activePath !== null && selectedVersion !== null && activePath !== selectedVersion.manifest.entryPath;
  const library = (
    <ReviewLibraryScreen
      actions={headerActions}
      brand={brand}
      call={isDirectHuman(session.principal) ? <ConnectCall principal={session.principal} /> : null}
      canManage={canManageArtifacts}
      catalog={catalog}
      key={projectId}
      lastOpenedId={lastOpenedId.current}
      onEnterProject={(nextProjectId) => selectProject(nextProjectId, keepSearch)}
      onOpen={openArtifact}
      onOpenFolder={folderSteps.open}
      others={otherProjects}
      projectId={projectId}
      screenRef={libraryRef}
    />
  );
  const workspace = (
    <div
      className="as-app"
      data-catalog-open={catalogOpen}
      data-drawers-move={drawersMove}
      data-focus-mode={focusMode}
      data-html-annotate-mode={htmlAnnotateModeActive}
      data-inspector-open={inspectorOpen}
      data-targeting={targeting}
      data-overlay={overlay ?? undefined}
      data-panel-resizing={catalogResize.isDragging || inspectorResize.isDragging}
    >
      {covered ? (
        <button
          aria-hidden="true"
          className="as-drawer-backdrop"
          onClick={() => overlay === "inspector" ? setInspectorOpen(false) : setCatalogOpen(false)}
          tabIndex={-1}
          type="button"
        />
      ) : (
        <a className="as-skip-link" href="#review-preview">{t("Skip to artifact preview")}</a>
      )}
      {leaving === null || covered ? null : <div className="as-drawer-backdrop" data-leaving />}

      {!focusMode && (catalogOpen || leaving === "catalog") ? (
        <ReviewSidePanel
          inert={covered && overlay === "inspector"}
          leaving={leaving === "catalog"}
          onCollapse={() => setCatalogOpen(false)}
          panelRef={catalogPanelRef}
          resize={catalogResize}
          side="left"
        >
          <header className="as-pane-header as-catalog__header">
            {brand}
            <div className="as-catalog__header-actions">
              <IconButton
                keyShortcuts="["
                label={t("Collapse artifact catalog")}
                onClick={() => setCatalogOpen(false)}
                title={t("Collapse artifact catalog ([)")}
              >
                <Icon icon={PanelLeftIcon} />
              </IconButton>
            </div>
          </header>

          <CatalogBrowser
            actions={headerActions}
            catalog={catalog}
            details={details}
            layout="panel"
            onEnterProject={(nextProjectId) => selectProject(nextProjectId, keepSearch)}
            onOpenFolder={setFolderFilter}
            onReveal={() => {
              if (phoneScreen.matches) setCatalogOpen(false);
              previewPanelRef.current?.focus({preventScroll: true});
            }}
            onSelect={openArtifact}
            others={otherProjects}
            selectedArtifactId={selectedArtifactId}
          />
        </ReviewSidePanel>
      ) : null}

      <main className="as-workspace">
        <section
          className="as-preview-panel"
          id="review-preview"
          inert={covered}
          ref={previewPanelRef}
          tabIndex={-1}
        >
          {focusMode ? (
            <>
              <FocusControlsDock
                barRef={focusBarRef}
                collapsed={barHidden}
                commentsOpen={focusCommentsOpen}
                instant={focusControlsInstant}
              >
                <FocusBarMark
                  barHidden={barHidden}
                  href={inApplication ? null : projectHref}
                  menuMarkRef={focusMenuMarkRef}
                  menuOpen={focusOptionsOpen}
                  onSelect={showLibrary}
                />
                <div
                  aria-hidden={barHidden}
                  aria-label={t("Artifact viewer controls")}
                  className="as-focus-controls"
                  inert={barHidden}
                  role="toolbar"
                >
                  <div className="as-focus-controls__identity">
                    <strong>{artifactName}</strong>
                    {accessControl(focusAccessRef)}
                  </div>
                  <div className="as-focus-controls__comment">
                    {addComment("as-button as-focus-controls__button as-focus-controls__mode")}
                    {showsCommentsButton ? (
                      <ReviewHint hint={shortcuts.enabled ? `${commentsAction} (])` : commentsAction}>
                        <button
                          aria-controls={cardFits && !focusCommentsOpen ? "review-page-comment" : "review-focus-comments"}
                          aria-label={openCommentCount === 0 ? t("Comments") : t("Comments {count} open", {count: openCommentCount})}
                          aria-expanded={commentsShown}
                          aria-keyshortcuts={shortcuts.enabled ? "]" : undefined}
                          className="as-button as-focus-controls__button as-focus-controls__comments"
                          data-active={commentsShown}
                          onClick={focusCommentsOpen ? closeFocusComments : listOpen ? closePageCard : openFocusComments}
                          ref={focusCommentsButtonRef}
                          type="button"
                        >
                          {canToggleMode ? null : t("Comments")}
                          {openCommentCount === 0 ? null : (
                            <span className="as-focus-controls__count">{openCommentCount > 99 ? "99+" : openCommentCount}</span>
                          )}
                        </button>
                      </ReviewHint>
                    ) : null}
                  </div>
                  {showButtons}
                  <ReviewShareControl
                    {...share}
                    accessAnchor={focusAccessRef}
                    key={`focus-share-${selectedVersionId}-${selectedPath}`}
                    request={shareRequest}
                    triggerClassName="as-button as-focus-controls__button as-focus-controls__share"
                  />
                  <ReviewMoreMenu
                    mark={<FocusMenuMark markRef={focusMenuMarkRef} />}
                    onOpenChange={setFocusOptionsOpen}
                    open={focusOptionsOpen}
                    side="top"
                    triggerClassName="as-button as-focus-controls__icon"
                    triggerRef={focusOptionsButtonRef}
                  >
                    {applicationWindow.install === null ? null : (
                      <ReviewMoreItem icon={MonitorDownIcon} onSelect={() => applicationWindow.install?.()}>
                        {t("Install as an app")}
                      </ReviewMoreItem>
                    )}
                    <ReviewDownloadControl className="" download={download} />
                    {inApplication || !hasFileList ? null : (
                      <ReviewMoreItem disabled={selectedVersion === null} icon={FileTextIcon} onSelect={viewFiles}>
                        {t("View files")}
                      </ReviewMoreItem>
                    )}
                    {inApplication ? (
                      <>
                        {artifactItems}
                        <ReviewMoreItem icon={ExternalLinkIcon} onSelect={exitFocusMode}>
                          {t("Open in Artifact Lib")}
                        </ReviewMoreItem>
                      </>
                    ) : (
                      <>
                        <ReviewMoreItem
                          icon={HistoryIcon}
                          onSelect={viewHistory}
                        >
                          {t("Version history")}
                        </ReviewMoreItem>
                        <ReviewMoreItem icon={InfoIcon} onSelect={() => openPanelBesidePage("details")}>
                          {t("Details")}
                        </ReviewMoreItem>
                        {artifactItems}
                        <ReviewMoreItem
                          icon={LayoutGridIcon}
                          keyShortcuts={shortcuts.enabled ? "F" : undefined}
                          onSelect={showLibrary}
                        >
                          {t("All artifacts")}
                        </ReviewMoreItem>
                      </>
                    )}
                    <ThemeChoiceField showsIcon />
                    <ReviewMoreItem icon={EyeOffIcon} onSelect={hideFocusControls}>
                      {t("Hide this bar")}
                    </ReviewMoreItem>
                    {deleteItem}
                  </ReviewMoreMenu>
                </div>
                <ReviewHint hint={t("Show viewer controls (Command/Control + \\)")}>
                  <button
                    aria-hidden={!barHidden}
                    aria-keyshortcuts="Meta+\\ Control+\\"
                    aria-label={t("Show viewer controls")}
                    className="as-focus-controls__restore"
                    onClick={showFocusControls}
                    ref={focusControlsRestoreRef}
                    tabIndex={barHidden ? 0 : -1}
                    type="button"
                  >
                    <AppMark square />
                  </button>
                </ReviewHint>
              </FocusControlsDock>
              {cardOpen && selectedArtifactId !== null && selectedVersionId !== null
                && (canComment || (editor.active === null && pageCard?.shows !== "note")) ? (
                <PageCommentCard
                  barHidden={barHidden}
                  cardRef={commentCardRef}
                  error={comments.error}
                  id="review-page-comment"
                  key={editor.active !== null || pageCard === null ? "selection"
                    : pageCard.shows === "thread" ? pageCard.threadId : pageCard.shows}
                  label={listOpen ? t("Comments") : editor.active === null && cardThread !== null
                    ? t("Comment by {author}", {author: cardThread.author.displayName}) : t("New comment")}
                  onClosed={() => previewPanelRef.current?.focus({preventScroll: true})}
                  place={editor.active === null && cardThread !== null ? markPlace : selectionPlace}
                  takesFocus={editor.active === null && pageCard?.shows !== "note"}
                >
                  {listOpen ? (
                    <PageCommentList
                      onClose={closePageCard}
                      onCompose={canComment ? composeNote : null}
                      onOpenPanel={openCommentsPanel}
                      onSelect={({id, path, versionId}) => {
                        if (versionId === selectedVersionId) {
                          if (path !== null) selectManifestPath(path);
                          comments.selectThread(id);
                        }
                        showCommentCard(id);
                      }}
                      session={comments}
                    />
                  ) : editor.active === null && cardThread !== null ? (
                    <PageCommentThread
                      canComment={canComment}
                      canDeleteAny={canDeleteAnyComment}
                      onClose={closePageCard}
                      onShowList={openFocusComments}
                      principalId={session.principal.id}
                      session={comments}
                      thread={cardThread}
                    />
                  ) : editor.active === null ? (
                    <ReviewDraftComposer
                      context={{
                        artifactId: selectedArtifactId, principalId: session.principal.id,
                        threadId: null, versionId: selectedVersionId,
                      }}
                      onClose={() => setPageCard(null)}
                      submit={(body, key, mentions) => comments.submit(body, null, null, key, mentions)}
                    />
                  ) : (
                    <SelectionComposer
                      draft={editor.active}
                      editor={editor}
                      key={editor.active.context.threadId}
                      session={comments}
                    />
                  )}
                </PageCommentCard>
              ) : null}
              <aside
                aria-hidden={!focusCommentsOpen}
                aria-labelledby="review-focus-comments-title"
                className="as-focus-comments"
                data-open={focusCommentsOpen}
                id="review-focus-comments"
                inert={!focusCommentsOpen}
              >
                <header className="as-focus-comments__header">
                  <div>
                    <Icon icon={MessageSquareIcon} />
                    <h2 id="review-focus-comments-title">{t("Comments")}</h2>
                    {openCommentCount === 0 ? null : <span>{openCommentCount}</span>}
                  </div>
                  <IconButton
                    keyShortcuts="] Escape"
                    label={t("Close comments")}
                    onClick={closeFocusComments}
                    title={t("Close comments (] or Esc)")}
                  >
                    <Icon icon={XIcon} />
                  </IconButton>
                </header>
                <div className="as-focus-comments__body">
                  {/* The card has the drafts now. The panel reads them when it opens. */}
                  {cardOpen ? null : (
                    <ReviewCommentsInspector
                      key={selectedVersionId}
                      editor={editor}
                      canComment={canComment}
                      canDeleteAny={canDeleteAnyComment}
                      canDispatch={canManageArtifacts}
                      principalId={session.principal.id}
                      ref={commentsInspectorRef}
                      session={comments}
                      versionId={selectedVersionId}
                    />
                  )}
                </div>
              </aside>
            </>
          ) : null}
          <header className="as-pane-header as-preview-header">
            <div className="as-preview-header__identity">
              {catalogOpen ? null : brandMark}
              {!catalogOpen ? (
                <IconButton
                  keyShortcuts="["
                  label={t("Open artifact catalog")}
                  opens="catalog"
                  onClick={() => {
                    if (phoneScreen.matches) setInspectorOpen(false);
                    setCatalogOpen(true);
                  }}
                  title={t("Open artifact catalog ([)")}
                >
                  <Icon icon={PanelLeftIcon} />
                </IconButton>
              ) : null}
              <div className="as-preview-header__text">
                <div className="as-preview-header__name">
                  <h1>{artifactName ?? "Artifact Lib"}</h1>
                  {accessControl(headerAccessRef)}
                </div>
                {/* The current version needs no words. Another version or file does. */}
                {selectedVersion === null || (isCurrent && !otherFile) ? null : (
                  <div className="as-preview-header__facts">
                    {isCurrent ? null : (
                      <button
                        aria-label={t("View history for v{number}, past version", {number: selectedVersion.version.number})}
                        className="as-version-switch"
                        onClick={viewHistory}
                        type="button"
                      >
                        {t("Version {number}", {number: selectedVersion.version.number})}
                        <span>{t("Past")}</span>
                      </button>
                    )}
                    {otherFile ? <span className="as-preview-file" title={activePath}>{activePath}</span> : null}
                  </div>
                )}
              </div>
            </div>
            <div className="as-preview-header__actions">
              {addComment("as-button as-button--secondary as-comment-switch")}
              {showButtons}
              <ReviewShareControl
                {...share}
                accessAnchor={headerAccessRef}
                key={`header-share-${selectedVersionId}-${selectedPath}`}
                request={focusMode ? null : shareRequest}
                triggerClassName="as-button as-button--primary"
              />
              <IconButton
                disabled={selectedVersionId === null}
                keyShortcuts="F"
                label={t("Full screen")}
                onClick={enterFocusMode}
                title={t("Full screen (F)")}
              >
                <Icon icon={MaximizeIcon} />
              </IconButton>
              <ReviewMoreMenu
                onOpenChange={setHeaderOptionsOpen}
                open={headerOptionsOpen}
                side="bottom"
                triggerClassName="as-icon-button"
                triggerRef={headerOptionsButtonRef}
              >
                <ReviewDownloadControl className="" download={download} />
                {hasFileList ? (
                  <ReviewMoreItem disabled={selectedVersion === null} icon={FileTextIcon} onSelect={viewFiles}>
                    {t("View files")}
                  </ReviewMoreItem>
                ) : null}
                {artifactItems}
                <ReviewMoreItem
                  disabled={selectedVersionId === null || opening}
                  icon={ExternalLinkIcon}
                  onSelect={() => void openRawArtifact()}
                >
                  {t("Open without the bar")}
                </ReviewMoreItem>
                <ReviewMoreItem
                  disabled={comments.loading || selectedVersion === null}
                  icon={RefreshCwIcon}
                  onSelect={() => void (commentsInspectorRef.current?.reload() ?? comments.reload())}
                >
                  {t("Reload comments")}
                </ReviewMoreItem>
                <ThemeChoiceField showsIcon />
                {deleteItem}
              </ReviewMoreMenu>
              {!inspectorOpen ? (
                <IconButton
                  badge={inspectorBadge}
                  keyShortcuts="]"
                  label={openInspectorLabel(inspectorBadge)}
                  opens="inspector"
                  onClick={() => {
                    if (phoneScreen.matches) setCatalogOpen(false);
                    setInspectorOpen(true);
                  }}
                  title={t("Open inspector (])")}
                >
                  <Icon icon={PanelRightIcon} />
                </IconButton>
              ) : null}
            </div>
          </header>

          <div
            className="as-preview-panel__body"
            data-preview-kind={previewKind}
            onScrollCapture={(event) => {
              const direction = readScroll(event.target);
              if (direction !== null) scrollBar.onPageScroll(direction);
            }}
            inert={phone && focusMode && focusCommentsOpen && editor.active === null}
          >
            {detailError === null || selectedVersion === null ? null : (
              <div className="as-preview-error" role="alert">{errorText(detailError)}</div>
            )}
            {otherVersionIsCurrent ? (
              <VersionNotice
                currentNumber={versions.find(({version}) => version.id === currentVersionId)?.version.number ?? null}
                onDismiss={() => acknowledgeVersion(selectedVersion.version.id)}
                onOpen={() => void openNewVersion()}
                shownNumber={selectedVersion.version.number}
              />
            ) : null}
            {selectedArtifactId === null ? null : detailLoading && details === null ? (
              <PreviewWelcome description={t("Loading the artifact.")} title={t("Reading artifact")} />
            ) : detailError !== null && selectedVersion === null ? (
              <PreviewWelcome
                action={detailError instanceof ApiError && [403, 404, 410].includes(detailError.status) ? inApplication ? undefined : (
                  <button
                    className="as-button as-button--primary"
                    onClick={() => {
                      showLibrary();
                      window.requestAnimationFrame(() => catalog.searchInput.current?.focus());
                    }}
                    type="button"
                  >
                    {t("Choose another artifact")}
                  </button>
                ) : (
                  <button
                    className="as-button as-button--primary"
                    onClick={() => setDetailAttempt((current) => current + 1)}
                    type="button"
                  >
                    {t("Retry")}
                  </button>
                )}
                description={errorText(detailError)}
                title={t("Content unavailable")}
              />
            ) : (
              <ReviewPreview
                annotateModeActive={htmlAnnotateModeActive}
                annotations={comments.annotations}
                artifactId={selectedArtifactId}
                artifactName={details?.artifact.name ?? selectedItem?.artifact.name ?? t("Artifact")}
                fragment={pageFragment}
                isLight={!theme.dark}
                pageTheme={theme.choice}
                onOpenRawArtifact={() => void openRawArtifact()}
                onPageScroll={scrollBar.onPageScroll}
                markdownSourceView={markdownSourceView}
                onMarkdownSourceViewChange={setMarkdownSourceView}
                onSelectPath={selectManifestPath}
                onViewFiles={viewFiles}
                onAnnotateModeChange={changeHtmlAnnotateMode}
                onMarkPlace={placeMark}
                onSelectAnnotation={(threadId) => {
                  comments.selectThread(threadId);
                  if (threadId !== null) {
                    setInspectorTab("comments");
                    if (!focusMode) setInspectorOpen(true);
                    else if (cardFits && !focusCommentsOpen) showCommentCard(threadId);
                    else openCommentsPanel();
                  }
                }}
                onSelectionChange={showSelection}
                onSelectionPlace={placeSelection}
                passageRequest={passageChoice.request}
                selectionRequest={comments.selectionRequest}
                onUnanchoredChange={comments.updateUnanchored}
                opening={opening}
                pageActions={pageActions}
                pageData={pageData}
                pageReport={pageReport.binding}
                projectId={projectId}
                readOnly={!canComment}
                selectedThreadId={comments.selectedThreadId}
                selectedPath={selectedPath}
                typedFields={typedFields}
                version={selectedVersion}
              />
            )}
            {passageChoice.hint === null || !annotating
              ? null : <PassageHint input={passageChoice.hint} />}
          </div>
        </section>

        {!focusMode && (inspectorOpen || leaving === "inspector") ? (
          <ReviewSidePanel
            leaving={leaving === "inspector"}
            onCollapse={closeInspector}
            panelRef={inspectorPanelRef}
            resize={inspectorResize}
            side="right"
          >
            <header className="as-pane-header as-inspector__header">
              <InspectorTabs active={inspectorTab}>
                {commentsHidden && inspectorTab !== "comments" ? null : (
                  <InspectorTabButton active={inspectorTab === "comments"} count={openCommentCount} icon={MessageSquareIcon} label={t("Comments")} onClick={() => setInspectorTab("comments")} tab="comments" />
                )}
                {hasData ? (
                  <InspectorTabButton active={inspectorTab === "data"} icon={DatabaseIcon} label={t("Data")} onClick={() => setInspectorTab("data")} tab="data" />
                ) : null}
                <InspectorTabButton active={inspectorTab === "details"} icon={InfoIcon} label={t("Details")} onClick={() => setInspectorTab("details")} tab="details" />
              </InspectorTabs>
              <IconButton
                keyShortcuts="]"
                label={t("Close inspector")}
                onClick={closeInspector}
                title={t("Close inspector (])")}
              >
                <Icon icon={desktop ? PanelRightIcon : XIcon} />
              </IconButton>
            </header>
            <div
              aria-labelledby={`review-inspector-tab-${inspectorTab}`}
              className="as-inspector__body"
              id="review-inspector-panel"
              role="tabpanel"
            >
              {selectedArtifactId === null ? (
                <InlineState description={t("Choose a file from the catalog.")} title={t("Nothing selected")} />
              ) : details === null || selectedVersion === null ? (
                <p className="as-inspector-empty" role="status">
                  {detailError === null ? t("Loading version…") : t("This version is unavailable.")}
                </p>
              ) : inspectorTab === "details" ? (
                <DetailsInspector
                  advanced={(
                    <>
                      {versions.length > 1 ? (
                        <CompareVersions comparison={comparison} onOpen={openHistoryFile} versions={versions} />
                      ) : null}
                      <ActivityInspector
                        artifactId={details.artifact.id}
                        comments={comments}
                        key={`${details.artifact.id} ${details.artifact.currentVersionId}`}
                        principal={session.principal}
                        projectId={details.artifact.projectId}
                        versions={versions}
                      />
                    </>
                  )}
                  canManage={canManageArtifacts}
                  catalog={catalog}
                  details={details}
                  files={hasFileList ? (
                    <FilesInspector
                      key={selectedVersion.version.id}
                      onSelect={(path) => {
                        selectManifestPath(path);
                        if (window.matchMedia("(max-width: 1180px)").matches) {
                          setInspectorOpen(false);
                          previewPanelRef.current?.focus({preventScroll: true});
                        }
                      }}
                      selectedPath={selectedPath ?? selectedVersion.manifest.entryPath}
                      version={selectedVersion}
                    />
                  ) : null}
                  history={(
                    <VersionsInspector
                      canManage={canManageArtifacts}
                      current={details.current.version}
                      onMakeCurrent={makeVersionCurrent}
                      onSelect={(versionId) => {
                        acknowledgeVersion(versionId);
                        followCommentVersion(versionId);
                      }}
                      restricted={details.artifact.accessSetting === "restricted"}
                      selectedVersionId={selectedVersionId}
                      versions={versions}
                    />
                  )}
                  linkedArtifacts={session.capabilities.linkedArtifacts}
                  onCapture={captureLinkedArtifact}
                  onOpenLive={openLinkedArtifact}
                  onTagsChange={changeTags}
                  onTombstone={tombstoneArtifact}
                  onTransferOwner={transferOwnership}
                  pageData={pageData}
                  pageErrors={managesPage ? pageReport.errors : null}
                  version={selectedVersion}
                  viewer={session.principal}
                />
              ) : inspectorTab === "comments" ? (
                <ReviewCommentsInspector
                  key={selectedVersionId}
                  editor={editor}
                  canComment={canComment}
                  canDeleteAny={canDeleteAnyComment}
                  canDispatch={canManageArtifacts}
                  principalId={session.principal.id}
                  ref={commentsInspectorRef}
                  session={comments}
                  versionId={selectedVersionId}
                />
              ) : (
                <DataInspector
                  artifactId={details.artifact.id}
                  artifactName={details.artifact.name}
                  canChange={canManageArtifacts}
                  key={details.artifact.id}
                  projectId={details.artifact.projectId}
                  runtime={pageData.runtime}
                  session={storedData}
                />
              )}
            </div>
          </ReviewSidePanel>
        ) : null}
      </main>
    </div>
  );
  return (
    <SingleKeyShortcuts value={shortcuts.enabled}>
      <ReviewHintProvider>
        <CommentMentions value={commentMentions}>
          <ReviewKeyboardShortcuts shortcuts={shortcuts} />
          {inLibrary ? library : workspace}
          {details === null ? null : (
            <>
              <RenameArtifactDialog
                artifact={details.artifact}
                onOpenChange={(open) => setArtifactDialog(open ? "rename" : null)}
                onRename={renameArtifact}
                open={artifactDialog === "rename"}
                opener={focusMode ? focusOptionsButtonRef : headerOptionsButtonRef}
              />
              <DeleteArtifactDialog
                artifact={details.artifact}
                onConfirm={tombstoneArtifact}
                onOpenChange={(open) => setArtifactDialog(open ? "delete" : null)}
                open={artifactDialog === "delete"}
                opener={focusMode ? focusOptionsButtonRef : headerOptionsButtonRef}
              />
            </>
          )}
          <ReviewNotice onClose={clearNotice} text={notice} />
          {startDialog === null ? null : (
            <Suspense fallback={null}>
              <PageStartDialog
                administrator={isDirectAdministrator(session.principal)}
                onChange={setStartDialog}
                shows={startDialog}
              />
            </Suspense>
          )}
        </CommentMentions>
      </ReviewHintProvider>
    </SingleKeyShortcuts>
  );
}

function InspectorTabs({active, children}: {
  readonly active: InspectorTab;
  readonly children: ReactNode;
}) {
  const tabs = useRef<HTMLDivElement>(null);
  useTabMarker(tabs, active);
  return (
    <div aria-label={t("Artifact inspector")} className="as-tabs" ref={tabs} role="tablist">
      {children}
    </div>
  );
}

function InspectorTabButton({
  active,
  count,
  icon,
  label,
  onClick,
  tab,
}: {
  readonly active: boolean;
  readonly count?: number;
  /** What a narrow panel shows in place of the name of a closed tab. */
  readonly icon: IconDrawing;
  readonly label: string;
  readonly onClick: () => void;
  readonly tab: InspectorTab;
}) {
  return (
    <button
      aria-controls="review-inspector-panel"
      aria-label={count === undefined ? label : `${label} ${count}`}
      aria-selected={active}
      className="as-tab"
      data-active={active}
      id={`review-inspector-tab-${tab}`}
      onClick={onClick}
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const tabs = Array.from(event.currentTarget.parentElement?.querySelectorAll("button") ?? []);
        const index = tabs.indexOf(event.currentTarget);
        const offset = event.key === "ArrowRight" ? 1 : -1;
        const next = event.key === "Home" ? tabs.at(0)
          : event.key === "End" ? tabs.at(-1)
          : tabs.at((index + offset + tabs.length) % tabs.length);
        event.preventDefault();
        next?.focus();
        next?.click();
      }}
      role="tab"
      tabIndex={active ? 0 : -1}
      title={label}
      type="button"
    >
      <Icon icon={icon} size={18} />
      <span className="as-tab__name">{label}</span>
      {count === undefined || tab !== "comments" || count === 0
        ? null : <span>{count > 99 ? "99+" : count}</span>}
    </button>
  );
}

function openInspectorLabel(openComments: number): string {
  if (openComments === 0) return t("Open inspector");
  return plural(openComments, "Open inspector, {count} open comment", "Open inspector, {count} open comments");
}

function IconButton({
  active,
  badge = 0,
  children,
  disabled = false,
  keyShortcuts,
  label,
  onClick,
  opens,
  title,
}: {
  readonly active?: boolean;
  /** A number on the corner of the icon. The label must also say it. */
  readonly badge?: number;
  readonly children: React.ReactNode;
  readonly disabled?: boolean;
  readonly keyShortcuts?: string;
  readonly label: string;
  readonly onClick: () => void;
  readonly opens?: "catalog" | "inspector";
  readonly title?: string;
}) {
  const enabled = useContext(SingleKeyShortcuts);
  const hint = enabled || keyShortcuts === undefined ? title : label;
  return (
    <ReviewHint hint={hint ?? label}>
      <button
        aria-description={hint}
        aria-keyshortcuts={enabled ? keyShortcuts : undefined}
        data-open-panel={opens}
        aria-label={label}
        aria-pressed={active}
        className="as-icon-button"
        data-active={active}
        disabled={disabled}
        tabIndex={disabled ? undefined : 0}
        onClick={(event) => {
          // WebKit leaves the file focused on tap. Remember the drawer opener instead.
          if (opens !== undefined) event.currentTarget.focus({preventScroll: true});
          onClick();
        }}
        type="button"
      >
        {children}
        {badge === 0 ? null : (
          <span aria-hidden="true" className="as-icon-button__badge">{badge > 99 ? "99+" : badge}</span>
        )}
      </button>
    </ReviewHint>
  );
}

function PreviewWelcome({
  action,
  description,
  title,
}: {
  readonly action?: React.ReactNode;
  readonly description: string;
  readonly title: string;
}) {
  return (
    <div className="as-preview-welcome">
      <span aria-hidden="true"><Icon icon={LinkIcon} /></span>
      <h2>{title}</h2>
      <small>{description}</small>
      {action}
    </div>
  );
}

/** Name the browser tab after the open artifact and its project so Review tabs can be told apart. */
function reviewDocumentTitle(artifactName: string | null, project: string | null): string {
  const place = [artifactName, project].filter((part) => part !== null && part !== "").join(" · ");
  return place === "" ? "Artifact Lib" : `${place} — Artifact Lib`;
}

function reviewPreviewKind(
  version: ArtifactVersion | null,
  selectedPath: string | null,
): "data" | "html" | "markdown" | "media" | "other" {
  if (version === null) return "other";
  const path = selectedPath ?? version.manifest.entryPath;
  const mediaType = version.manifest.entries
    .find((entry) => entry.path === path)
    ?.mediaType.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (mediaType === "text/html") return "html";
  if (mediaType === "text/markdown") return "markdown";
  if (mediaType?.startsWith("image/") || mediaType?.startsWith("video/")) {
    return "media";
  }
  if (mediaType !== undefined && dataFileKind(mediaType) !== null) return "data";
  return "other";
}
