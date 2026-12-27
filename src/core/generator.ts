/** Maximum files that the generator of one version has. */
export const maximumGeneratorFiles = 50;

/** Maximum bytes of one text file of a generator. */
export const maximumGeneratorTextBytes = 1_024 * 1_024;

/** Maximum bytes of one image of a generator. */
export const maximumGeneratorImageBytes = 5 * 1_024 * 1_024;

/** Maximum bytes of all files of a generator. */
export const maximumGeneratorBytes = 10 * 1_024 * 1_024;

/** Maximum characters of the command that starts a generator. */
export const maximumGeneratorCommandCharacters = 500;

/** The things that a check reports and does not refuse. */
export const generatorWarningKinds = [
  "possible_credential",
  "private_path",
] as const;

/** One kind of warning. */
export type GeneratorWarningKind = (typeof generatorWarningKinds)[number];

/** One line that a person must look at. It never contains the text of the line. */
export interface GeneratorWarning {
  readonly kind: GeneratorWarningKind;
  readonly line: number;
  /** Null for the command that starts the generator. */
  readonly path: string | null;
}

/** The person or the service whose credential saved a file. */
export interface GeneratorAuthor {
  /** The name at the time of the save. */
  readonly name: string;
  readonly principalId: string;
}

/** One stored file of a generator. */
export interface GeneratorFile {
  readonly mediaType: string;
  readonly path: string;
  readonly savedBy: GeneratorAuthor;
  readonly sha256: string;
  readonly size: number;
}

/** What a person or an agent saves to create a page again. */
export interface GeneratorContent {
  /** Null if the author did not say how to start the generator. */
  readonly command: string | null;
  readonly entryPath: string;
  readonly files: readonly GeneratorFile[];
  readonly savedAt: string;
  /** What the checks found and did not refuse. */
  readonly warnings: readonly GeneratorWarning[];
}

/** A generator with the version for which it was saved. */
export interface SavedGenerator extends GeneratorContent {
  readonly versionId: string;
  readonly versionNumber: number;
}

/** Values used to replace the generator of the current version. */
export interface SaveGenerator extends GeneratorContent {
  readonly artifactId: string;
  readonly projectId: string;
  readonly versionId: string;
}

/** Persistent capabilities required by generators. */
export interface GeneratorRepository {
  /** Delete the generators of all versions. The result is their number. */
  deleteGenerators(projectId: string, artifactId: string): Promise<number>;
  /**
   * The generator that applies to a version: its own, or the one of the latest
   * version before it. Null without one.
   */
  findGenerator(artifactId: string, versionId: string): Promise<SavedGenerator | null>;
  /** False if the version is not the current one. Nothing changes then. */
  saveGenerator(command: SaveGenerator): Promise<boolean>;
}
