import type {ArtifactStatisticsRepository} from "./artifact-statistics.js";
import type {ArtifactTemplateRepository} from "./artifact-template.js";
import type {AiConnectionRepository} from "./ai-connections.js";
import type {AppearanceRepository} from "./appearance.js";
import type {DesignSystemRepository} from "./design-system.js";
import type {ArtifactPicture} from "./drawn-icon.js";
import type {GeneratorRepository} from "./generator.js";
import type {PageReportRepository} from "./page-report.js";
import type {RestrictedArtifactScope} from "./ports.js";

/** The most folders that one project can have. */
export const maximumProjectFolders = 500;
/** The most characters of a folder name. */
export const maximumFolderNameLength = 80;
/** The most artifacts that one person can pin. */
export const maximumPinnedArtifacts = 100;

/** A label for artifacts of one project. A folder has no access rule. */
export interface ArtifactFolder {
  readonly createdAt: string;
  readonly id: string;
  readonly name: string;
  readonly projectId: string;
}

/** A folder and the number of its artifacts that the reader can read. */
export interface ListedFolder extends ArtifactFolder {
  readonly artifactCount: number;
}

/** What the library stores about one artifact, as one person sees it. */
export interface ArtifactPlacement {
  readonly folder: ArtifactFolder | null;
  readonly pinned: boolean;
}

/** Who changed a folder and when, for the action record. */
export interface FolderChangeAuthor {
  readonly authorizedByPrincipalId: string | null;
  readonly changedAt: string;
  readonly principalId: string;
}

/** Values used to create one folder with a name that is new in its project. */
export interface CreateFolder {
  readonly author: FolderChangeAuthor;
  readonly folder: ArtifactFolder;
  readonly maximumFolders: number;
  /** The name without its differences of case and spaces. */
  readonly nameKey: string;
}

/** Values used to change the name of one folder. */
export interface RenameFolder {
  readonly author: FolderChangeAuthor;
  readonly folderId: string;
  readonly name: string;
  readonly nameKey: string;
  readonly projectId: string;
}

/** Values used to delete one folder. Its artifacts stay. */
export interface DeleteFolder {
  readonly author: FolderChangeAuthor;
  readonly folderId: string;
  readonly projectId: string;
}

/** Values used to put one artifact in a folder, or in no folder. */
export interface MoveArtifact {
  readonly artifactId: string;
  readonly author: FolderChangeAuthor;
  readonly folderId: string | null;
  readonly projectId: string;
}

/** Values used to change the name of one artifact. */
export interface RenameArtifact {
  readonly artifactId: string;
  readonly name: string;
  readonly projectId: string;
  /** The name that a search compares, without its differences of case. */
  readonly searchName: string;
}

/** Values used to choose the icon of one artifact. */
export interface SetArtifactIcon {
  readonly artifactId: string;
  /** Null removes the choice, so the icon of the page counts again. */
  readonly icon: ArtifactPicture | null;
  readonly projectId: string;
}

/** Values used to pin one artifact for one person, or to remove the pin. */
export interface SetArtifactPin {
  readonly artifactId: string;
  readonly maximumPins: number;
  readonly pinned: boolean;
  readonly pinnedAt: string;
  readonly principalId: string;
  readonly projectId: string;
  /** Pins of artifacts that the person cannot read do not count. */
  readonly restrictedScope: RestrictedArtifactScope;
}

/** The result of a folder creation or of a new folder name. */
export type FolderNameOutcome =
  | {readonly folder: ArtifactFolder; readonly kind: "saved"}
  | {readonly folder: ArtifactFolder; readonly kind: "name_taken"}
  | {readonly kind: "limit_reached"}
  | {readonly kind: "not_found"};

/**
 * Persistent capabilities required by the library, templates, page reports, design systems,
 * generators, statistics, the appearance of the application, and the connected AI apps.
 */
export interface ArtifactLibraryRepository
  extends
    AiConnectionRepository,
    AppearanceRepository,
    ArtifactStatisticsRepository,
    ArtifactTemplateRepository,
    DesignSystemRepository,
    GeneratorRepository,
    PageReportRepository
{
  createFolder(command: CreateFolder): Promise<FolderNameOutcome>;
  /** False if the project has no such folder. */
  deleteFolder(command: DeleteFolder): Promise<boolean>;
  findFolder(projectId: string, folderId: string): Promise<ArtifactFolder | null>;
  findPlacement(artifactId: string, principalId: string): Promise<ArtifactPlacement>;
  listFolders(
    projectId: string,
    restrictedScope: RestrictedArtifactScope,
  ): Promise<readonly ListedFolder[]>;
  /** False if the project has no such folder. */
  moveArtifact(command: MoveArtifact): Promise<boolean>;
  renameArtifact(command: RenameArtifact): Promise<void>;
  renameFolder(command: RenameFolder): Promise<FolderNameOutcome>;
  setIcon(command: SetArtifactIcon): Promise<void>;
  /** False if the person has the maximum number of pins. */
  setPin(command: SetArtifactPin): Promise<boolean>;
}
