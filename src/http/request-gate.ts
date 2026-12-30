import {digestIdentitySecret} from "../application/installation-access.js";
import {errorCodes} from "../core/errors.js";
import type {RequestLimits} from "../core/service-limits.js";
import {tooManyRequestsPageHtml, tooManyRequestsPageHeaders} from
  "./too-many-requests-page.js";

/** The most limits, and the most known credentials, that one process keeps. */
const maximumEntries = 50_000;
const credentialMemoryMilliseconds = 10 * 60 * 1_000;
const bearerPattern = /^Bearer +(\S+)$/iu;
const sessionCookiePattern = /^(?:__Host-)?artifact_/u;
const signInPaths: ReadonlySet<string> = new Set(["/auth/login", "/enter"]);
const publicFormPath = "/report";

/** A map that forgets the entry that nobody used for the longest time. */
class RecentMap<Value> {
  readonly #entries = new Map<string, Value>();

  get(key: string): Value | undefined {
    const value = this.#entries.get(key);
    if (value !== undefined) this.set(key, value);
    return value;
  }

  set(key: string, value: Value): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    if (this.#entries.size > maximumEntries) {
      const oldest = this.#entries.keys().next();
      if (!oldest.done) this.#entries.delete(oldest.value);
    }
  }
}

interface Allowance {
  readonly left: number;
  readonly measuredAt: number;
}

/** Counts requests. A used request comes back after its part of one minute. */
class RequestCounter {
  readonly #allowances = new RecentMap<Allowance>();
  readonly #now: () => number;

  constructor(now: () => number) {
    this.#now = now;
  }

  /** The seconds until the next request can pass. Zero is now. */
  waitSeconds(key: string, perMinute: number): number {
    const {left} = this.#read(key, perMinute);
    return left >= 1 ? 0 : Math.max(1, Math.ceil((1 - left) * 60 / perMinute));
  }

  count(key: string, perMinute: number): void {
    this.#change(key, perMinute, -1);
  }

  /** Remove a counted request that does not belong to this limit. */
  giveBack(key: string, perMinute: number): void {
    this.#change(key, perMinute, 1);
  }

  #change(key: string, perMinute: number, amount: number): void {
    const {left, measuredAt} = this.#read(key, perMinute);
    this.#allowances.set(key, {
      left: Math.min(perMinute, Math.max(0, left + amount)),
      measuredAt,
    });
  }

  #read(key: string, perMinute: number): Allowance {
    const measuredAt = this.#now();
    const last = this.#allowances.get(key);
    if (last === undefined) return {left: perMinute, measuredAt};
    const returned = (measuredAt - last.measuredAt) * perMinute / 60_000;
    return {left: Math.min(perMinute, last.left + returned), measuredAt};
  }
}

/** The network address of the sender of a request, if the server knows it. */
export type ClientAddress = string | null;

/**
 * Refuses the requests above the limits before they reach the database. The
 * numbers are in the memory of one process, because a shared count would cost
 * more than most requests.
 */
export class RequestGate {
  readonly #counter: RequestCounter;
  readonly #limits: RequestLimits;
  readonly #now: () => number;
  /** The person behind each credential that the server accepted lately. */
  readonly #people = new RecentMap<{readonly id: string; readonly until: number}>();
  readonly #refusedKeys = new RecentMap<true>();

  constructor(limits: RequestLimits, now: () => number = () => performance.now()) {
    this.#counter = new RequestCounter(now);
    this.#limits = limits;
    this.#now = now;
  }

  /** Learn the person of a credential. Only a valid credential comes here. */
  readonly accept = (credential: string, personId: string): void => {
    this.#people.set(digestIdentitySecret(credential), {
      id: personId,
      until: this.#now() + credentialMemoryMilliseconds,
    });
  };

  /** Answer one request, or refuse it above a limit. */
  async answer(
    request: Request,
    address: ClientAddress,
    respond: () => Promise<Response> | Response,
  ): Promise<Response> {
    const key = bearerOf(request);
    const keyDigest = key === null ? null : digestIdentitySecret(key);
    const person = this.#personOf(request, keyDigest);
    if (person !== null) {
      return this.#pass(request, `person:${person}`, this.#limits.person) ??
        respond();
    }
    const refused = address === null
      ? null
      : this.#pass(request, `visitor:${address}`, this.#limits.visitor) ??
        (startsSignIn(request)
          ? this.#pass(request, `sign-in:${address}`, this.#limits.signIn)
          : null);
    if (refused !== null) return refused;
    if (keyDigest === null) return respond();

    // One wrong key again and again must not stop the other people of its
    // network, so it has its own number. Each different wrong key counts for
    // the address.
    const wrongKeys = this.#refusedKeys.get(keyDigest) === true
      ? `key:${keyDigest}`
      : `keys:${address ?? "unknown"}`;
    // The request counts before its answer, so requests at the same time cannot
    // pass together.
    const stopped = this.#pass(request, wrongKeys, this.#limits.signIn);
    if (stopped !== null) return stopped;
    const response = await respond();
    if (response.status === 401) this.#refusedKeys.set(keyDigest, true);
    else this.#counter.giveBack(wrongKeys, this.#limits.signIn);
    return response;
  }

  /** Count one request for its workspace. A response refuses it. */
  enterWorkspace(request: Request, installationId: string): Response | null {
    return this.#pass(request, `workspace:${installationId}`, this.#limits.workspace);
  }

  #pass(request: Request, key: string, perMinute: number): Response | null {
    const wait = this.#counter.waitSeconds(key, perMinute);
    if (wait > 0) return tooManyRequests(request, wait);
    this.#counter.count(key, perMinute);
    return null;
  }

  #personOf(request: Request, keyDigest: string | null): string | null {
    const digests = keyDigest === null
      ? sessionTokensOf(request).map((token) => digestIdentitySecret(token))
      : [keyDigest];
    for (const digest of digests) {
      const known = this.#people.get(digest);
      if (known !== undefined && known.until > this.#now()) return known.id;
    }
    return null;
  }
}

/** Make the gate of a server. Null is a server without request limits. */
export const createRequestGate = (limits: RequestLimits | null): RequestGate | null =>
  limits === null ? null : new RequestGate(limits);

/** Put the limits of one installation in front of its server. */
export function withRequestLimits(
  gate: RequestGate | null,
  installationId: string,
  respond: (request: Request) => Promise<Response> | Response,
): (request: Request, address: ClientAddress) => Promise<Response> | Response {
  if (gate === null) return respond;
  return (request, address) =>
    gate.answer(request, address, () =>
      gate.enterWorkspace(request, installationId) ?? respond(request));
}

function bearerOf(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  return authorization === null
    ? null
    : bearerPattern.exec(authorization)?.[1] ?? authorization;
}

function sessionTokensOf(request: Request): readonly string[] {
  return (request.headers.get("cookie") ?? "").split(";").flatMap((cookie) => {
    const [name = "", ...value] = cookie.trim().split("=");
    return sessionCookiePattern.test(name) ? [value.join("=")] : [];
  }).slice(0, 8);
}

function startsSignIn(request: Request): boolean {
  const {pathname} = new URL(request.url);
  return signInPaths.has(pathname) ||
    (request.method === "POST" && pathname === publicFormPath);
}

function tooManyRequests(request: Request, seconds: number): Response {
  const retry = {"Retry-After": String(seconds)};
  if (request.headers.get("sec-fetch-dest") === "document") {
    return new Response(
      tooManyRequestsPageHtml(
        seconds,
        request.headers.get("accept-language") ?? undefined,
      ),
      {headers: {...tooManyRequestsPageHeaders, ...retry}, status: 429},
    );
  }
  return Response.json({
    error: {
      code: errorCodes.requestRateLimited,
      message: `There were too many requests. Try again in ${seconds} seconds.`,
      retryAfterSeconds: seconds,
    },
  }, {
    headers: {
      ...retry,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
    status: 429,
  });
}
