import {readFile} from "node:fs/promises";

import {expect, type Locator, type Page, test} from "@playwright/test";
import {z} from "zod";

import type {RequestBody} from "../support/restricted-access.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";
import {LocalPageServer} from "./page-local-test-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

const pollRoot = new URL("../../skills/artifact-server/assets/poll/", import.meta.url);

/** The access levels and the capabilities that the comparison uses. */
const comparedDeclaration = (sourceId: string) => ({
  capabilities: {
    files: {read: "member", write: "author"},
    presence: {topics: ["hint"]},
    profile: {email: false},
    projectFiles: {artifacts: [sourceId, "art_unknown"]},
  },
  data: {
    collections: {
      "boards/{board}/cards": {read: "member", write: "member"},
      notices: {read: "member", write: "manager"},
      secrets: {read: "manager", write: "manager"},
      votes: {read: "member", write: "author"},
    },
    personal: true,
  },
  version: 2,
});

/** The file of another artifact that the page reads. */
const prices = "item,price\nrice,3\n";

/** The document of another person that each comparison starts with. */
const foreignVote = {choice: "soup", tags: ["warm"], weight: 3};

/**
 * Make the same requests at each place and show each result. The page removes
 * what differs between two servers: times, IDs of people, and IDs of files.
 */
const comparedPage = (sourceId: string) => `
  <head><title>Comparison</title><script src="/.artifactserver/runtime.js"></script></head>
  <pre id="result"></pre>
  <script>
    (async () => {
      const {data: {personal, shared, whoami}, downloads, files, events, presence, profile, projectFiles, capabilities} =
        window.artifactServer;
      const votes = shared("votes");
      const cards = shared("boards/one/cards");
      const me = await whoami();
      const plain = (value) => JSON.parse(JSON.stringify(value, (key, member) => {
        if (["createdAt", "updatedAt", "versionId"].includes(key)) return typeof member;
        if (["author", "visitorId"].includes(key)) return member === me.visitorId ? "me" : "other";
        return member;
      }));
      const results = [];
      const add = async (name, request) => {
        results.push([name, await request().then(plain, ({code}) => code)]);
      };
      const heard = [];
      const stop = votes.watch({}, ({documents}) => heard.push(documents.length), () => {});
      await add("whoami", whoami);
      await add("capabilities", capabilities);
      await add("create", () => votes.set("mine", {choice: "rice", weight: 1}));
      await add("create again", () => votes.set("mine", {choice: "rice"}, {expectedRevision: 0}));
      await add("merge", () => votes.merge("mine", {choice: null, weight: 5, note: {a: 1}}));
      await add("change another", () => votes.merge("foreign", {weight: 9}));
      await add("delete another", () => votes.delete("foreign"));
      await add("read", () => votes.get("mine"));
      await add("read nothing", () => votes.get("nothing"));
      await add("list", () => votes.list({limit: 1}));
      await add("list the rest", async () =>
        votes.list({cursor: (await votes.list({limit: 1})).nextCursor}));
      await add("query", () => votes.query({
        orderBy: {direction: "desc", field: ["weight"]},
        where: [{field: ["weight"], op: "gt", value: 2}],
      }));
      await add("query contains", () => votes.query({
        where: [{field: ["tags"], op: "contains", value: "warm"}],
      }));
      await add("query wrong field", () => votes.query({
        where: [{field: ["$name"], op: "eq", value: 1}],
      }));
      await add("query wrong cursor", () => votes.query({cursor: "wrong"}));
      await add("large page", () => votes.list({limit: 201}));
      await add("value without object", () => votes.set("list", [1]));
      await add("large value", () => votes.set("large", {text: "a".repeat(270000)}));
      await add("manager writes", () => shared("notices").set("one", {}));
      await add("manager reads", () => shared("secrets").list());
      await add("undeclared", () => shared("other").list());
      await add("undeclared write", () => shared("other").set("one", {}));
      await add("nested write", () => cards.set("one", {title: "Card"}));
      await add("nested read", () => cards.list());
      await add("own area", () => personal("notes").set("one", {text: "Mine"}));
      await add("own area list", () => personal("notes").list());
      await add("delete", () => votes.delete("mine"));
      await add("delete nothing", () => votes.delete("mine"));
      await add("me", profile.me);
      await add("short search", () => profile.find("a"));
      await add("unknown people", () => profile.get(["vis_unknown"]));
      await add("undeclared download", () => downloads.save({content: "a", name: "a.txt"}));
      const upload = async (content, type, name) => {
        const {id, ...file} = await files.upload(new Blob([content], {type}), {name});
        const response = await fetch(files.url(id));
        return {...file, id: typeof id, text: await response.text()};
      };
      await add("upload", () => upload("Hello", "text/plain", "hello.txt"));
      await add("unsafe upload", () =>
        upload("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>", "image/svg+xml", "a.svg"));
      await add("wrong name", () => upload("a", "text/plain", "a/b"));
      await add("files", async () => {
        const page = await files.list();
        return {...page, files: page.files.map(({id, ...file}) => file)};
      });
      await add("delete file", async () => {
        const [{id}] = (await files.list()).files;
        return files.delete(id);
      });
      const source = ${JSON.stringify(sourceId)};
      const readPart = async (path, offset) => {
        const {content, ...part} = await projectFiles.read(source, path, {offset});
        return {...part, text: await content.text(), type: content.type};
      };
      await add("other files", () => projectFiles.list(source));
      await add("other file", () => readPart("prices.csv"));
      await add("end of the other file", () => readPart("prices.csv", 11));
      await add("after the other file", () => readPart("prices.csv", 1000));
      await add("no other file", () => readPart("none.csv"));
      await add("unknown artifact", () => projectFiles.list("art_unknown"));
      await add("undeclared artifact", () => projectFiles.list("art_other"));
      let people = [];
      const received = [];
      const leave = presence.watch((present) => { people = present; });
      const mute = events.on("hint", (value) => received.push(value));
      await add("undeclared topic", () => new Promise((resolve, reject) => {
        events.on("other", resolve, reject);
      }));
      await add("own state", () => presence.set({hand: true}));
      await add("large state", () => presence.set({text: "a".repeat(1100)}));
      await add("event", () => events.send("hint", {line: 3}));
      await add("event of another topic", () => events.send("other", 1));
      await add("large event", () => events.send("hint", "a".repeat(4100)));
      for (let tries = 0; tries < 50 && people[0]?.state.hand !== true; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await add("people", async () => people);
      await add("own events", async () => received);
      leave();
      mute();
      for (let tries = 0; tries < 100 && heard.at(-1) !== 1; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      stop();
      await add("watch", async () => [heard[0], heard.at(-1)]);
      document.getElementById("result").textContent = JSON.stringify(results);
    })();
  </script>`;

const controlAnswer = z.array(z.looseObject({})).nullable();

/** Call one function of the test script, as an agent does in its browser. */
async function control(
  page: Page,
  name: "calls" | "changeAs" | "configure" | "documents" | "presentAs" | "sendAs",
  ...values: readonly z.core.util.JSONType[]
): Promise<z.infer<typeof controlAnswer>> {
  return controlAnswer.parse(await page.evaluate(
    `window.artifactServerTest.${name}(...${JSON.stringify(values)}) ?? null`,
  ));
}

const comparison = z.array(z.tuple([z.string(), z.json()]));

async function readComparison(result: Locator): Promise<z.core.util.JSONType> {
  await expect(result).toHaveText(/^\[/u, {timeout: 30_000});
  return Object.fromEntries(comparison.parse(JSON.parse(await result.textContent() ?? "")));
}

/** A page that calls one function after a click and shows the result. */
const capabilityPage = `
  <head><title>Capabilities</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1 id="title">Order</h1><p id="result"></p>
  <script>
    const {
      agent, comments, device, downloads, events, interface: panels, presence, profile, publish,
    } = window.artifactServer;
    const title = document.getElementById("title");
    const calls = {
      agent: () => agent.send({text: "Correct the order."}),
      comment: () => comments.propose({body: "Please check.", element: title}),
      dictate: () => device.listen({language: "en"}),
      download: () => downloads.save({content: "a,b", mediaType: "text/csv", name: "../list.csv"}),
      cancel: async () => {
        const [{id}] = (await agent.questions()).filter(({state}) => state === "waiting");
        await agent.cancel(id);
        // The refusal of the open question is the visible result.
        return new Promise(() => {});
      },
      find: () => profile.find("ben"),
      motion: async () => {
        const samples = [];
        const {stop} = await device.watchMotion((sample) => samples.push(sample));
        await new Promise((resolve) => setTimeout(resolve, 500));
        await stop();
        return {end: samples.at(-1), gravity: samples[0].accelerationIncludingGravity.z};
      },
      others: () => new Promise((resolve) => {
        let names = [];
        presence.watch((people) => { names = people.map(({name}) => name); });
        events.on("hint", (value, {visitorId}) => resolve({names, value, visitorId}));
      }),
      question: () => agent.ask({reference: "row-1", text: "What is missing?"}),
      states: async () => (await agent.questions()).map(({state}) => state),
      score: async () => {
        const {value} = await agent.ask({
          schema: {properties: {score: {type: "number"}}, required: ["score"], type: "object"},
          text: "Score the order.",
        });
        return value;
      },
      panel: () => panels.open("share"),
      photo: async () => {
        const image = await createImageBitmap(await device.takePhoto());
        return {height: image.height, width: image.width};
      },
      publish: () => publish.save({files: [{path: "data.json", text: "{}"}]}),
      record: async () => {
        const audio = new Audio(URL.createObjectURL(await device.recordAudio()));
        await new Promise((resolve, reject) => {
          audio.addEventListener("loadedmetadata", resolve);
          audio.addEventListener("error", reject);
        });
        return {seconds: audio.duration};
      },
      self: () => profile.me(),
    };
    for (const [name, call] of Object.entries(calls)) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.addEventListener("click", async () => {
        const answer = await call().catch(({code}) => code);
        document.getElementById("result").textContent = name + " " + JSON.stringify(answer);
      });
      document.body.append(button);
    }
  </script>`;

const capabilityDeclaration = {
  capabilities: {
    comments: {},
    device: {use: ["camera", "microphone", "motion", "speech"]},
    downloads: {},
    interface: {hide: []},
    presence: {agent: true, topics: ["hint"]},
    profile: {email: true},
    publish: {},
    questions: {},
  },
  version: 2,
};

/** A page that uses functions which do not work in Review. */
const limitedPage = (collectorUrl: string) => `
  <head><title>Limits</title><script src="/.artifactserver/runtime.js"></script></head>
  <form id="form"><button id="submit">Send</button></form><p id="result"></p>
  <script>
    const attempt = (use) => {
      try { return use() ?? null; } catch ({name}) { return name; }
    };
    let submitted = false;
    document.getElementById("form").addEventListener("submit", () => { submitted = true; });
    document.getElementById("submit").click();
    // The event occurs after all listeners of the click.
    const submission = new Promise((resolve) => setTimeout(resolve, 50));
    const image = new Image();
    const blocked = new Promise((resolve) => image.addEventListener("error", () => resolve("blocked")));
    image.src = ${JSON.stringify(collectorUrl)} + "/image.png";
    (async () => {
      const votes = window.artifactServer.data.shared("votes");
      await submission;
      document.getElementById("result").textContent = JSON.stringify({
        confirm: attempt(() => confirm("Sure?")),
        image: await blocked,
        local: attempt(() => localStorage.getItem("a")),
        prompt: attempt(() => prompt("Name?")),
        session: attempt(() => sessionStorage.getItem("a")),
        submitted,
        votes: await votes.list().catch(({code}) => code),
      });
    })();
  </script>`;

test.describe("The local test of a page", () => {
  let fixture: BrowserFixture;
  let local: LocalPageServer;
  let messages: string[];
  let script: string;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    local = await LocalPageServer.start();
    messages = [];
    fixture.page.on("console", (message) => messages.push(message.text()));
    // An agent downloads the script without a session.
    const response = await fetch(`${fixture.server.baseUrl}/page-test.js`);
    expect(response.status).toBe(200);
    script = await response.text();
  });

  test.afterEach(async () => {
    await local.stop();
    await stopBrowserFixture(fixture);
  });

  /** Put a page and its settings in the local directory, and open it. */
  const openLocally = async (html: string, settings: RequestBody): Promise<Page> => {
    local.files = new Map([
      ["/.artifactserver/runtime.js", script],
      ["/.artifactserver/test.json", JSON.stringify(settings)],
      ["/index.html", `<!doctype html><html lang="en">${html}</html>`],
    ]);
    await fixture.page.goto(local.baseUrl);
    return fixture.page;
  };

  test("RTM-026-B: a page gets the same results in the local test as in Review, and the poll example keeps its vote and shows the vote of another person", async () => {
    const pages = await PageDataFixture.start(fixture);
    const sourceFiles = [
      {mediaType: "text/csv", path: "prices.csv", text: prices},
      {mediaType: "text/html", path: "index.html", text: "<h1>Prices</h1>"},
    ];
    const source = await publishFiles(
      fixture,
      sourceFiles.map(({text, ...file}) => ({...file, bytes: new TextEncoder().encode(text)})),
      {name: "Prices"},
    );
    const sourceId = source.artifact.id;
    const declaration = comparedDeclaration(sourceId);
    const published = await pages.publish(
      [htmlPage("index.html", comparedPage(sourceId))],
      declaration,
    );
    const seeded = await fetch(
      `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/data/shared/votes/foreign`,
      {
        body: JSON.stringify({expectedRevision: 0, value: foreignVote}),
        headers: {
          Authorization: `Bearer ${fixture.installation.apiToken}`,
          "Content-Type": "application/json",
        },
        method: "PUT",
      },
    );
    expect(seeded.status).toBe(200);
    await pages.signIn("Ada Voter", "ada@example.test");
    const preview = await pages.open(published);
    await fixture.page.getByRole("button", {exact: true, name: "Allow"}).click();
    const inReview = await readComparison(preview.locator("#result"));

    const compared = await openLocally(comparedPage(sourceId), {
      declaration,
      documents: [{author: "vis_ben", collection: "votes", id: "foreign", value: foreignVote}],
      projectFiles: [{artifactId: sourceId, files: sourceFiles, name: "Prices"}],
      visitor: {name: "Ada Voter"},
    });
    expect(await readComparison(compared.locator("#result"))).toEqual(inReview);

    const pollDeclaration: RequestBody = JSON.parse(
      await readFile(new URL("declaration.json", pollRoot), "utf8"),
    );
    const poll = await openLocally(
      await readFile(new URL("index.html", pollRoot), "utf8"),
      {declaration: pollDeclaration},
    );
    const vote = poll.getByRole("button", {name: "Vote for Pizza"});
    const row = poll.getByRole("listitem").filter({has: vote});
    await vote.click();
    await expect(row).toContainText("1");
    await poll.reload();
    await expect(row).toContainText("1");
    const [stored] = await control(poll, "documents") ?? [];
    const {collection, value} = z.object({collection: z.string(), value: z.json()}).parse(stored);
    await control(poll, "changeAs", "vis_ben", {collection, id: "vis_ben", value});
    await expect(row).toContainText("2");
  });

  test("RTM-026: each capability gives a result, and a refusal of the person gives its code", async () => {
    const settings = {
      declaration: capabilityDeclaration,
      people: [{name: "Ben Ortiz", visitorId: "vis_ben"}],
      visitor: {email: "ada@example.test", name: "Ada Voter", role: "manager"},
    };
    const page = await openLocally(capabilityPage, settings);
    const result = page.locator("#result");
    const use = async (name: string, answer: z.core.util.JSONType): Promise<void> => {
      await page.getByRole("button", {exact: true, name}).click();
      await expect(result).toHaveText(`${name} ${JSON.stringify(answer)}`);
    };
    await use("agent", {sent: true});
    await use("comment", {stored: true});
    await use("dictate", {text: "This is a test sentence."});
    await use("download", {name: "list.csv", size: 3});
    await use("find", [{name: "Ben Ortiz", visitorId: "vis_ben"}]);
    await use("motion", {end: null, gravity: 9.81});
    await page.getByRole("button", {exact: true, name: "others"}).click();
    await control(page, "presentAs", "vis_ben", {hand: true});
    await expect.poll(async () => {
      await control(page, "sendAs", "vis_ben", "hint", 3);
      return result.textContent();
    }).toBe(`others ${JSON.stringify({
      names: ["Ben Ortiz", "Ada Voter"],
      value: 3,
      visitorId: "vis_ben",
    })}`);
    await use("panel", null);
    await use("photo", {height: 480, width: 640});
    await use("publish", {number: 2, versionId: "ver_test_2"});
    await use("question", {id: "dsp_test_1", reference: "row-1", text: "This is a test answer.", value: null});
    await use("record", {seconds: 1});
    await use("self", {
      name: "Ada Voter",
      role: "manager",
      visitorId: "vis_test",
      email: "ada@example.test",
    });
    await control(page, "configure", {
      answers: {refuse: ["agent", "downloads"]},
      failures: {"publish.save": "conflict"},
    });
    await use("agent", "declined");
    await use("download", "declined");
    await use("publish", "conflict");
    const calls = await control(page, "calls");
    expect(calls?.at(-2)).toEqual({
      error: "declined",
      operation: "downloads.save",
      request: {
        content: {mediaType: "text/plain", size: 3},
        mediaType: "text/csv",
        name: "../list.csv",
      },
    });

    // A question waits until the agent of the test gives a valid answer.
    await control(page, "configure", {answers: {agent: "Good"}});
    await page.getByRole("button", {exact: true, name: "score"}).click();
    await expect.poll(() => messages)
      .toContainEqual(expect.stringContaining("the question still waits"));
    await control(page, "configure", {answers: {agent: '{"score": 7}'}});
    await expect(result).toHaveText('score {"score":7}');
    await control(page, "configure", {answers: {agent: null}});
    await page.getByRole("button", {exact: true, name: "question"}).click();
    await page.getByRole("button", {exact: true, name: "cancel"}).click();
    await expect(result).toHaveText('question "declined"');
    await control(page, "configure", {answers: {refuse: ["questions"]}});
    await use("question", "declined");
    // The questions stay after a reload, as they do on the server.
    await page.reload();
    await use("states", ["answered", "answered", "canceled"]);
  });

  test("RTM-026-F: the local test refuses what Review blocks, a person who refuses, a visitor without an account, and wrong settings, and a published copy of the script simulates nothing", async () => {
    const collector = await LocalPageServer.start();
    try {
      const declaration = {
        data: {collections: {votes: {read: "public", write: "member"}}},
        version: 1,
      };
      const html = limitedPage(collector.baseUrl);
      const page = await openLocally(html, {answers: {consent: false}, declaration});
      const result = page.locator("#result");
      const inReview = {
        confirm: false,
        image: "blocked",
        local: null,
        prompt: null,
        session: null,
        submitted: true,
      };
      await expect(result).toHaveText(JSON.stringify({...inReview, votes: "consent_required"}));
      expect(collector.missing).toEqual([]);
      expect(messages).toContainEqual(expect.stringContaining("localStorage keeps its values only until the page closes"));

      await openLocally(comparedPage("art_prices"), {
        declaration: comparedDeclaration("art_prices"),
        visitor: {role: "public"},
      });
      const asPublic = await readComparison(page.locator("#result"));
      expect(asPublic).toMatchObject({
        capabilities: ["files"],
        event: "access_denied",
        create: "access_denied",
        list: "access_denied",
        me: "access_denied",
        "other files": "access_denied",
        "own area": "access_denied",
        upload: "access_denied",
        whoami: {manager: false, visitorId: "me"},
      });

      const wrong = {...declaration, data: {collections: {votes: {read: "all", write: "member"}}}};
      await openLocally(html, {declaration: wrong});
      await expect(result).toContainText('"votes":"unavailable"');
      expect(messages).toContainEqual(expect.stringMatching(/test\.json is not valid.*votes/su));
      await openLocally(html, {declaration, failures: {"data.set": "conflict"}});
      await expect(result).toContainText('"votes":"unavailable"');
      expect(messages).toContainEqual(expect.stringMatching(/test\.json is not valid.*data\.set/su));
    } finally {
      await collector.stop();
    }

    const pages = await PageDataFixture.start(fixture);
    await pages.signIn("Ada Voter", "ada@example.test");
    const copied = await pages.publish([
      htmlPage("index.html", `
        <head><title>Copy</title><script src="copy.js"></script></head><p id="result"></p>
        <script>
          window.artifactServer.data.shared("votes").list().then(
            () => "simulated",
            ({code}) => code,
          ).then((text) => { document.getElementById("result").textContent = text; });
        </script>`),
      {bytes: new TextEncoder().encode(script), mediaType: "text/javascript", path: "copy.js"},
    ]);
    const preview = await pages.open(copied);
    await expect(preview.locator("#result")).toHaveText("unavailable");
  });
});
