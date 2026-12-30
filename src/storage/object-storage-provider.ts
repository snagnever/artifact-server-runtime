import type {BlobStore, StagingStore} from "../core/ports.js";

/** Object-storage adapters with first-party deployment support. */
export const objectStorageProviderKinds = [
  "azure-blob",
  "gcs",
  "r2",
  "s3",
] as const;

export type ObjectStorageProviderKind =
  typeof objectStorageProviderKinds[number];

/**
 * The backups in one storage. A backup is a small description with a name, and
 * the blob store of the same provider has its bytes.
 */
export interface BackupObjects {
  /** Give the fingerprint of each blob, in no order. */
  listBlobs(): AsyncIterable<string>;
  /** Give the ID of each backup, in no order. */
  list(): AsyncIterable<string>;
  read(id: string): Promise<Uint8Array>;
  remove(id: string): Promise<void>;
  write(id: string, description: Uint8Array): Promise<void>;
}

/**
 * One connected object-storage provider owned by an Artifact Server runtime.
 *
 * Application services receive only the blob and staging ports. Provider
 * health checks and shutdown stay at the deployment boundary.
 */
export interface ObjectStorageProvider {
  readonly backups: BackupObjects;
  readonly blobs: BlobStore;
  readonly kind: ObjectStorageProviderKind;
  readonly staging: StagingStore;
  close(): Promise<void>;
  readiness(signal: AbortSignal): Promise<void>;
  /** Remove each object of the installation. Nothing else uses it any more. */
  removeAll(): Promise<void>;
}

/**
 * Deployment-owned factory for one configured object-storage provider.
 *
 * A factory creates an installation-scoped provider without exposing a cloud
 * SDK or provider credential to the server runtime.
 */
export interface ObjectStorageProviderFactory {
  readonly kind: ObjectStorageProviderKind;
  create(installationId: string): ObjectStorageProvider;
}
