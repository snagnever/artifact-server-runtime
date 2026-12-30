import {once} from "node:events";
import {createServer} from "node:http";

import {getRequestListener} from "@hono/node-server";
import {z} from "zod";

import {withClientAddress} from "../http/client-address.js";
import {withNodeResponseCompression} from
  "../http/node-response-compression.js";
import type {ClientAddress} from "../http/request-gate.js";
import {createGracefulHttpShutdown} from
  "../lifecycle/graceful-http-shutdown.js";
import type {RuntimeLifecycle} from "../lifecycle/runtime-readiness.js";

const serverAddressSchema = z.object({
  address: z.string().min(1),
  port: z.number().int().positive(),
});

/** Where one stateless process listens, and how long its stop can take. */
export interface HttpListenerConfig {
  readonly hostname: string;
  readonly port: number;
  /** The proxies in front of this process. Absent is none. */
  readonly proxyCount?: number;
  readonly readinessWithdrawalMilliseconds?: number;
  readonly shutdownDeadlineMilliseconds?: number;
}

/** One listener that answers requests until it closes. */
export interface RunningHttpListener {
  readonly hostname: string;
  readonly port: number;
  close(): Promise<void>;
}

/** Listen, mark the process ready, and close the resources after the requests. */
export async function serveHttp(
  config: HttpListenerConfig,
  application: {
    readonly close: () => Promise<void>;
    readonly fetch: (
      request: Request,
      address: ClientAddress,
    ) => Response | Promise<Response>;
    readonly lifecycle: RuntimeLifecycle;
  },
): Promise<RunningHttpListener> {
  const server = createServer(
    getRequestListener(withNodeResponseCompression(
      withClientAddress(application.fetch, config.proxyCount ?? 0),
    ), {
      hostname: config.hostname,
    }),
  );
  const listening = once(server, "listening");
  try {
    server.listen(config.port, config.hostname);
    await listening;
  } catch (cause) {
    server.closeAllConnections();
    await application.close();
    throw cause;
  }
  const address = serverAddressSchema.parse(server.address());
  application.lifecycle.markReady();
  const close = createGracefulHttpShutdown({
    closeResources: application.close,
    lifecycle: application.lifecycle,
    readinessWithdrawalMilliseconds:
      config.readinessWithdrawalMilliseconds ?? 0,
    server,
    shutdownDeadlineMilliseconds:
      config.shutdownDeadlineMilliseconds ?? 10_000,
  });
  return {
    hostname: address.address,
    port: address.port,
    close,
  };
}
