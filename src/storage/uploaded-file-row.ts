import {z} from "zod";

import type {DocumentLimits} from "../core/artifact-data.js";
import {DataQuotaExceeded} from "../core/errors.js";
import type {UploadedFileReservation} from "../core/ports.js";
import type {StoredUploadedFile} from "../core/uploaded-files.js";

const uploadedFileRowSchema = z.object({
  author: z.string(),
  authorPrincipalId: z.string(),
  createdAt: z.string(),
  id: z.string(),
  mediaType: z.string(),
  name: z.string(),
  sha256: z.string(),
  size: z.coerce.number().int().nonnegative(),
});

const reservationRowSchema: z.ZodType<UploadedFileReservation> = z.object({
  expiresAt: z.string(),
  grantDigest: z.string().nullable(),
  mediaType: z.string(),
  projectArchivedAt: z.string().nullable(),
  sha256: z.string(),
  size: z.coerce.number().int().nonnegative(),
});

/** Convert the rows of a query for one file into that file, or null. */
export function uploadedFileFromRows(
  rows: readonly object[],
): StoredUploadedFile | null {
  return uploadedFilesFromRows(rows)[0] ?? null;
}

/** Convert the rows of one list into stored files. */
export function uploadedFilesFromRows(
  rows: readonly object[],
): readonly StoredUploadedFile[] {
  return uploadedFileRowSchema.array().parse(rows)
    .map(({authorPrincipalId, ...file}) => ({authorPrincipalId, file}));
}

/** Convert the rows of a query for one reservation into it, or null. */
export function reservationFromRows(
  rows: readonly object[],
): UploadedFileReservation | null {
  return reservationRowSchema.array().parse(rows)[0] ?? null;
}

/**
 * Convert a violated quota constraint into a failure. The message of the
 * database names the constraint, and a client can wrap it in other errors.
 */
export function fileQuotaFailure(
  cause: unknown,
  limits: Pick<DocumentLimits, "files" | "filesBytes">,
): DataQuotaExceeded | null {
  if (!(cause instanceof Error)) return null;
  if (cause.message.includes("artifact_runtime_file_count_quota")) {
    return new DataQuotaExceeded({
      message: `The artifact can hold at most ${limits.files} uploaded files.`,
    });
  }
  if (cause.message.includes("artifact_runtime_file_bytes_quota")) {
    return new DataQuotaExceeded({
      message:
        `The uploaded files of the artifact can use at most ${limits.filesBytes} bytes.`,
    });
  }
  return fileQuotaFailure(cause.cause, limits);
}
