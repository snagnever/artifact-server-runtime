import {describe, expect, test} from "vitest";

import type {RequestLimits} from "../../src/core/service-limits.js";
import {clientAddress} from "../../src/http/client-address.js";
import {RequestGate} from "../../src/http/request-gate.js";

const limits: RequestLimits = {person: 4, signIn: 2, visitor: 6, workspace: 10};
const address = "198.51.100.7";
const wrong = () => new Response(null, {status: 401});
const right = () => new Response("ok");

function startGate(changed: Partial<RequestLimits> = {}) {
  let now = 0;
  const gate = new RequestGate({...limits, ...changed}, () => now);
  return {
    gate,
    pass: (milliseconds: number) => {
      now += milliseconds;
    },
    /** Send requests at the same time, and return the status of each one. */
    send: async (
      count: number,
      headers: (index: number) => Readonly<Record<string, string>>,
      respond: () => Response = right,
      from: string | null = address,
      path = "/api/v1/artifacts",
    ) => {
      const answers = await Promise.all(Array.from({length: count}, (_, index) =>
        gate.answer(
          new Request(`https://example.com${path}`, {headers: headers(index)}),
          from,
          async () => {
            await Promise.resolve();
            return respond();
          },
        )));
      return answers.map(({status}) => status);
    },
  };
}

const passed = (count: number, refused: number, status = 200) => [
  ...Array.from({length: count}, () => status),
  ...Array.from({length: refused}, () => 429),
];
const nothing = () => ({});
const bearer = (key: string) => () => ({Authorization: `Bearer ${key}`});

const different = (index: number) => ({Authorization: `Bearer key-${index}`});

describe("the limits of requests", () => {
  test("OPS-015-B: each person, address, sign-in, and workspace has its own number, and the requests come back with the time", async () => {
    const {gate, pass, send} = startGate();
    gate.accept("key-of-ana", "ana");
    gate.accept("session-of-ana", "ana");
    gate.accept("key-of-ben", "ben");
    expect(await send(2, bearer("key-of-ana"))).toEqual(passed(2, 0));
    // The session and the key belong to one person.
    expect(await send(3, () => ({Cookie: "__Host-artifact_session=session-of-ana"})))
      .toEqual(passed(2, 1));
    expect(await send(1, bearer("key-of-ben"))).toEqual(passed(1, 0));
    expect(await send(7, nothing)).toEqual(passed(6, 1));
    expect(await send(1, nothing, right, "198.51.100.8")).toEqual(passed(1, 0));
    expect(await send(3, nothing, right, "198.51.100.9", "/auth/login"))
      .toEqual(passed(2, 1));

    // Ana has 4 requests in one minute, so one comes back after 15 seconds.
    const refused = await gate.answer(
      new Request("https://example.com/api/v1/artifacts", {
        headers: bearer("key-of-ana")(),
      }),
      address,
      right,
    );
    expect(refused.headers.get("Retry-After")).toBe("15");
    expect(await refused.json()).toEqual({
      error: {
        code: "REQUEST_RATE_LIMITED",
        message: "There were too many requests. Try again in 15 seconds.",
        retryAfterSeconds: 15,
      },
    });
    pass(15_000);
    expect(await send(2, bearer("key-of-ana"))).toEqual(passed(1, 1));

    const request = new Request("https://example.com/", {
      headers: {"Accept-Language": "pt-BR", "Sec-Fetch-Dest": "document"},
    });
    const entered = Array.from({length: 11}, () => gate.enterWorkspace(request, "first"));
    expect(entered.filter((answer) => answer === null)).toHaveLength(10);
    expect(gate.enterWorkspace(request, "second")).toBeNull();
    const page = entered.at(-1);
    expect(page?.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(await page?.text()).toContain("Houve pedidos demais");
  });

  test("OPS-015-F: changed credentials, requests at the same time, and a wrong key give no more requests", async () => {
    const invented = startGate();
    // An invented cookie does not make a new person.
    expect(await invented.send(8, (index) => ({Cookie: `artifact_session=${index}`})))
      .toEqual(passed(6, 2));

    const wrongKeys = startGate({visitor: 100});
    expect(await wrongKeys.send(5, different, wrong)).toEqual(passed(2, 3, 401));
    wrongKeys.gate.accept("key-of-ana", "ana");
    expect(await wrongKeys.send(1, bearer("key-of-ana"))).toEqual(passed(1, 0));

    // One agent with an old key sends it again and again.
    const oldKey = startGate({visitor: 100});
    expect(await oldKey.send(1, bearer("old"), wrong)).toEqual([401]);
    expect(await oldKey.send(6, bearer("old"), wrong)).toEqual(passed(2, 4, 401));
    expect(await oldKey.send(1, bearer("new"))).toEqual(passed(1, 0));

    // A valid key uses nothing of the number for wrong keys.
    const valid = startGate({visitor: 100});
    for (let index = 0; index < 5; index += 1) {
      // eslint-disable-next-line no-await-in-loop -- Each request starts after the last answer.
      expect(await valid.send(1, different)).toEqual(passed(1, 0));
    }
  });

  test.each([
    ["the connection, without a proxy", "192.0.2.1", "203.0.113.9", 0, "192.0.2.1"],
    ["the entry of the proxy", "10.0.0.1", "203.0.113.9, 198.51.100.7", 1, "198.51.100.7"],
    ["the entry of the first of two proxies", "10.0.0.1", "203.0.113.9, 198.51.100.7, 10.0.0.2", 2, "198.51.100.7"],
    ["the only entry, with fewer entries than proxies", "10.0.0.1", "198.51.100.7", 2, "198.51.100.7"],
    ["the connection, without a header", "10.0.0.1", undefined, 1, "10.0.0.1"],
    ["the connection, with a text that is no address", "10.0.0.1", "unknown", 1, "10.0.0.1"],
    ["an address with a port", "10.0.0.1", "198.51.100.7:4711", 1, "198.51.100.7"],
    ["an IPv4 address in an IPv6 socket", "::ffff:192.0.2.1", undefined, 0, "192.0.2.1"],
    ["the network of an IPv6 address", "2001:DB8::7", undefined, 0, "2001:db8:0:0"],
    ["the network of an IPv6 address with a port", "::1", "[2001:db8:1:2:3:4:5:6]:443", 1, "2001:db8:1:2"],
    ["nothing, without an address", undefined, undefined, 1, null],
  ])("the address of a visitor is %s", (_, socket, forwarded, proxies, expected) => {
    expect(clientAddress(socket, forwarded, proxies)).toBe(expected);
  });
});
