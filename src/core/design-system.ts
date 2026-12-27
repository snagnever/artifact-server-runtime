import type {RestrictedArtifactScope} from "./ports.js";

/** The most design systems in one list, which an agent keeps in its context. */
export const maximumListedDesignSystems = 20;

/** The artifact whose appearance the pages of one project follow. */
export interface DesignSystem {
  readonly artifactId: string;
  readonly currentVersionId: string;
  /** The description that its entry page declares. */
  readonly description: string | null;
  readonly entryPath: string;
  readonly name: string;
  readonly projectId: string;
  readonly projectName: string;
}

/** Values used to choose the design system of a project. */
export interface SetDesignSystem {
  /** Null removes the choice. */
  readonly artifactId: string | null;
  readonly chosenAt: string;
  readonly projectId: string;
}

/** Persistent capabilities required by design systems. */
export interface DesignSystemRepository {
  /** The design systems of the active projects that the reader can read. */
  listDesignSystems(
    restrictedScope: RestrictedArtifactScope,
    limit: number,
  ): Promise<readonly DesignSystem[]>;
  /** False if the project has no such artifact. Nothing changes then. */
  setDesignSystem(command: SetDesignSystem): Promise<boolean>;
}
