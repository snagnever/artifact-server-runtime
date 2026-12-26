import {maximumProjectFilePartBytes} from "../../../../src/core/publishing-limits.js";
import {type PageRequest, PageRequestRefused} from "../page-runtime/connection.ts";
import type {PageResult, ProjectFile} from "../page-runtime/protocol.ts";
import {sha256Of} from "./digest.ts";
import type {TestSettings} from "./settings.ts";

/** One request that reads the files of another artifact. */
export type ProjectFileRequest = Extract<PageRequest, {operation: `projectFiles.${string}`}>;

type TestArtifact = TestSettings["projectFiles"][number];

/** Read the files of another artifact, which the settings contain. */
export async function readProjectFiles(
  artifacts: readonly TestArtifact[],
  declared: readonly string[] | null,
  request: ProjectFileRequest,
): Promise<PageResult> {
  if (declared === null || !declared.includes(request.artifactId)) {
    throw new PageRequestRefused("not_declared");
  }
  const artifact = artifacts.find(({artifactId}) => artifactId === request.artifactId);
  // The page of a person without access gets the same answer.
  if (artifact === undefined) throw new PageRequestRefused("not_found");
  const versionId = `ver_test_${artifact.artifactId}`;
  if (request.operation === "projectFiles.list") {
    const files = await Promise.all(artifact.files.map(describeFile));
    return {
      files: files.toSorted((left, right) => left.path < right.path ? -1 : 1),
      name: artifact.name,
      number: 1,
      versionId,
    };
  }
  const file = artifact.files.find(({path}) => path === request.path);
  if (file === undefined) throw new PageRequestRefused("not_found");
  const {mediaType, sha256, size} = await describeFile(file);
  const {offset = 0} = request;
  if (offset > size) throw new PageRequestRefused("invalid_request");
  const end = Math.min(offset + maximumProjectFilePartBytes, size);
  return {
    content: new Blob([file.text]).slice(offset, end, mediaType),
    mediaType,
    nextOffset: end === size ? null : end,
    offset,
    sha256,
    size,
    versionId,
  };
}

async function describeFile(
  {mediaType, path, text}: TestArtifact["files"][number],
): Promise<ProjectFile> {
  const bytes = new TextEncoder().encode(text);
  return {mediaType, path, sha256: await sha256Of(bytes), size: bytes.byteLength};
}
