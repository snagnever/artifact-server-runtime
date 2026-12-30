import {createHash} from "node:crypto";
import type {Readable} from "node:stream";

import {Predicate, Schema} from "effect";

import type {BlobWrite, OpenedBlob, StoredBlob} from "../core/ports.js";
import type {BackupObjects} from "./object-storage-provider.js";

const digestSchema = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{64}$/u),
);
const storageTokenSchema = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{36}$/u),
);
const uploadIdSchema = Schema.String.check(
  Schema.isPattern(/^upl_[0-9a-f-]{36}$/u),
);
/** The time of a backup is its name, so the names have the order of the backups. */
const backupIdSchema = Schema.String.check(Schema.isPattern(/^\d{8}T\d{6}Z$/u));
const parseBackupId = Schema.decodeUnknownSync(backupIdSchema);
const parseDigest = Schema.decodeUnknownSync(digestSchema);
const parseStorageToken = Schema.decodeUnknownSync(storageTokenSchema);
const parseUploadId = Schema.decodeUnknownSync(uploadIdSchema);

/** Metadata key storing the verified SHA-256 fingerprint. */
export const digestMetadataName = "artifact-sha256";

/** Metadata key distinguishing immutable blobs from staged upload bytes. */
export const kindMetadataName = "artifact-kind";

/** Stored object purpose used by every native cloud adapter. */
export type StoredObjectKind = "backup" | "blob" | "staging";

/** Validated provider metadata required to trust a stored object. */
export interface CloudObjectMetadata {
  readonly expectedDigest: string | null;
  readonly kind: StoredObjectKind;
  readonly metadata: Readonly<Record<string, string>> | undefined;
  readonly provider: string;
  readonly size: number;
}

/** Installation-scoped object names shared by native cloud adapters. */
export interface InstallationObjectKeyspace {
  /** The start of the name of each object of the installation. */
  readonly prefix: string;
  /** Return the immutable content-addressed name for a verified digest. */
  blob(digest: string): string;
  /** Return the name of the description of one backup. */
  backup(id: string): string;
  /** Return the opaque staged-upload name for trusted upload identifiers. */
  staging(uploadId: string, storageToken: string): string;
}

/** Failure raised when provider metadata cannot prove stored-byte integrity. */
export class CloudObjectIntegrityError extends Error {
  constructor(provider: string, kind: StoredObjectKind, reason: string) {
    super(`${provider} stored ${kind} failed integrity inspection: ${reason}.`);
    this.name = "CloudObjectIntegrityError";
  }
}

/** Build the deterministic key namespace for one trusted installation. */
export function createInstallationObjectKeyspace(
  installationId: string,
): InstallationObjectKeyspace {
  const namespace = createHash("sha256").update(installationId).digest("hex");
  const prefix = `installations/${namespace}/`;
  return {
    prefix,
    backup: (id) => `${prefix}backups/${parseBackupId(id)}`,
    blob: (digest) => {
      const trustedDigest = parseDigest(digest);
      return `${prefix}blobs/${trustedDigest.slice(0, 2)}/${trustedDigest}`;
    },
    staging: (uploadId, storageToken) => {
      const trustedUploadId = parseUploadId(uploadId);
      const trustedStorageToken = parseStorageToken(storageToken);
      const tokenDigest = createHash("sha256")
        .update(trustedStorageToken)
        .digest("hex");
      return `${prefix}staging/${trustedUploadId}/${tokenDigest}`;
    },
  };
}

/** The operations that each cloud adapter has for a named object. */
export interface CloudObjects {
  list(prefix: string): AsyncIterable<string>;
  open(
    name: string,
    expectedDigest: string | null,
    kind: StoredObjectKind,
  ): Promise<OpenedBlob>;
  put(
    name: string,
    write: BlobWrite,
    expectedDigest: string,
    kind: StoredObjectKind,
  ): Promise<StoredBlob>;
  remove(name: string): Promise<void>;
}

/** Keep the descriptions of the backups beside the blobs of one keyspace. */
export function createBackupObjects(
  objects: CloudObjects,
  keyspace: InstallationObjectKeyspace,
): BackupObjects {
  const lastParts = async function*(prefix: string) {
    for await (const name of objects.list(prefix)) {
      yield name.slice(name.lastIndexOf("/") + 1);
    }
  };
  return {
    list: () => lastParts(`${keyspace.prefix}backups/`),
    listBlobs: () => lastParts(`${keyspace.prefix}blobs/`),
    read: async (id) => {
      const {body} = await objects.open(keyspace.backup(id), null, "backup");
      return new Uint8Array(await new Response(body).arrayBuffer());
    },
    remove: (id) => objects.remove(keyspace.backup(id)),
    write: async (id, description) => {
      const write = bytesWrite(description);
      await objects.put(keyspace.backup(id), write, write.sha256, "backup");
    },
  };
}

/** Describe bytes in the memory as one write. */
export function bytesWrite(bytes: Uint8Array): BlobWrite {
  return {
    body: new ReadableStream({
      start: (controller) => {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.byteLength,
  };
}

const absentObjectSchema = Schema.Union([
  Schema.Struct({$metadata: Schema.Struct({httpStatusCode: Schema.Literal(404)})}),
  Schema.Struct({code: Schema.Literal(404)}),
  Schema.Struct({statusCode: Schema.Literal(404)}),
]);

/** Tell if a provider says that it does not have the object. */
export const isStoredObjectAbsent = Schema.is(absentObjectSchema);

const simultaneousRemovals = 16;

/** Remove each listed object. The names come in pages, so the memory is bounded. */
export async function removeListedObjects(
  names: AsyncIterable<string>,
  remove: (name: string) => Promise<void>,
): Promise<void> {
  let group: string[] = [];
  for await (const name of names) {
    group.push(name);
    if (group.length === simultaneousRemovals) {
      // One group ends before the next one, so the provider gets few requests.
      // eslint-disable-next-line no-await-in-loop
      await Promise.all(group.map(remove));
      group = [];
    }
  }
  await Promise.all(group.map(remove));
}

/** Parse and compare provider metadata before bytes enter application code. */
export function inspectCloudObjectMetadata(
  input: CloudObjectMetadata,
): StoredBlob {
  if (!Number.isSafeInteger(input.size) || input.size < 0) {
    throw new CloudObjectIntegrityError(
      input.provider,
      input.kind,
      "provider returned no valid size",
    );
  }
  if (input.metadata?.[kindMetadataName] !== input.kind) {
    throw new CloudObjectIntegrityError(
      input.provider,
      input.kind,
      "provider metadata has the wrong object kind",
    );
  }
  const recordedDigest = input.metadata?.[digestMetadataName];
  if (recordedDigest === undefined) {
    throw new CloudObjectIntegrityError(
      input.provider,
      input.kind,
      "provider metadata has no fingerprint",
    );
  }
  const trustedRecordedDigest = parseDigest(recordedDigest);
  if (
    input.expectedDigest !== null &&
    trustedRecordedDigest !== input.expectedDigest
  ) {
    throw new CloudObjectIntegrityError(
      input.provider,
      input.kind,
      "provider metadata has the wrong fingerprint",
    );
  }
  return {sha256: trustedRecordedDigest, size: input.size};
}

/** Reject a provider response that omits the byte stream it claimed to open. */
export function requireCloudObjectBody<T>(
  body: T | undefined,
  provider: string,
  kind: StoredObjectKind,
  reason: string,
): T {
  if (body === undefined) {
    throw new CloudObjectIntegrityError(provider, kind, reason);
  }
  return body;
}

/** Verify that provider metadata agrees with the completed upload contract. */
export function verifyCloudObjectWriteSize(
  stored: StoredBlob,
  expectedSize: number,
  provider: string,
  kind: StoredObjectKind,
): StoredBlob {
  if (stored.size !== expectedSize) {
    throw new CloudObjectIntegrityError(
      provider,
      kind,
      `provider recorded ${stored.size} bytes after a ${expectedSize} byte upload`,
    );
  }
  return stored;
}

/** Convert a provider Node stream into a byte-only Web stream. */
export function nodeByteStream(readable: Readable): ReadableStream<Uint8Array> {
  const iterator: AsyncIterator<unknown> = readable[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    cancel: async (reason) => {
      readable.destroy(reason instanceof Error ? reason : undefined);
      await iterator.return?.();
    },
    pull: async (controller) => {
      try {
        const result = await iterator.next();
        if (result.done === true) {
          controller.close();
          return;
        }
        if (Predicate.isUint8Array(result.value)) {
          controller.enqueue(result.value);
          return;
        }
        readable.destroy();
        controller.error(new TypeError(
          "Cloud storage returned a non-byte stream chunk.",
        ));
      } catch (error) {
        controller.error(error);
      }
    },
  });
}
