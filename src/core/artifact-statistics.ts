import type {RestrictedArtifactScope} from "./ports.js";

/** The most artifacts that one list of statistics returns. */
export const maximumListedStatistics = 5_000;

/** The most people that the statistics of one artifact name. */
export const maximumListedViewers = 100;

/**
 * How often other people used an artifact. The openings and the copies of its
 * owner do not count.
 */
export interface ArtifactStatistics {
  /** When another member opened it last. Null if none did. */
  readonly lastViewedAt: string | null;
  /** The number of different members who opened it. */
  readonly people: number;
  /** The openings through the public link. No data says who opened it. */
  readonly publicViews: number;
  /** The artifacts that other people created from it as a template. */
  readonly reuses: number;
  /** The openings by members. */
  readonly views: number;
}

/** The statistics of one artifact in the list of an administrator. */
export interface ListedArtifactStatistics extends ArtifactStatistics {
  readonly artifactId: string;
  readonly name: string;
  readonly projectId: string;
  readonly projectName: string;
}

/** One member who opened an artifact. */
export interface ArtifactViewer {
  readonly lastViewedAt: string;
  readonly principalId: string;
  readonly views: number;
}

/** Values used to count one opening by a member. */
export interface RecordArtifactView {
  readonly artifactId: string;
  readonly principalId: string;
  readonly viewedAt: string;
}

/** Values used to show or hide who opened an artifact. */
export interface SetViewerActivity {
  readonly changedAt: string;
  readonly principalId: string;
  readonly shown: boolean;
}

/** Persistent capabilities required by the statistics of artifacts. */
export interface ArtifactStatisticsRepository {
  /** Whether owners see who opened their artifacts. True without a choice. */
  findViewerActivity(): Promise<boolean>;
  /** All zero for an artifact that no other person opened. */
  findStatistics(artifactId: string): Promise<ArtifactStatistics>;
  /** The used artifacts, with the most openings first. */
  listStatistics(
    restrictedScope: RestrictedArtifactScope,
    limit: number,
  ): Promise<readonly ListedArtifactStatistics[]>;
  /** The members except the owner, with the last opening first. */
  listViewers(artifactId: string, limit: number): Promise<readonly ArtifactViewer[]>;
  /** Count one opening through the public link of a live artifact. */
  recordPublicView(artifactId: string): Promise<void>;
  /** Count one opening of a live artifact by a member. */
  recordView(command: RecordArtifactView): Promise<void>;
  setViewerActivity(command: SetViewerActivity): Promise<void>;
}
