import {
  createExternalStorageRuntime,
  type ExternalStorageRuntimeConfig,
} from "./create-external-storage-runtime.js";
import {
  type HttpListenerConfig,
  type RunningHttpListener,
  serveHttp,
} from "./serve-http.js";
import {createRuntimeLifecycle} from "../lifecycle/runtime-readiness.js";

/** External-storage server settings for one process. */
export interface ExternalStorageServerConfig
  extends ExternalStorageRuntimeConfig, HttpListenerConfig {}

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
  const runtime = await createExternalStorageRuntime({
    ...config,
    runtimeLifecycle: lifecycle,
  });
  return serveHttp(config, {
    close: () => runtime.close(),
    fetch: runtime.app.fetch,
    lifecycle,
  });
}
