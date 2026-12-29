import {z} from "zod";

import type {
  ArtifactFolder,
  FolderNameOutcome,
} from "../core/artifact-library.js";
import {type ArtifactPicture, iconFromText, iconText} from "../core/drawn-icon.js";

/** One folder row of every database. */
export const folderRowSchema = z.object({
  createdAt: z.string(),
  id: z.string(),
  name: z.string(),
  projectId: z.string(),
});

/** One folder row with its count. Postgres returns a count as text. */
export const listedFolderRowSchema = folderRowSchema.extend({
  artifactCount: z.coerce.number().int().nonnegative(),
});

/** The icon of one listed artifact, as a name or as its SVG. */
export const iconColumnSchema = z.string().nullable().transform(iconFromText);

/** The value of the column for a chosen icon. */
export const chosenIconColumn = (icon: ArtifactPicture | null | undefined): string | null =>
  icon === null || icon === undefined ? null : iconText(icon);

/** The pin state of one artifact. SQLite has no boolean type. */
export const pinnedRowSchema = z.object({
  pinned: z.union([z.boolean(), z.literal([0, 1]).transform((value) => value === 1)]),
});

/**
 * Read the result of a folder creation or a new name from the folders that
 * have the ID or the name after the statement.
 */
export function folderNameOutcome(
  candidates: readonly ArtifactFolder[],
  folderId: string,
  name: string,
  missing: "limit_reached" | "not_found",
): FolderNameOutcome {
  const own = candidates.find(({id}) => id === folderId);
  if (own?.name === name) return {folder: own, kind: "saved"};
  const other = candidates.find(({id}) => id !== folderId);
  // Without its own row, a creation reached the limit and a rename found
  // nothing. A name that another folder has explains each other result.
  if (own === undefined && missing === "not_found") return {kind: missing};
  return other === undefined
    ? {kind: missing}
    : {folder: other, kind: "name_taken"};
}
