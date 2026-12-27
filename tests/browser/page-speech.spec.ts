import {readFile} from "node:fs/promises";

import {expect, type Request, test} from "@playwright/test";

import {
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const spokenText = "Good morning.";

/** The example of the guide, with a field that takes text from speech or from the keyboard. */
async function speechPage(script = "") {
  const guide = await readFile(new URL("../../docs/page-data.md", import.meta.url), "utf8");
  const example = /### Read text aloud.*?```html\n(.*?)```/s.exec(guide)?.[1];
  if (example === undefined) throw new Error("The guide has no example that reads text aloud.");
  return htmlPage("index.html", `
    <head><title>Speech</title><script src="/.artifactserver/runtime.js"></script>
    <script>${script}</script></head>
    ${example}
    <label>Note <input id="note"></label><button id="listen" type="button">Listen</button>
    <p id="state"></p>
    <script>
      document.getElementById("listen").addEventListener("click", async () => {
        const {device} = window.artifactServer;
        const answer = await device.listen({language: "en"}).catch(({code}) => ({state: code}));
        document.getElementById("note").value = answer.text ?? "";
        document.getElementById("state").textContent = answer.state ?? "heard";
      });
    </script>`);
}

const declaration = {capabilities: {device: {use: ["speech"]}}, version: 2};

/**
 * Give a frame a speech output and a speech recognition that this test
 * controls. The browser of a test machine has no voice and no recognition.
 */
function installTestSpeech(): void {
  if ("addVoices" in window.speechSynthesis) return;
  class Recognition extends EventTarget {
    abort() { /* The question closed. */ }
    start() {
      this.dispatchEvent(Object.assign(new Event("result"), {
        results: [[{transcript: "A heard sentence"}]],
      }));
    }
    stop() {
      this.dispatchEvent(new Event("end"));
    }
  }
  const calls: string[] = [];
  const voices: object[] = [];
  let current: EventTarget | null = null;
  const speech = Object.assign(new EventTarget(), {
    addVoices: () => {
      voices.push(
        {lang: "pt-BR", localService: true, name: "Other language"},
        {lang: "en-US", localService: false, name: "Remote"},
        {lang: "en-GB", localService: true, name: "Local"},
      );
      speech.dispatchEvent(new Event("voiceschanged"));
    },
    calls,
    cancel: () => {
      calls.push("cancel");
      current?.dispatchEvent(new Event("error"));
      current = null;
    },
    getVoices: () => voices,
    speak: (part: SpeechSynthesisUtterance) => {
      current = part;
      calls.push(`${part.voice?.name}: ${part.text}`);
      part.dispatchEvent(new Event("start"));
    },
  });
  class Part extends EventTarget {
    constructor(text: string) {
      super();
      Object.assign(this, {lang: "", text, voice: null});
    }
  }
  Object.assign(window, {SpeechRecognition: Recognition, SpeechSynthesisUtterance: Part});
  Object.defineProperty(window, "speechSynthesis", {value: speech});
}

test.describe("Speech in Review", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let requests: Request[];

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    requests = [];
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const open = async (script?: string) => {
    const {page} = fixture;
    const preview = await pages.open(await pages.publish([await speechPage(script)], declaration));
    page.on("request", (request) => requests.push(request));
    await expect(preview.getByRole("button", {exact: true, name: "Listen"})).toBeVisible();
    return {
      listen: preview.getByRole("button", {exact: true, name: "Listen"}),
      note: preview.getByLabel("Note"),
      preview,
      read: preview.getByRole("button", {exact: true, name: "Read aloud"}),
      state: preview.locator("#state"),
      stop: preview.getByRole("button", {exact: true, name: "Stop"}),
    };
  };
  const allow = () => fixture.page.getByRole("region", {name: "Data request"})
    .getByRole("button", {exact: true, name: "Allow"}).click();
  /** The requests after the page opened that have audio or one of these texts. */
  const speechRequests = (...texts: readonly string[]) => requests.filter((request) => {
    const content = `${decodeURIComponent(request.url())} ${request.postData() ?? ""}`;
    return (request.headers()["content-type"] ?? "").startsWith("audio/")
      || texts.some((text) => content.includes(text));
  });

  test("RTM-024-B: a page starts and stops the speech output of the browser and shows the text of a recognized sentence", async () => {
    const {page} = fixture;
    await page.addInitScript(installTestSpeech);
    const other = await pages.publish([htmlPage("index.html", "<h1>Other</h1>")], null);
    // In a nested frame, an init script can run after the scripts of the page.
    const {listen, note, preview, read, state, stop} = await open(`(${installTestSpeech.toString()})()`);
    await expect(read).toBeHidden();
    await preview.locator("body").evaluate("speechSynthesis.addVoices()");
    await read.click();
    await expect(stop).toBeVisible();
    await stop.click();
    await expect(stop).toBeHidden();
    expect(await preview.locator("body").evaluate("speechSynthesis.calls"))
      .toEqual(["cancel", `Local: ${spokenText}`, "cancel"]);

    await listen.click();
    await allow();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    await confirmation.getByRole("button", {exact: true, name: "Listen"}).click();
    await confirmation.getByRole("button", {exact: true, name: "Stop"}).click();
    await confirmation.getByRole("button", {exact: true, name: "Use text"}).click();
    await expect(state).toHaveText("heard");
    await expect(note).toHaveValue("A heard sentence");

    // Chromium continues to read for a removed frame, so Review ends the reading.
    expect(await page.evaluate("speechSynthesis.calls")).toEqual([]);
    await read.click();
    await page.evaluate((id) => {
      const url = new URL(window.location.href);
      url.searchParams.set("artifact", id);
      url.searchParams.delete("version");
      window.history.pushState(null, "", url);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, other.artifact.id);
    await expect(preview.getByRole("heading", {name: "Other"})).toBeVisible();
    expect(await page.evaluate("speechSynthesis.calls")).toEqual(["cancel"]);
    expect(speechRequests(spokenText, "A heard sentence")).toEqual([]);
  });

  test("RTM-024-F: without a voice and without speech recognition, a page shows a clear state and accepts typed text", async () => {
    const {page} = fixture;
    await page.addInitScript(() => {
      Object.assign(window, {SpeechRecognition: undefined, webkitSpeechRecognition: undefined});
      speechSynthesis.getVoices = () => [];
    });
    const {listen, note, preview, read, state} = await open();
    await expect(preview.getByText(spokenText)).toBeVisible();
    await expect(read).toBeHidden();
    await listen.click();
    await allow();
    await expect(state).toHaveText("unavailable");
    await expect(page.getByRole("region", {name: "Confirmation"})).toHaveCount(0);
    await note.fill("A typed sentence");
    await expect(note).toHaveValue("A typed sentence");
    expect(speechRequests(spokenText, "A typed sentence")).toEqual([]);
  });
});
