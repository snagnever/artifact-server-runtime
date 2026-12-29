import {once} from "node:events";
import {createServer, type Server} from "node:http";

import {z} from "zod";

/** The files of a local test: the page, `test.json`, and the test script. */
export type LocalFiles = ReadonlyMap<string, string>;

/** A static server, as an agent starts one in the directory of its page. */
export class LocalPageServer {
  readonly baseUrl: string;
  /** The files of the directory. A test can replace one between two visits. */
  files: LocalFiles = new Map();
  /** The path of each request that found no file. */
  readonly missing: string[] = [];
  readonly #server: Server;

  private constructor(server: Server, port: number) {
    this.#server = server;
    this.baseUrl = `http://127.0.0.1:${port}`;
    server.on("request", (request, response) => {
      const path = (request.url ?? "/").split("?", 1)[0] ?? "/";
      const content = this.files.get(path === "/" ? "/index.html" : path);
      if (content === undefined) {
        this.missing.push(path);
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {"Content-Type": mediaTypeOf(path)}).end(content);
    });
  }

  static async start(): Promise<LocalPageServer> {
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const {port} = z.object({port: z.number()}).parse(server.address());
    return new LocalPageServer(server, port);
  }

  async stop(): Promise<void> {
    this.#server.close();
    this.#server.closeAllConnections();
    await once(this.#server, "close");
  }
}

function mediaTypeOf(path: string): string {
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  return path.endsWith(".json") ? "application/json" : "text/html; charset=utf-8";
}
