import {
  defaultDocumentLimits,
  documentReach,
  sharedCollectionPermissions,
} from "../../../../src/core/artifact-data.js";
import type {RuntimeCollectionAccess} from "../../../../src/core/artifact-runtime.js";
import {svgProblem} from "../../../../src/core/svg-safety.js";
import {isFileName, svgMediaType, uploadedFileMediaType} from "../../../../src/core/uploaded-files.js";
import {type PageRequest, PageRequestRefused} from "../page-runtime/connection.ts";
import type {PageFile, PageResult} from "../page-runtime/protocol.ts";
import {sha256Of} from "./digest.ts";
import type {TestSettings} from "./settings.ts";

/** One request that uses the uploaded files. */
export type FileRequest = Extract<PageRequest, {operation: `files.${string}`}>;

interface StoredFile {
  readonly file: PageFile;
  readonly url: string;
}

const defaultPageSize = 100;
const maximumPageSize = 200;

/** The uploaded files of one test. They do not stay after a reload. */
export class TestFiles {
  readonly #access: RuntimeCollectionAccess | null;
  #files: readonly StoredFile[] = [];
  #lastNumber = 0;
  readonly #visitor: TestSettings["visitor"];

  constructor(access: RuntimeCollectionAccess | null, visitor: TestSettings["visitor"]) {
    this.#access = access;
    this.#visitor = visitor;
  }

  /** The address of a file, or an address without a file for an unknown ID. */
  urlOf(fileId: string): string {
    return this.#files.find(({file}) => file.id === fileId)?.url ??
      new URL(`/.artifactserver/files/${encodeURIComponent(fileId)}`, document.baseURI).href;
  }

  async perform(request: FileRequest): Promise<PageResult> {
    if (this.#access === null) throw new PageRequestRefused("not_declared");
    const permissions = sharedCollectionPermissions(this.#access, this.#visitor.role);
    if (request.operation === "files.list") {
      if (!permissions.read) throw new PageRequestRefused("access_denied");
      return this.#list(request);
    }
    if (request.operation === "files.upload") {
      if (permissions.write === documentReach.none) throw new PageRequestRefused("access_denied");
      return this.#upload(request);
    }
    const stored = this.#files.find(({file}) => file.id === request.fileId);
    const isOwn = stored === undefined || stored.file.author === this.#visitor.visitorId;
    if (
      permissions.delete === documentReach.none ||
      (permissions.delete === documentReach.own && !isOwn)
    ) {
      throw new PageRequestRefused("access_denied");
    }
    this.#files = this.#files.filter((file) => file !== stored);
    if (stored !== undefined) URL.revokeObjectURL(stored.url);
    return {existed: stored !== undefined};
  }

  /** The newest file is the first one. */
  #list(
    {cursor, limit = defaultPageSize}: Extract<FileRequest, {operation: "files.list"}>,
  ): PageResult {
    if (limit > maximumPageSize) throw new PageRequestRefused("invalid_request");
    const files = this.#files.map(({file}) => file);
    const start = cursor === undefined ? 0 : files.findIndex(({id}) => id === cursor) + 1;
    if (cursor !== undefined && start === 0) throw new PageRequestRefused("invalid_request");
    const page = files.slice(start, start + limit);
    return {
      files: page,
      nextCursor: start + limit < files.length ? page.at(-1)?.id ?? null : null,
    };
  }

  async #upload(
    {content, mediaType, name}: Extract<FileRequest, {operation: "files.upload"}>,
  ): Promise<PageResult> {
    if (!isFileName(name)) throw new PageRequestRefused("invalid_request");
    if (content.size > defaultDocumentLimits.fileBytes) throw new PageRequestRefused("too_large");
    const type = uploadedFileMediaType(mediaType, name);
    const bytes = new Uint8Array(await content.arrayBuffer());
    if (type === svgMediaType && svgProblem(bytes) !== null) {
      throw new PageRequestRefused("file_refused");
    }
    const sha256 = await sha256Of(bytes);
    this.#lastNumber += 1;
    const file: PageFile = {
      author: this.#visitor.visitorId,
      createdAt: new Date().toISOString(),
      id: `file_test_${this.#lastNumber}`,
      mediaType: type,
      name,
      sha256,
      size: content.size,
    };
    const url = URL.createObjectURL(new Blob([content], {type}));
    this.#files = [{file, url}, ...this.#files];
    return file;
  }
}
