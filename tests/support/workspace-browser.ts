import {request} from "node:http";

/** Send one request as a proxy does, with the public host in its header. */
export function send(
  port: number,
  url: string,
  options: {
    readonly body?: string | Uint8Array;
    readonly headers?: Readonly<Record<string, string>>;
    readonly method?: string;
  } = {},
): Promise<Response> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const outgoing = request({
      agent: false,
      headers: {
        Host: target.host,
        "X-Forwarded-Proto": target.protocol.slice(0, -1),
        ...options.headers,
      },
      hostname: "127.0.0.1",
      method: options.method ?? "GET",
      path: `${target.pathname}${target.search}`,
      port,
    }, (incoming) => {
      const chunks: Uint8Array[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        const headers = new Headers();
        for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
          headers.append(
            incoming.rawHeaders[index] ?? "",
            incoming.rawHeaders[index + 1] ?? "",
          );
        }
        const status = incoming.statusCode ?? 500;
        const empty = status === 204 || status === 304;
        resolve(new Response(empty ? null : Buffer.concat(chunks), {headers, status}));
      });
    });
    outgoing.once("error", reject);
    outgoing.end(options.body);
  });
}

/** The page that a browser shows after each redirect. */
export interface OpenedPage {
  readonly response: Response;
  readonly text: string;
  /** Each address of the way, the last one included. */
  readonly trail: readonly string[];
  readonly url: string;
}

const maximumRedirects = 12;

/**
 * One browser in front of the proxy of the service. It keeps the cookies of
 * each host apart and follows the redirects, also through the login provider.
 */
export class WorkspaceBrowser {
  readonly #cookies = new Map<string, Map<string, string>>();
  readonly #language: string;
  readonly #port: number;

  constructor(port: number, language = "en") {
    this.#language = language;
    this.#port = port;
  }

  /** The cookies that this browser sends to one origin. */
  cookies(origin: string): string {
    return [...this.#cookies.get(new URL(origin).host) ?? []]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  /** Open one address, or follow the redirects until one address. */
  async open(address: string, stopAt?: string): Promise<OpenedPage> {
    return this.#follow(address, {}, stopAt);
  }

  /** Send the form of a page with the origin of this page. */
  submit(
    address: string,
    fields: Readonly<Record<string, string>>,
    origin = new URL(address).origin,
  ): Promise<OpenedPage> {
    return this.#follow(address, {
      body: new URLSearchParams(fields).toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: origin,
      },
      method: "POST",
    });
  }

  async #follow(
    address: string,
    first: Parameters<typeof send>[2],
    stopAt?: string,
  ): Promise<OpenedPage> {
    const trail: string[] = [];
    let options = first;
    let url = address;
    while (trail.length < maximumRedirects) {
      trail.push(url);
      // eslint-disable-next-line no-await-in-loop -- Each answer names the next address.
      const response = await this.#request(url, options);
      const location = response.headers.get("location");
      const next = location === null ? null : new URL(location, url).toString();
      if (next === null || (stopAt !== undefined && next.startsWith(stopAt))) {
        return {
          response,
          // eslint-disable-next-line no-await-in-loop -- This is the last answer.
          text: await response.text(),
          trail: next === null ? trail : [...trail, next],
          url: next ?? url,
        };
      }
      options = {};
      url = next;
    }
    throw new Error(`The browser did not arrive: ${trail.join(" ")}`);
  }

  async #request(
    url: string,
    options: Parameters<typeof send>[2],
  ): Promise<Response> {
    const {host, protocol} = new URL(url);
    // Only the login provider of the test has no proxy with a certificate.
    if (protocol === "http:") return fetch(url, {redirect: "manual"});
    const response = await send(this.#port, url, {
      ...options,
      headers: {
        Accept: "text/html",
        "Accept-Language": this.#language,
        Cookie: this.cookies(url),
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        ...options?.headers,
      },
    });
    const jar = this.#cookies.get(host) ?? new Map<string, string>();
    this.#cookies.set(host, jar);
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = cookie.split(";");
      const name = pair.slice(0, pair.indexOf("="));
      if (attributes.some((attribute) => attribute.trim() === "Max-Age=0")) jar.delete(name);
      else jar.set(name, pair.slice(name.length + 1));
    }
    return response;
  }
}
