import {createServer} from "node:http";

import {expect, test} from "@playwright/test";
import {z} from "zod";

import {defaultDocumentLimits} from "../../src/core/artifact-data.js";
import {TestClock} from "../support/artifact-data.js";
import {
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {
  htmlPage,
  PageDataFixture,
  previewOf,
} from "./page-data-fixture.js";

const pageScript = '<script src="/.artifactserver/runtime.js"></script>';

const poll = htmlPage("index.html", `
  <head><title>Lunch poll</title>${pageScript}</head>
  <h1>Lunch poll</h1>
  <button id="pizza">Vote for pizza</button>
  <p id="vote">loading</p>
  <script>
    const {shared, whoami} = window.artifactServer.data;
    const show = (text) => { document.getElementById("vote").textContent = text; };
    const read = async () => {
      const {visitorId} = await whoami();
      const {documents} = await shared("votes").list();
      const mine = documents.find(({author}) => author === visitorId);
      show(mine ? "Your vote: " + mine.value.choice : "No vote");
    };
    const report = (error) => show("Error: " + error.code);
    document.getElementById("pizza").addEventListener("click", async () => {
      try {
        const {visitorId} = await whoami();
        await shared("votes").set(visitorId, {choice: "pizza"});
        await read();
      } catch (error) { report(error); }
    });
    read().catch(report);
  </script>`);

/** Try to load an image, a font, and media files from another host. */
const externalMedia = (host: string) => `
  <img alt="" src="${host}/image.png">
  <video src="${host}/video.mp4"></video>
  <style>
    @font-face { font-family: outside; src: url("${host}/font.woff2"); }
    h1 { background: url("${host}/background.png"); font-family: outside; }
  </style>`;

/** Record what the browser refused to load. */
const reportBlocked = `
  <ul id="blocked"></ul>
  <script>
    addEventListener("securitypolicyviolation", ({blockedURI, effectiveDirective}) => {
      const item = document.createElement("li");
      item.textContent = effectiveDirective + " " + blockedURI;
      document.getElementById("blocked").append(item);
    });
  </script>`;

/** Speak the bridge protocol without the page script. */
const speakProtocol = `
  <pre id="result"></pre>
  <script>
    const received = [];
    addEventListener("message", ({data}) => received.push(data));
    const offer = (target, key) => new Promise((resolve) => {
      const {port1, port2} = new MessageChannel();
      const waiting = new Map();
      const request = (message) => new Promise((settle) => {
        waiting.set(message.id, settle);
        port1.postMessage(message);
      });
      port1.onmessage = ({data}) => {
        received.push(data);
        if (data.type) resolve({answer: data.type, request});
        else waiting.get(data.id)?.(data.ok ? "ok" : data.error.code);
      };
      target.postMessage({key, protocol: 1, type: "artifact-server-runtime-connect"}, "*", [port2]);
    });
    const show = (result) => {
      document.getElementById("result").textContent = JSON.stringify(result);
    };
  </script>`;

const votes = '{collection: "votes", scope: "shared"}';

const hostilePage = (host: string) => htmlPage("index.html", `
  <head><title>Hostile page</title></head>
  <h1>Hostile page</h1>${reportBlocked}${externalMedia(host)}${speakProtocol}
  <iframe id="nested" src="nested.html"></iframe>
  <script>
    (async () => {
      const key = document.querySelector('meta[name="artifact-server-runtime"]').content;
      const wrongKey = await offer(parent, "wrong");
      const first = await offer(parent, key);
      const second = await offer(parent, key);
      const votes = ${votes};
      const {request} = first;
      const refused = await Promise.all([
        request({id: 1, operation: "publish"}),
        request({id: 2, operation: "get", ...votes, artifactId: "other", documentId: "a"}),
        request({id: 3, operation: "get", ...votes, documentId: ".."}),
        request({id: 4, operation: "get", ...votes, collection: "../../runtime", documentId: "a"}),
        request({id: 5, operation: "set", ...votes, documentId: "a", value: {text: "x".repeat(300 * 1024)}}),
      ]);
      const repeatedId = await request({id: 5, operation: "whoami"});
      const connections = [wrongKey.answer, first.answer, second.answer];
      show({connections, refused, repeatedId});
      const accepted = [
        await request({id: 6, operation: "whoami"}),
        await request({id: 7, operation: "set", ...votes, documentId: "a", value: {choice: "a"}}),
        await request({id: 8, operation: "get", ...votes, documentId: "a"}),
        await request({id: 9, operation: "list", ...votes}),
        await request({id: 10, operation: "get", collection: "config", documentId: "a", scope: "shared"}),
      ];
      show({accepted, html: document.documentElement.outerHTML, received});
    })();
  </script>`);

const nestedPage = (host: string) => htmlPage("nested.html", `
  <head><title>Nested</title>${pageScript}</head>
  <h1>Nested</h1>${reportBlocked}${externalMedia(host)}${speakProtocol}
  <script>
    (async () => {
      const script = await window.artifactServer.data.whoami().catch(({code}) => code);
      const {answer} = await offer(parent.parent, "stolen");
      show({answer, script});
    })();
  </script>`);

/** A server outside the installation that records each request. */
interface Collector {
  readonly paths: readonly string[];
  readonly stop: () => Promise<void>;
  readonly url: string;
}

async function startCollector(): Promise<Collector> {
  const paths: string[] = [];
  const server = createServer((request, response) => {
    paths.push(request.url ?? "");
    response.writeHead(404, {"Access-Control-Allow-Origin": "*"}).end();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const {port} = z.object({port: z.number()}).loose().parse(server.address());
  return {
    paths,
    stop: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
    url: `http://127.0.0.1:${port}`,
  };
}

test.describe("Page data in Review", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let collector: Collector;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    collector = await startCollector();
  });

  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
    await collector.stop();
  });

  test("RTM-006-B: a poll page asks for consent through Review, stores a vote, and shows the same vote after a reload", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    const published = await pages.publish([poll]);
    const preview = await pages.open(published);

    const request = page.getByRole("region", {name: "Data request"});
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("votes");
    await expect(request).toContainText("Your personal area");
    await expect(preview.locator("#vote")).toHaveText("loading");
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(request).toHaveCount(0);
    await expect(preview.locator("#vote")).toHaveText("No vote");

    await preview.getByRole("button", {name: "Vote for pizza"}).click();
    await expect(preview.locator("#vote")).toHaveText("Your vote: pizza");
    expect(await pages.documents(published, "votes"))
      .toMatchObject([{revision: 1, value: {choice: "pizza"}}]);

    await page.reload();
    await expect(previewOf(page).locator("#vote")).toHaveText("Your vote: pizza");
    await expect(request).toHaveCount(0);
  });

  test("RTM-006-F: a nested frame, a second port, an unknown operation, and an oversized message are refused, no identity reaches the page, and no media request leaves the content host", async () => {
    const {page} = fixture;
    const {actor, email, name, sessionToken} = await pages.signIn("Ada Voter", "ada@example.test");
    const published = await pages.publish([hostilePage(collector.url), nestedPage(collector.url)]);
    const preview = await pages.open(published);
    const nested = preview.frameLocator("#nested");
    const result = preview.locator("#result");

    await expect(nested.locator("#result"))
      .toHaveText(JSON.stringify({answer: "refused", script: "unavailable"}));
    await expect(result).toHaveText(JSON.stringify({
      connections: ["refused", "ready", "refused"],
      refused: [
        "invalid_request", "invalid_request", "invalid_request", "invalid_request", "too_large",
      ],
      repeatedId: "invalid_request",
    }));

    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(result).toContainText("accepted");
    const seen = await result.textContent() ?? "";
    const {accepted, received} = z.object({
      accepted: z.array(z.string()),
      received: z.array(z.unknown()),
    }).parse(JSON.parse(seen));
    expect(accepted).toEqual(["ok", "ok", "ok", "ok", "not_declared"]);
    expect(received).toContainEqual({
      id: 6,
      ok: true,
      value: {manager: false, visitorId: expect.stringMatching(/^vis_/u)},
    });
    const secrets = [
      actor.id,
      actor.cookies.csrf,
      sessionToken,
      email,
      name,
      fixture.installation.apiToken,
      published.artifact.id,
    ];
    expect(secrets.filter((secret) => seen.includes(secret))).toEqual([]);

    const everyKind = [/^font-src/u, /^img-src/u, /^media-src/u];
    await Promise.all([preview, nested].flatMap((document) => everyKind.map((kind) =>
      expect(document.locator("#blocked li").filter({hasText: kind}).first())
        .toContainText(collector.url)
    )));
    expect(collector.paths).toEqual([]);

    // The same files reach the other host from an artifact without a
    // declaration, so the check above can fail.
    const undeclared = await pages.publish(
      [htmlPage("index.html", `<h1>Plain page</h1>${externalMedia(collector.url)}`)],
      null,
    );
    await pages.open(undeclared);
    await expect.poll(() => [...new Set(collector.paths)].toSorted())
      .toEqual(["/background.png", "/font.woff2", "/image.png", "/video.mp4"]);
  });

  test("RTM-006: a page uses its documents in a browser that cancels each request of the page to the server", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    // The built-in browser of Claude Desktop does this on the local computer.
    const cancelled: string[] = [];
    await page.route((url) => url.hostname.endsWith(".localhost"), async (route) => {
      const {pathname} = new URL(route.request().url());
      if (route.request().frame().parentFrame()?.parentFrame() !== page.mainFrame()) {
        await route.continue();
        return;
      }
      cancelled.push(pathname);
      await route.abort();
    });
    const picture = '<img alt="" src="picture.png">';
    const preview = await pages.open(await pages.publish([
      {...poll, bytes: new TextEncoder().encode(new TextDecoder().decode(poll.bytes) + picture)},
    ]));

    await page.getByRole("region", {name: "Data request"})
      .getByRole("button", {exact: true, name: "Allow"}).click();
    await preview.getByRole("button", {name: "Vote for pizza"}).click();
    await expect(preview.locator("#vote")).toHaveText("Your vote: pizza");
    // The picture proves that the browser of this test cancels the requests.
    expect(cancelled).toEqual(["/picture.png"]);
  });

  test("RTM-006: a page with its own content policy loads the script from its address", async () => {
    await pages.signIn("Ada Voter", "ada@example.test");
    const preview = await pages.open(await pages.publish([
      htmlPage("index.html", `
        <head>
          <title>Own policy</title>
          <meta http-equiv="Content-Security-Policy" content="script-src http://*.localhost:*">
          ${pageScript}
          <script src="page.js"></script>
        </head>
        <body></body>`),
      {
        bytes: new TextEncoder().encode(
          'addEventListener("load", () => { document.body.textContent = typeof window.artifactServer; });',
        ),
        mediaType: "text/javascript; charset=utf-8",
        path: "page.js",
      },
    ]));

    await expect(preview.locator("body")).toHaveText("object");
  });

  test("RTM-006: a page keeps working after a refusal, and the person can change the answer in Details", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    const published = await pages.publish([poll]);
    const preview = await pages.open(published);
    const vote = preview.locator("#vote");
    const request = page.getByRole("region", {name: "Data request"});
    await request.getByRole("button", {name: "Don’t allow"}).click();
    await expect(vote).toHaveText("Error: consent_required");
    await expect(request).toHaveCount(0);

    const openInspector = page.getByRole("button", {name: "Open inspector"});
    if (await openInspector.isVisible()) await openInspector.click();
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(page.getByText("You did not allow what this page asks for.")).toBeVisible();
    await page.getByRole("button", {name: "See and change"}).click();
    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(page.getByText("You allowed what this page asks for.")).toBeVisible();
    await preview.getByRole("button", {name: "Vote for pizza"}).click();
    await expect(vote).toHaveText("Your vote: pizza");

    // A new declaration needs a new answer, also in an open page.
    await pages.declare(published, {
      data: {collections: {votes: {read: "public", write: "author"}}},
      version: 1,
    });
    await preview.getByRole("button", {name: "Vote for pizza"}).click();
    await expect(request).toContainText("Everyone who can open the artifact can read it.");
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(vote).toHaveText("Your vote: pizza");
  });

  test("RTM-006: the person can change the answer in full screen", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    const published = await pages.publish([poll]);
    const preview = await pages.open(published);
    const url = new URL(page.url());
    url.searchParams.set("view", "focus");
    await page.goto(url.href);
    const vote = preview.locator("#vote");
    const request = page.getByRole("region", {name: "Data request"});
    const more = page.getByRole("button", {name: "More"});
    const permission = page.getByRole("button", {name: "Page permission"});

    await expect(request).toBeVisible();
    await more.click();
    await expect(page.getByRole("button", {name: "Hide this bar"})).toBeVisible();
    await expect(permission).toHaveCount(0);
    await page.keyboard.press("Escape");
    await request.getByRole("button", {name: "Don’t allow"}).click();
    await expect(vote).toHaveText("Error: consent_required");
    await expect(request).toHaveCount(0);

    // Closing the question keeps the answer and returns the focus.
    await more.click();
    await permission.click();
    await expect(request).toContainText("You did not allow what this page asks for.");
    await expect(request.getByRole("heading")).toBeFocused();
    await request.getByRole("button", {name: "Close"}).click();
    await expect(request).toHaveCount(0);
    await expect(more).toBeFocused();
    await preview.getByRole("button", {name: "Vote for pizza"}).click();
    await expect(vote).toHaveText("Error: consent_required");

    await more.click();
    await permission.click();
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(request).toHaveCount(0);
    await preview.getByRole("button", {name: "Vote for pizza"}).click();
    await expect(vote).toHaveText("Your vote: pizza");
    expect(new URL(page.url()).searchParams.get("view")).toBe("focus");

    // The person can also take the permission back.
    await more.click();
    await permission.click();
    await expect(request).toContainText("You allowed what this page asks for.");
    await request.getByRole("button", {name: "Don’t allow"}).click();
    await expect(request).toHaveCount(0);
    await preview.getByRole("button", {name: "Vote for pizza"}).click();
    await expect(vote).toHaveText("Error: consent_required");
  });

  test("RTM-006: a page that the preview navigates to, and a page of an artifact without a declaration, have no connection", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    const status = `<p id="status"></p><script>
      window.artifactServer.data.whoami().then(
        () => { document.getElementById("status").textContent = "connected"; },
        ({code}) => { document.getElementById("status").textContent = code; });
    </script>`;
    const site = await pages.publish([
      htmlPage("index.html", '<h1>First</h1><a href="next.html">Next</a>'),
      htmlPage("next.html", `<head>${pageScript}</head><h1>Second</h1>${status}`),
    ]);
    const preview = await pages.open(site);
    await preview.getByRole("link", {name: "Next"}).click();
    await expect(preview.locator("h1")).toHaveText("Second");
    await expect(preview.locator("#status")).toHaveText("unavailable");

    const undeclared = await pages.publish(
      [htmlPage("index.html", `<head>${pageScript}</head><h1>Plain</h1>${status}`)],
      null,
    );
    const plain = await pages.open(undeclared);
    await expect(plain.locator("h1")).toHaveText("Plain");
    await expect(plain.locator("#status")).toHaveText("unavailable");
    await expect(page.getByRole("region", {name: "Data request"})).toHaveCount(0);
  });

  test("RTM-006: a page cannot send data to a page of another artifact", async () => {
    await pages.signIn("Ada Voter", "ada@example.test");
    const other = await pages.publish([htmlPage("index.html", "<h1>Other artifact</h1>")], null);
    const published = await pages.publish([htmlPage("index.html", `
      <h1>Page with data</h1>${reportBlocked}
      <iframe src="${other.links.version}"></iframe>
      <script>fetch("${other.links.version}").catch(() => {});</script>`)]);
    const preview = await pages.open(published);
    const blocked = preview.locator("#blocked li");
    await expect(blocked.filter({hasText: /^frame-src/u})).toHaveCount(1);
    await expect(blocked.filter({hasText: /^connect-src/u})).toHaveCount(1);
  });

  test("RTM-006: more than 32 requests wait in the page and all of them finish", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    const published = await pages.publish([htmlPage("index.html", `
      <head>${pageScript}</head><p id="status">waiting</p>
      <script>
        const notes = window.artifactServer.data.personal("notes");
        const ids = Array.from({length: 80}, (_, index) => "note-" + index);
        (async () => {
          await Promise.all(ids.map((id) => notes.set(id, {id})));
          const first = await notes.list({limit: 50});
          const second = await notes.list({cursor: first.nextCursor, limit: 50});
          document.getElementById("status").textContent =
            first.documents.length + " and " + second.documents.length;
        })().catch(({code}) => { document.getElementById("status").textContent = code; });
      </script>`)]);
    const preview = await pages.open(published);
    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(preview.locator("#status")).toHaveText("50 and 30");
  });

  test("RTM-011: a page learns that the person wrote too often, and the other documents stay readable", async ({browser}) => {
    const limited = await startBrowserFixture(browser, {
      clock: new TestClock(new Date().toISOString()),
      // The request before the answer of the person also counts.
      documentLimits: {...defaultDocumentLimits, writesPerMinute: 3},
    });
    try {
      const limitedPages = await PageDataFixture.start(limited);
      await limitedPages.signIn("Ada Voter", "ada@example.test");
      const published = await limitedPages.publish([htmlPage("index.html", `
        <head>${pageScript}</head><p id="status">waiting</p>
        <script>
          const notes = window.artifactServer.data.personal("notes");
          (async () => {
            await notes.set("a", {});
            await notes.set("b", {});
            const code = await notes.set("c", {}).catch((error) => error.code);
            const {documents} = await notes.list();
            document.getElementById("status").textContent = code + " " + documents.length;
          })();
        </script>`)]);
      const preview = await limitedPages.open(published);
      await limited.page.getByRole("button", {exact: true, name: "Allow"}).click();
      await expect(preview.locator("#status")).toHaveText("rate_limited 2");
    } finally {
      await stopBrowserFixture(limited);
    }
  });
});
