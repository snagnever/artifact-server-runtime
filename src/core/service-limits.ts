import {Result} from "effect";

/** What the stored files of one installation can use. */
export interface StorageQuota {
  /** The largest total size of all stored files, in bytes. */
  readonly bytes: number;
  /** The largest number of files that all versions together name. */
  readonly files: number;
}

/** What the stored files of one installation use now. */
export interface StorageUsage {
  /** The size of all files, published or planned. Equal files count one time. */
  readonly bytes: number;
  /** The files that all versions name. A file in two versions counts two times. */
  readonly files: number;
  /**
   * The size of all files in upload plans, open or published. The server keeps
   * a second copy of these files until the plan ends after one hour.
   */
  readonly stagedBytes: number;
}

/** Reads what the stored files of one installation use. */
export interface StorageUsageRepository {
  readonly readStorageUsage: () => Promise<StorageUsage>;
}

/**
 * The requests that one process accepts in each minute. A number is also the
 * largest group of requests that can arrive together.
 */
export interface RequestLimits {
  /** Of one person or service key with a valid credential, in one workspace. */
  readonly person: number;
  /** Of one network address, to start a login or with refused API keys. */
  readonly signIn: number;
  /** Of one network address without a valid credential. */
  readonly visitor: number;
  /** Of one workspace, from all persons and addresses together. */
  readonly workspace: number;
}

/** The storage quota of a workspace, if the operator sets no other value. */
export const defaultStorageQuota: StorageQuota = {
  bytes: 10 * 1024 ** 3,
  files: 500_000,
};

/** The request limits, if the operator sets no other values. */
export const defaultRequestLimits: RequestLimits = {
  person: 1_200,
  signIn: 120,
  visitor: 3_000,
  workspace: 12_000,
};

/** The size of the largest file that each object storage accepts in one write. */
export const maximumPublishedFileBytes = 5 * 1024 ** 3;

/** The limits of a service, from its settings. Null means no limit. */
export interface ServiceLimits {
  /** The number of proxies that add an address to `X-Forwarded-For`. */
  readonly proxyCount: number;
  readonly requestLimits: RequestLimits | null;
  readonly storageQuota: StorageQuota | null;
}

const numbers = {
  person: {
    field: "ARTIFACT_SERVER_PERSON_REQUESTS_PER_MINUTE",
    maximum: 1_000_000,
    minimum: 1,
  },
  proxyCount: {field: "ARTIFACT_SERVER_PROXY_COUNT", maximum: 10, minimum: 0},
  signIn: {
    field: "ARTIFACT_SERVER_SIGN_INS_PER_MINUTE",
    maximum: 1_000_000,
    minimum: 1,
  },
  storageBytes: {
    field: "ARTIFACT_SERVER_STORAGE_QUOTA_BYTES",
    maximum: 1024 ** 5,
    minimum: 1,
  },
  storageFiles: {
    field: "ARTIFACT_SERVER_STORAGE_QUOTA_FILES",
    maximum: 1_000_000_000,
    minimum: 1,
  },
  visitor: {
    field: "ARTIFACT_SERVER_VISITOR_REQUESTS_PER_MINUTE",
    maximum: 1_000_000,
    minimum: 1,
  },
  workspace: {
    field: "ARTIFACT_SERVER_WORKSPACE_REQUESTS_PER_MINUTE",
    maximum: 10_000_000,
    minimum: 1,
  },
} as const;

const requestLimitsField = "ARTIFACT_SERVER_REQUEST_LIMITS";
const noStorageQuota = "none";

/** The names of the settings that change the limits of a service. */
export type ServiceLimitField =
  | (typeof numbers)[keyof typeof numbers]["field"]
  | typeof requestLimitsField;

/** One setting with a value that no server accepts. */
export interface InvalidServiceLimit {
  readonly field: ServiceLimitField;
  readonly message: string;
}

type Configured = Readonly<Partial<Record<ServiceLimitField, string>>>;

function readNumber(
  configured: Configured,
  name: keyof typeof numbers,
  fallback: number,
): Result.Result<number, InvalidServiceLimit> {
  const {field, maximum, minimum} = numbers[name];
  const value = configured[field] ?? "";
  if (value === "") return Result.succeed(fallback);
  return /^\d+$/u.test(value) && Number(value) >= minimum && Number(value) <= maximum
    ? Result.succeed(Number(value))
    : Result.fail({
      field,
      message: `${field} must be an integer from ${minimum} through ${maximum}.`,
    });
}

/**
 * Read the storage quota. Without a setting, a workspace has the default and
 * another installation has no quota, because one operator owns all its data.
 */
export function readStorageQuota(
  configured: Configured,
  fallback: StorageQuota | null,
): Result.Result<StorageQuota | null, InvalidServiceLimit> {
  const {storageBytes, storageFiles} = numbers;
  if (configured[storageBytes.field] === noStorageQuota) return Result.succeed(null);
  const isSet = [storageBytes, storageFiles]
    .some(({field}) => (configured[field] ?? "") !== "");
  if (!isSet) return Result.succeed(fallback);
  return Result.all({
    bytes: readNumber(configured, "storageBytes", defaultStorageQuota.bytes),
    files: readNumber(configured, "storageFiles", defaultStorageQuota.files),
  });
}

function readRequestLimits(
  configured: Configured,
  enabled: boolean,
): Result.Result<RequestLimits | null, InvalidServiceLimit> {
  const mode = configured[requestLimitsField] ?? "";
  if (mode !== "" && mode !== "on" && mode !== "off") {
    return Result.fail({
      field: requestLimitsField,
      message: `${requestLimitsField} must be on or off.`,
    });
  }
  const limits = Result.all({
    person: readNumber(configured, "person", defaultRequestLimits.person),
    signIn: readNumber(configured, "signIn", defaultRequestLimits.signIn),
    visitor: readNumber(configured, "visitor", defaultRequestLimits.visitor),
    workspace: readNumber(configured, "workspace", defaultRequestLimits.workspace),
  });
  return Result.map(
    limits,
    (values) => (mode === "" ? enabled : mode === "on") ? values : null,
  );
}

/**
 * Read the limits of a server. They are on in the workspace service, where
 * anybody can be a customer. Another installation turns them on with a setting.
 */
export function readServiceLimits(
  configured: Configured,
  {workspaces}: {readonly workspaces: boolean},
): Result.Result<ServiceLimits, InvalidServiceLimit> {
  return Result.all({
    proxyCount: readNumber(configured, "proxyCount", 1),
    requestLimits: readRequestLimits(configured, workspaces),
    storageQuota: readStorageQuota(
      configured,
      workspaces ? defaultStorageQuota : null,
    ),
  });
}
