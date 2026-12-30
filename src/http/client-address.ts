import {isIP} from "node:net";

import type {Http2Bindings, HttpBindings} from "@hono/node-server";

const mappedIpv4Prefix = "::ffff:";

/** Remove the port, the brackets, and the zone that a proxy or a socket adds. */
function plainAddress(value: string): string {
  const text = value.trim();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/u.exec(text)?.[1];
  const withPort = /^(\d+\.\d+\.\d+\.\d+):\d+$/u.exec(text)?.[1];
  return (bracketed ?? withPort ?? text).split("%", 1)[0] ?? "";
}

/**
 * The part of an address that belongs to one customer of a network. One IPv6
 * customer has at least 2^64 addresses, so only the first half counts.
 */
function networkOf(value: string): string | null {
  const address = plainAddress(value).toLowerCase();
  const mapped = address.startsWith(mappedIpv4Prefix)
    ? address.slice(mappedIpv4Prefix.length)
    : address;
  if (isIP(mapped) === 4) return mapped;
  if (isIP(address) !== 6) return null;
  const [start = "", end] = address.split("::", 2);
  const first = start === "" ? [] : start.split(":");
  const last = end === undefined || end === "" ? [] : end.split(":");
  const zeros = Array.from({length: 8 - first.length - last.length}, () => "0");
  return [...first, ...zeros, ...last].slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(":");
}

/**
 * Find the network address of a visitor. Each proxy adds the address that it
 * sees to the end of `X-Forwarded-For`, and a visitor can write the start of
 * it. So only the entries of the known proxies count.
 */
export function clientAddress(
  socketAddress: string | undefined,
  forwardedFor: string | undefined,
  proxyCount: number,
): string | null {
  const chain = forwardedFor === undefined ? [] : forwardedFor.split(",");
  const forwarded = proxyCount === 0
    ? undefined
    : chain.at(-proxyCount) ?? chain[0];
  return (forwarded === undefined ? null : networkOf(forwarded)) ??
    (socketAddress === undefined ? null : networkOf(socketAddress));
}

/** Give the network address of the visitor to a server that has request limits. */
export function withClientAddress(
  respond: (
    request: Request,
    address: string | null,
  ) => Promise<Response> | Response,
  proxyCount: number,
): (
  request: Request,
  bindings: Http2Bindings | HttpBindings,
) => Promise<Response> | Response {
  return (request, {incoming}) =>
    respond(
      request,
      clientAddress(
        incoming.socket.remoteAddress,
        request.headers.get("x-forwarded-for") ?? undefined,
        proxyCount,
      ),
    );
}
