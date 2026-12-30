import {
  createExternalStorageRuntime,
  type ExternalStorageRuntimeConfig,
} from "./create-external-storage-runtime.js";
import {
  type HttpListenerConfig,
  type RunningHttpListener,
  serveHttp,
} from "./serve-http.js";
import type {ServiceLimits} from "../core/service-limits.js";
import {createRequestGate, withRequestLimits} from "../http/request-gate.js";
import {createRuntimeLifecycle} from "../lifecycle/runtime-readiness.js";

/** External-storage server settings for one process. */
export interface ExternalStorageServerConfig
  extends Omit<ExternalStorageRuntimeConfig, "credentialAccepted" | "storageQuota">,
    Omit<HttpListenerConfig, "proxyCount"> {
  /** Limits for the requests and the stored files; absent is no limit. */
  readonly limits?: ServiceLimits;
}

/** One running stateless external-storage process. */
export type RunningExternalStorageServer = RunningHttpListener;

/** Start one external-storage process after provider readiness succeeds. */
export async function startExternalStorageServer(
  config: ExternalStorageServerConfig,
): Promise<RunningExternalStorageServer> {
  if (config.interactiveIdentityProvider === undefined) {
    throw new Error(
      "A private-team server requires exactly one OIDC or WorkOS browser-login provider.",
    );
  }
  const lifecycle = config.runtimeLifecycle ?? createRuntimeLifecycle();
  const {limits} = config;
  const gate = createRequestGate(limits?.requestLimits ?? null);
  const runtime = await createExternalStorageRuntime({
    ...config,
    credentialAccepted: gate?.accept,
    storageQuota: limits?.storageQuota ?? null,
    runtimeLifecycle: lifecycle,
  });
  return serveHttp({...config, proxyCount: limits?.proxyCount ?? 0}, {
    close: () => runtime.close(),
    fetch: withRequestLimits(gate, config.installationId, (request) =>
      runtime.app.fetch(request)),
    lifecycle,
  });
}
