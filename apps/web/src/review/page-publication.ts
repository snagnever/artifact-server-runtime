import {api, ApiError, type ArtifactVersion} from "@/api/client";
import type {ConfirmationAnswer, PageConfirmations} from "@/page-runtime/confirmations";
import {pageErrorCode, type PageRequest, PageRequestRefused} from "@/page-runtime/connection";
import {maximumPublicationTextBytes, type PageResult} from "@/page-runtime/protocol";
import type {FileChange} from "@/page-runtime/publication";

/** The version whose page asks for the publication. */
export interface PageVersion {
  readonly artifactId: string;
  readonly projectId: string;
  readonly versionId: string;
}

type SaveRequest = Extract<PageRequest, {operation: "publish.save"}>;
type ManifestEntry = ArtifactVersion["manifest"]["entries"][number];

/** The largest saved file whose text Review reads for the comparison. */
const maximumComparedBytes = 1_024 * 1_024;

/** Show the changes of a page to the person, and publish them after an acceptance. */
export async function publishFromPage(
  page: PageVersion,
  confirmations: PageConfirmations,
  {files, remove = []}: SaveRequest,
): Promise<PageResult> {
  const bytes = files.reduce(
    (sum, {text}) => sum + new TextEncoder().encode(text).byteLength,
    0,
  );
  if (bytes > maximumPublicationTextBytes) throw new PageRequestRefused("too_large");
  const {current} = await api.artifact(page.projectId, page.artifactId);
  if (current.version.id !== page.versionId) throw new PageRequestRefused("conflict");
  const saved = new Map(current.manifest.entries.map((entry) => [entry.path, entry]));
  const paths = [...files.map(({path}) => path), ...remove];
  if (new Set(paths).size !== paths.length || remove.some((path) => !saved.has(path))) {
    throw new PageRequestRefused("invalid_request");
  }
  const changes = await Promise.all([
    ...files.map(async ({mediaType, path, text}): Promise<FileChange> => {
      const entry = saved.get(path);
      return {
        before: entry === undefined ? null : await savedText(page, entry),
        kind: entry === undefined ? "added" : "changed",
        mediaType: mediaType ?? null,
        path,
        text,
      };
    }),
    ...remove.map(async (path): Promise<FileChange> => {
      const entry = saved.get(path);
      return {
        before: entry === undefined ? null : await savedText(page, entry),
        kind: "removed",
        mediaType: null,
        path,
        text: null,
      };
    }),
  ]);
  return confirmations.confirm("publish", {
    kind: "publication",
    publication: {
      changes,
      publish: async (idempotencyKey) => publishVersion(page, {files, remove}, idempotencyKey),
      versionNumber: current.version.number,
    },
  });
}

async function savedText(page: PageVersion, entry: ManifestEntry): Promise<string | null> {
  if (!isText(entry.mediaType) || entry.size > maximumComparedBytes) return null;
  return api.versionFile(page.projectId, page.artifactId, page.versionId, entry.path);
}

function isText(mediaType: string): boolean {
  return /^(?:text\/|application\/(?:json|javascript|xml|[\w.-]+\+(?:json|xml))|image\/svg\+xml)/u
    .test(mediaType.toLowerCase());
}

async function publishVersion(
  {artifactId, projectId, versionId}: PageVersion,
  change: Pick<SaveRequest, "files"> & {readonly remove: readonly string[]},
  idempotencyKey: string,
): Promise<ConfirmationAnswer | null> {
  try {
    const result = await api.publishFromPage(
      projectId,
      artifactId,
      {...change, expectedCurrentVersionId: versionId},
      idempotencyKey,
    );
    return {result};
  } catch (cause) {
    // The person can repeat a request that the server did not refuse.
    if (!(cause instanceof ApiError) || cause.status >= 500 || cause.status === 429) return null;
    return {code: pageErrorCode(cause.code)};
  }
}
