import {Result} from "effect";

import type {DocumentLimits} from "./artifact-data.js";

/** One setting that changes a limit for documents and uploaded files. */
interface DocumentLimitSetting {
  readonly field: string;
  readonly maximum: number;
  readonly minimum: number;
}

const settings = {
  artifactBytes: {
    field: "ARTIFACT_SERVER_DOCUMENT_TOTAL_LIMIT_BYTES",
    maximum: 1024 ** 4,
    minimum: 1,
  },
  artifactDocuments: {
    field: "ARTIFACT_SERVER_DOCUMENT_COUNT_LIMIT",
    maximum: 10_000_000,
    minimum: 1,
  },
  // The bridge of a page accepts no message above 300 KiB, so an operator can
  // only lower this limit.
  documentBytes: {
    field: "ARTIFACT_SERVER_DOCUMENT_SIZE_LIMIT_BYTES",
    maximum: 256 * 1024,
    minimum: 1,
  },
  installationBytes: {
    field: "ARTIFACT_SERVER_DOCUMENT_INSTALLATION_LIMIT_BYTES",
    maximum: 1024 ** 5,
    minimum: 1,
  },
  // The largest batch has 50 writes, and a lower limit would always refuse it.
  writesPerMinute: {
    field: "ARTIFACT_SERVER_DOCUMENT_WRITES_PER_MINUTE",
    maximum: 1_000_000,
    minimum: 50,
  },
  // The server keeps one complete file in memory while it checks the file, so
  // an operator can only lower this limit.
  fileBytes: {
    field: "ARTIFACT_SERVER_FILE_SIZE_LIMIT_BYTES",
    maximum: 20 * 1024 * 1024,
    minimum: 1,
  },
  files: {
    field: "ARTIFACT_SERVER_FILE_COUNT_LIMIT",
    maximum: 1_000_000,
    minimum: 1,
  },
  filesBytes: {
    field: "ARTIFACT_SERVER_FILE_TOTAL_LIMIT_BYTES",
    maximum: 1024 ** 4,
    minimum: 1,
  },
} as const satisfies Record<keyof DocumentLimits, DocumentLimitSetting>;

/** The names of the settings that change the document limits. */
export type DocumentLimitField =
  (typeof settings)[keyof typeof settings]["field"];

/** One setting with a value that no server accepts. */
export interface InvalidDocumentLimit {
  readonly field: DocumentLimitField;
  readonly message: string;
}

/** Read the limits that an operator set, and keep the defaults of the others. */
export function readDocumentLimits(
  configured: Readonly<Partial<Record<DocumentLimitField, number | string>>>,
  defaults: DocumentLimits,
): Result.Result<DocumentLimits, InvalidDocumentLimit> {
  const readLimit = (
    name: keyof DocumentLimits,
  ): Result.Result<number, InvalidDocumentLimit> => {
    const {field, maximum, minimum} = settings[name];
    const value = configured[field];
    if (value === undefined || value === "") return Result.succeed(defaults[name]);
    const limit = Number(value);
    return Number.isInteger(limit) && limit >= minimum && limit <= maximum
      ? Result.succeed(limit)
      : Result.fail({
        field,
        message: `${field} must be an integer from ${minimum} through ${maximum}.`,
      });
  };
  return Result.all({
    artifactBytes: readLimit("artifactBytes"),
    artifactDocuments: readLimit("artifactDocuments"),
    documentBytes: readLimit("documentBytes"),
    installationBytes: readLimit("installationBytes"),
    writesPerMinute: readLimit("writesPerMinute"),
    fileBytes: readLimit("fileBytes"),
    files: readLimit("files"),
    filesBytes: readLimit("filesBytes"),
  });
}
