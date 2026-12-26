import type {FolderChangeAuthor} from "./artifact-library.js";
import type {HashedRuntimeDeclaration} from "./artifact-runtime.js";
import type {RestrictedArtifactScope} from "./ports.js";

/** The largest number of templates in one project. */
export const maximumProjectTemplates = 200;

/** The largest number of characters in the description of a template. */
export const maximumTemplateDescriptionLength = 500;

/** One template in the list of a project. */
export interface ListedTemplate {
  readonly artifactId: string;
  readonly currentVersionId: string;
  readonly description: string;
  readonly name: string;
  readonly projectId: string;
}

/** The template version that an artifact was created from. */
export interface TemplateOrigin {
  readonly artifactId: string;
  readonly projectId: string;
  readonly versionId: string;
}

/** What a new artifact gets from its template beside the files. */
export interface TemplateSource {
  readonly artifactId: string;
  readonly runtime: HashedRuntimeDeclaration | null;
  readonly versionId: string;
}

/** Values used to mark one artifact as a template, or to remove the mark. */
export interface SetArtifactTemplate {
  readonly artifactId: string;
  readonly author: FolderChangeAuthor;
  /** Null removes the mark. */
  readonly description: string | null;
  readonly maximumTemplates: number;
  readonly projectId: string;
}

/** Persistent capabilities required by templates. */
export interface ArtifactTemplateRepository {
  /** The template of an artifact, also after a deletion of that template. */
  findOrigin(artifactId: string): Promise<TemplateOrigin | null>;
  /** The description of the mark, or null if the artifact is no template. */
  findTemplate(artifactId: string): Promise<string | null>;
  listTemplates(
    projectId: string,
    restrictedScope: RestrictedArtifactScope,
  ): Promise<readonly ListedTemplate[]>;
  /** False if the project has the maximum number of templates. */
  setTemplate(command: SetArtifactTemplate): Promise<boolean>;
}
