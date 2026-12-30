import type {RequestBody} from "./restricted-access.js";

/** The IDs that select one project and the things in it. */
export interface ProjectTarget {
  readonly artifactId: string;
  readonly dispatchId: string;
  readonly fileId: string;
  readonly folderId: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly uploadId: string;
  readonly versionId: string;
}

/** IDs of the correct form that name nothing. */
export const unknownTarget: ProjectTarget = {
  artifactId: "art_00000000-0000-4000-8000-000000000000",
  dispatchId: "dsp_00000000-0000-4000-8000-000000000000",
  fileId: "file_00000000-0000-4000-8000-000000000000",
  folderId: "fld_00000000-0000-4000-8000-000000000000",
  projectId: "prj_00000000-0000-4000-8000-000000000000",
  threadId: "thr_00000000-0000-4000-8000-000000000000",
  uploadId: "upl_00000000-0000-4000-8000-000000000000",
  versionId: "ver_00000000-0000-4000-8000-000000000000",
};

/** One request, as a method, a path, and a body. */
export type ProjectRequest = readonly [string, string, RequestBody?];

/** A document of the shared data of the test artifact. */
export const boardDocument = {
  collection: "board",
  documentId: "first",
  scope: "shared",
} as const;

const manifestFile = {
  mediaType: "text/html",
  path: "index.html",
  sha256: "b".repeat(64),
  size: 4,
};

/** Each HTTP read of a project and of an artifact in it. */
export function projectReads(target: ProjectTarget): readonly ProjectRequest[] {
  const {artifactId, dispatchId, projectId, threadId, versionId} = target;
  const artifact = `/api/v1/artifacts/${artifactId}`;
  const project = `/api/v1/projects/${projectId}`;
  const inProject = `projectId=${projectId}`;
  const version = `${artifact}/versions/${versionId}`;
  return [
    ["GET", project],
    ["GET", `${project}/git-history`],
    ["GET", `${project}/folders`],
    ["GET", `${project}/access`],
    ["GET", `${project}/people`],
    ["GET", `/api/v1/artifacts?${inProject}`],
    ["GET", `/api/v1/agent-dispatches?${inProject}`],
    ["GET", `/api/v1/agent-dispatches/${dispatchId}?${inProject}`],
    ["GET", `${artifact}?${inProject}`],
    ["GET", `${artifact}/versions?${inProject}`],
    ["GET", `${version}?${inProject}`],
    ["GET", `${version}/file?path=index.html&${inProject}`],
    ["GET", `${version}/archive?${inProject}`],
    ["GET", `${artifact}/comparisons?fromVersionId=${versionId}&toVersionId=${versionId}&${inProject}`],
    ["GET", `${artifact}/actions?${inProject}`],
    ["GET", `${artifact}/library?${inProject}`],
    ["GET", `${artifact}/runtime?${inProject}`],
    ["GET", `${artifact}/statistics?${inProject}`],
    ["GET", `${artifact}/generator?${inProject}`],
    ["GET", `${artifact}/application/manifest?${inProject}`],
    ["GET", `${artifact}/application/icon.svg?${inProject}`],
    ["GET", `${artifact}/comments?${inProject}`],
    ["GET", `${artifact}/comments/${threadId}?${inProject}`],
    ["GET", `${artifact}/comment-mentions?${inProject}`],
    ["POST", `${artifact}/comment-mentions/find?${inProject}`, {text: ""}],
    ["GET", `${artifact}/data/shared?${inProject}`],
    ["GET", `${artifact}/data/shared/board?${inProject}`],
    ["GET", `${artifact}/data/shared/board/first?${inProject}`],
    ["POST", `${artifact}/data/shared/board/query?${inProject}`, {}],
    ["GET", `${artifact}/data/changes?${inProject}`],
    ["GET", `${artifact}/files?${inProject}`],
    ["POST", `${artifact}/content-sessions?${inProject}`],
    ["POST", `${version}/content-sessions?${inProject}`],
    ["POST", `${version}/preview-leases?${inProject}`],
  ];
}

/** Reads that need a state that the test artifact does not have. */
export function conditionalProjectReads(
  {artifactId, projectId, versionId}: ProjectTarget,
): readonly ProjectRequest[] {
  const artifact = `/api/v1/artifacts/${artifactId}`;
  const inProject = `projectId=${projectId}`;
  return [
    ["GET", `${artifact}/versions/${versionId}/media?path=index.html&${inProject}`],
    ["GET", `${artifact}/application/icon.png?${inProject}`],
    ["GET", `${artifact}/generator/content?path=build.py&${inProject}`],
    ["GET", `${artifact}/people?${inProject}`],
    ["GET", `${artifact}/people/me?${inProject}`],
    ["POST", `${artifact}/people/find?${inProject}`, {text: "Ada"}],
    ["POST", `${artifact}/people/get?${inProject}`, {visitorIds: ["visitor"]}],
    ["GET", `${artifact}/page-questions?${inProject}`],
    ["GET", `${artifact}/page-questions/agents?${inProject}`],
    ["GET", `${artifact}/project-files/${artifactId}?${inProject}`],
    ["GET", `${artifact}/project-files/${artifactId}/content?path=index.html&${inProject}`],
    ["GET", `${artifact}/stored-data?${inProject}`],
    ["GET", `${artifact}/stored-data/records?collection=board&${inProject}`],
    ["POST", `${artifact}/live-sessions?${inProject}`],
    ["POST", `${artifact}/views?${inProject}`],
  ];
}

/** Each HTTP change of a project and of an artifact in it. */
export function projectChanges(
  target: ProjectTarget,
  {agentId, memberId}: {readonly agentId: string; readonly memberId: string},
): readonly ProjectRequest[] {
  const {
    artifactId, dispatchId, fileId, folderId, projectId, threadId, uploadId, versionId,
  } = target;
  const artifact = `/api/v1/artifacts/${artifactId}`;
  const project = `/api/v1/projects/${projectId}`;
  const inProject = `projectId=${projectId}`;
  const expected = {expectedCurrentVersionId: versionId};
  const thread = `${artifact}/comments/${threadId}`;
  return [
    ["PUT", `${project}/access`, {access: "open"}],
    ["POST", `${project}/people/find`, {text: "Ada"}],
    ["PUT", `${project}/people/${memberId}`],
    ["DELETE", `${project}/people/${memberId}`],
    ["POST", `${project}/folders`, {name: "New folder"}],
    ["PATCH", `${project}/folders/${folderId}`, {name: "Other name"}],
    ["DELETE", `${project}/folders/${folderId}`],
    ["POST", `${project}/artifacts/${artifactId}/history/clone-token`, {ttlSeconds: 60}],
    ["POST", `${project}/artifacts/${artifactId}/comments/clear`, {state: "resolved"}],
    ["POST", "/api/v1/uploads", {
      entryPath: "index.html",
      files: [manifestFile],
      projectId,
    }],
    ["POST", `/api/v1/uploads/${uploadId}/commit?${inProject}`, {
      target: {accessSetting: "account_required", kind: "new_artifact", name: "New"},
    }],
    ["POST", `/api/v1/agent-dispatches?${inProject}`, {agentId, threadIds: [threadId]}],
    ["POST", `/api/v1/agent-dispatches/${dispatchId}/cancel?${inProject}`],
    ["POST", `/api/v1/agent-dispatches/${dispatchId}/delivered?${inProject}`, {agentId}],
    ["POST", `/api/v1/agent-dispatches/${dispatchId}/failed?${inProject}`, {
      agentId,
      reason: "Stopped",
    }],
    ["PATCH", `${artifact}/access?${inProject}`, {...expected, accessSetting: "public_link"}],
    ["PATCH", `${artifact}/tags?${inProject}`, {...expected, tags: ["outsider"]}],
    ["PATCH", `${artifact}/review-mode?${inProject}`, {...expected, reviewMode: "annotate"}],
    ["PUT", `${artifact}/runtime?${inProject}`, {...expected, declaration: null}],
    ["PUT", `${artifact}/runtime/consent?${inProject}`, {
      declarationHash: "b".repeat(64),
      granted: true,
    }],
    ["PUT", `${artifact}/folder?${inProject}`, {folderId: null}],
    ["PUT", `${artifact}/name?${inProject}`, {name: "Other name"}],
    ["PUT", `${artifact}/pin?${inProject}`, {pinned: true}],
    ["POST", `${artifact}/restore?${inProject}`, {...expected, versionId}],
    ["PUT", `${artifact}/owner?${inProject}`, {...expected, ownerPrincipalId: memberId}],
    ["DELETE", `${artifact}?${inProject}`, expected],
    ["PUT", `${artifact}/generator?${inProject}`, {...expected, uploadId}],
    ["DELETE", `${artifact}/generator?${inProject}`],
    ["POST", `${artifact}/versions/${versionId}/comments?${inProject}`, {body: "Hello"}],
    ["PATCH", `${thread}?${inProject}`, {state: "resolved"}],
    ["DELETE", `${thread}?${inProject}`],
    ["POST", `${thread}/replies?${inProject}`, {body: "Hello"}],
    ["PATCH", `${thread}/replies/reply_unknown?${inProject}`, {body: "Hello"}],
    ["DELETE", `${thread}/replies/reply_unknown?${inProject}`],
    ["PUT", `${artifact}/data/shared/board/first?${inProject}`, {value: {done: true}}],
    ["PATCH", `${artifact}/data/shared/board/first?${inProject}`, {value: {done: true}}],
    ["DELETE", `${artifact}/data/shared/board/first?${inProject}`, {expectedRevision: 1}],
    ["POST", `${artifact}/data/batch?${inProject}`, {
      writes: [{...boardDocument, op: "set", value: {done: true}}],
    }],
    ["PUT", `${artifact}/stored-data/records?collection=board&documentId=first&${inProject}`, {
      expectedRevision: 1,
      value: {done: true},
    }],
    ["DELETE", `${artifact}/stored-data/records?collection=board&documentId=first&${inProject}`, {
      expectedRevision: 1,
    }],
    ["POST", `${artifact}/files?${inProject}`, {some: "file"}],
    ["DELETE", `${artifact}/files/${fileId}?${inProject}`],
    ["PUT", `${artifact}/presence?${inProject}`, {state: {}}],
    ["PUT", `${artifact}/page-report?${inProject}`, {errors: [], versionId}],
    ["POST", `${artifact}/page-events?${inProject}`, {page: "page", topic: "topic", value: 1}],
    ["POST", `${artifact}/page-messages?${inProject}`, {agentId, text: "Hello", versionId}],
    ["POST", `${artifact}/page-questions?${inProject}`, {agentId, text: "Hello?", versionId}],
    ["DELETE", `${artifact}/page-questions/question_unknown?${inProject}`],
    ["POST", `${artifact}/page-publications?${inProject}`, {
      ...expected,
      files: [{path: "index.html", text: "<p>New</p>"}],
    }],
    ["POST", `${artifact}/capture?${inProject}`, expected],
    ["PUT", `${artifact}/source?${inProject}`, {
      expectedSha256: "b".repeat(64),
      path: "/tmp/unknown.md",
    }],
  ];
}

/** Changes of the name, the state, and the Git history of a project. */
export function projectManagement(
  {projectId}: ProjectTarget,
): readonly ProjectRequest[] {
  const project = `/api/v1/projects/${projectId}`;
  return [
    ["PATCH", project, {name: "Other name"}],
    ["POST", `${project}/archive`],
    ["POST", `${project}/unarchive`],
    ["PUT", `${project}/git-history`, {enabled: false}],
    ["POST", `${project}/git-history/estimate`],
  ];
}

/** One call of an MCP tool, as its name and its arguments. */
export type ProjectToolCall = readonly [string, RequestBody];

/** Each MCP tool that reads a project or an artifact in it. */
export function projectReadTools(target: ProjectTarget): readonly ProjectToolCall[] {
  const {artifactId, fileId, projectId, threadId, versionId} = target;
  const named = {artifactId, projectId};
  return [
    ["artifact_diff", {...named, fromVersionId: versionId, toVersionId: versionId}],
    ["artifact_get", named],
    ["artifact_list", {projectId}],
    ["artifact_open", {...named, versionId}],
    ["artifact_read_file", {...named, path: "index.html"}],
    ["artifact_version_list", named],
    ["comment_get", {...named, threadId}],
    ["comment_list", named],
    ["data_get", {...named, ...boardDocument}],
    ["data_list", {...named, scope: "shared"}],
    ["data_query", {...named, collection: "board", scope: "shared"}],
    ["data_rules", named],
    ["data_usage", named],
    ["data_whoami", named],
    ["file_list", named],
    ["file_read", {...named, fileId}],
    ["folder_list", {projectId}],
    ["project_git_history_status", {projectId}],
    ["template_get", named],
    ["template_list", {projectId}],
  ];
}

/** Each other MCP tool that names a project. */
export function projectChangeTools(target: ProjectTarget): readonly ProjectToolCall[] {
  const {artifactId, fileId, folderId, projectId, threadId, uploadId, versionId} = target;
  const named = {artifactId, projectId};
  const expected = {...named, expectedCurrentVersionId: versionId};
  const retry = {idempotencyKey: `closed-${crypto.randomUUID()}`};
  const texts = [{path: "index.html", text: "<p>New</p>"}];
  return [
    ["artifact_capture", expected],
    ["artifact_commit_upload", {
      ...retry,
      projectId,
      target: {kind: "new_artifact", name: "New"},
      uploadId,
    }],
    ["artifact_copy_files", {
      ...expected,
      ...retry,
      files: [{fromPath: "index.html", toPath: "copy.html"}],
      fromArtifactId: artifactId,
      fromProjectId: projectId,
      fromVersionId: versionId,
    }],
    ["artifact_create_from_template", {
      ...retry,
      name: "New",
      projectId,
      templateArtifactId: artifactId,
      templateProjectId: projectId,
    }],
    ["artifact_create_upload", {entryPath: "index.html", files: [manifestFile], projectId}],
    ["artifact_delete", {...expected, ...retry}],
    ["artifact_edit_text", {
      ...expected,
      ...retry,
      edits: [{newText: "New", oldText: "Terms"}],
      path: "index.html",
    }],
    ["artifact_generator_delete", named],
    ["artifact_generator_get", named],
    ["artifact_generator_read_file", {...named, path: "build.py"}],
    ["artifact_generator_save", {...expected, files: [{path: "build.py", text: "pass"}]}],
    ["artifact_history_clone_token", named],
    ["artifact_link", {path: "/tmp/unknown.md", projectId}],
    ["artifact_publish_text", {...retry, files: texts, name: "New", projectId}],
    ["artifact_relink", {
      ...named,
      expectedSha256: "b".repeat(64),
      path: "/tmp/unknown.md",
    }],
    ["artifact_restore_version", {...expected, ...retry, versionId}],
    ["artifact_set_folder", {...named, folderId: null}],
    ["artifact_set_icon", {...named, icon: null}],
    ["artifact_set_pinned", {...named, pinned: true}],
    ["artifact_set_review_mode", {...expected, ...retry, reviewMode: "annotate"}],
    ["artifact_set_runtime", {...expected, ...retry, declaration: null}],
    ["artifact_set_tags", {...expected, ...retry, tags: ["outsider"]}],
    ["artifact_set_template", {...named, description: null}],
    ["artifact_set_visibility", {...expected, ...retry, accessSetting: "public_link"}],
    ["artifact_watch", named],
    ["comment_clear", {...named, state: "resolved"}],
    ["comment_create", {...named, ...retry, body: "Hello", versionId}],
    ["comment_delete", {...named, threadId}],
    ["comment_reply", {...named, ...retry, body: "Hello", threadId}],
    ["comment_resolve", {...named, resolved: true, threadId}],
    ["comment_update", {...named, body: "Other", threadId}],
    ["data_batch", {
      ...named,
      ...retry,
      writes: [{...boardDocument, expectedRevision: 1, op: "set", value: {done: true}}],
    }],
    ["data_delete", {...named, ...boardDocument, expectedRevision: 1}],
    ["data_profiles", {...named, visitorIds: ["visitor"]}],
    ["data_replace_text", {
      ...named,
      ...boardDocument,
      ...retry,
      expectedRevision: 1,
      field: ["title"],
      newText: "New",
      oldText: "Old",
    }],
    ["data_write", {
      ...named,
      ...boardDocument,
      ...retry,
      expectedRevision: 1,
      value: {done: true},
    }],
    ["file_copy", {...named, fileId, toArtifactId: artifactId, toProjectId: projectId}],
    ["file_delete", {...named, fileId}],
    ["file_upload", {
      ...named,
      mediaType: "text/plain",
      name: "notes.txt",
      sha256: "b".repeat(64),
      size: 4,
    }],
    ["folder_create", {name: "New folder", projectId}],
    ["folder_delete", {folderId, projectId}],
    ["folder_rename", {folderId, name: "Other name", projectId}],
    ["project_archive", {projectId}],
    ["project_git_history_estimate", {projectId}],
    ["project_rename", {name: "Other name", projectId}],
    ["project_set_design_system", named],
    ["project_set_git_history", {enabled: false, projectId}],
    ["project_unarchive", {projectId}],
  ];
}

/** Replace the IDs of a target, so that two targets can have the same answer. */
export function withoutTarget(text: string, target: ProjectTarget): string {
  return Object.entries(target).reduce(
    (result, [name, id]) => result.replaceAll(String(id), `<${name}>`),
    text,
  );
}
