import {z} from "zod";

import {
  type ArtifactRuntime,
  type ArtifactRuntimeChange,
  type RuntimeDeclaration,
  runtimeDeviceUses,
  runtimePanels,
  runtimeReadLevels,
  runtimeWriteLevels,
} from "../core/artifact-runtime.js";
import {IdempotencyConflict} from "../core/errors.js";
import type {ChangeArtifactRuntime} from "../core/ports.js";

const storedAccessSchema = z.object({
  read: z.enum(runtimeReadLevels),
  write: z.enum(runtimeWriteLevels),
});

const storedDataSchema = z.object({
  collections: z.record(z.string(), storedAccessSchema),
  personal: z.boolean(),
});

const storedDeclarationSchema: z.ZodType<RuntimeDeclaration> =
  z.discriminatedUnion("version", [
    z.object({data: storedDataSchema, version: z.literal(1)}),
    z.object({
      capabilities: z.object({
        device: z.object({use: z.array(z.enum(runtimeDeviceUses))}).exactOptional(),
        comments: z.object({}).strict().exactOptional(),
        downloads: z.object({}).strict().exactOptional(),
        files: storedAccessSchema.exactOptional(),
        interface: z.object({hide: z.array(z.enum(runtimePanels))}).exactOptional(),
        presence: z.object({
          agent: z.literal(true).exactOptional(),
          topics: z.array(z.string()),
        }).exactOptional(),
        profile: z.object({email: z.boolean()}).exactOptional(),
        projectFiles: z.object({artifacts: z.array(z.string())}).exactOptional(),
        publish: z.object({}).strict().exactOptional(),
        questions: z.object({}).strict().exactOptional(),
      }),
      data: storedDataSchema,
      version: z.literal(2),
    }),
  ]);

/** Validates the selected columns of one stored runtime. */
export const artifactRuntimeRowSchema = z.object({
  declarationHash: z.string().nullable(),
  declarationJson: z.string().nullable(),
});

/** Validates the selected columns of one stored declaration change. */
export const runtimeChangeRowSchema = artifactRuntimeRowSchema.extend({
  artifactId: z.string(),
  inputDigest: z.string(),
});

/** Convert one stored runtime row, or its absence, into the runtime state. */
export function artifactRuntimeFromRow(
  artifactId: string,
  row: z.infer<typeof artifactRuntimeRowSchema> | null,
): ArtifactRuntime {
  return {
    artifactId,
    declaration: row === null || row.declarationJson === null
      ? null
      : storedDeclarationSchema.parse(JSON.parse(row.declarationJson)),
    declarationHash: row?.declarationHash ?? null,
  };
}

/**
 * Convert the stored result of an earlier change into the result of an exact
 * retry. Returns null for a new idempotency key, and the failure for a key that
 * was used with different input.
 */
export function replayedRuntimeChange(
  row: z.infer<typeof runtimeChangeRowSchema> | null,
  inputDigest: string,
): ArtifactRuntimeChange | IdempotencyConflict | null {
  if (row === null) return null;
  if (row.inputDigest !== inputDigest) {
    return new IdempotencyConflict({
      message: "The idempotency key was already used with different input.",
    });
  }
  return {...artifactRuntimeFromRow(row.artifactId, row), replayed: true};
}

/** The stored column values of a change. Both are null for a removal. */
export function runtimeColumns(
  command: Pick<ChangeArtifactRuntime, "runtime">,
): z.infer<typeof artifactRuntimeRowSchema> {
  return {
    declarationHash: command.runtime?.declarationHash ?? null,
    declarationJson: command.runtime === null
      ? null
      : JSON.stringify(command.runtime.declaration),
  };
}

/** The result of a change that this request committed. */
export function committedRuntimeChange(
  command: ChangeArtifactRuntime,
): ArtifactRuntimeChange {
  return {
    artifactId: command.artifactId,
    declaration: command.runtime?.declaration ?? null,
    declarationHash: command.runtime?.declarationHash ?? null,
    replayed: false,
  };
}
