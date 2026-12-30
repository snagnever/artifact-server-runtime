import {chromium, expect, type Browser, type Page, test} from "@playwright/test";

import {
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

/** A page with one button for each call. The result shows below the buttons. */
const devicePage = htmlPage("index.html", `
  <head><title>Device</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Device</h1><p id="result"></p><p id="motion"></p><img id="photo" alt="Photo">
  <script>
    const {device} = window.artifactServer;
    const show = (id, value) => {
      document.getElementById(id).textContent = JSON.stringify(value);
    };
    const describe = (blob) => ({size: blob.size > 1000, type: blob.type});
    let watch;
    const calls = {
      "Direct camera": () => navigator.mediaDevices.getUserMedia({video: true})
        .then(() => "allowed", ({name}) => name),
      "Listen": () => device.listen({language: "pt-BR"}),
      "Photo": async () => {
        const photo = await device.takePhoto();
        const image = document.getElementById("photo");
        image.src = URL.createObjectURL(photo);
        await image.decode();
        return {...describe(photo), wide: image.naturalWidth > 100};
      },
      "Prepare": () => device.request(["microphone", "camera"]),
      "Record": async () => describe(await device.recordAudio({maximumSeconds: 2})),
      "Too long": () => device.recordAudio({maximumSeconds: 301}),
      "Unwatch": () => watch.stop(),
      "Watch": async () => {
        watch = await device.watchMotion((sample) => show("motion", sample));
        return "watching";
      },
    };
    let count = 0;
    for (const [name, call] of Object.entries(calls)) {
      const button = document.createElement("button");
      button.textContent = name;
      button.type = "button";
      button.addEventListener("click", async () => {
        const answer = await call().catch(({code}) => "Error: " + code);
        count += 1;
        show("result", [count, answer]);
      });
      document.body.append(button);
    }
  </script>`);

const declaration = {
  capabilities: {device: {use: ["camera", "microphone", "motion", "speech"]}},
  version: 2,
};

/** Report the state of each stream that Review opened. */
async function recordStreams(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const tracks: MediaStreamTrack[] = [];
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      tracks.push(...stream.getTracks());
      return stream;
    };
    Object.assign(window, {trackStates: () => tracks.map(({readyState}) => readyState)});
  });
  return () => page.evaluate("window.trackStates()");
}

test.describe("The device in Review", () => {
  let browser: Browser;
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  // Chromium gives a test picture and a test tone in place of a real device.
  test.beforeAll(async ({launchOptions}) => {
    browser = await chromium.launch({
      ...launchOptions,
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    });
  });

  test.afterAll(() => browser.close());

  test.beforeEach(async () => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const open = async (use = declaration) => {
    const {page} = fixture;
    const published = await pages.publish([devicePage], use);
    const preview = await pages.open(published);
    const click = (name: string) => preview.getByRole("button", {exact: true, name}).click();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    return {
      choose: (name: string) => confirmation.getByRole("button", {exact: true, name}).click(),
      click,
      confirmation,
      preview,
      result: preview.locator("#result"),
    };
  };
  const allow = () => fixture.page.getByRole("region", {name: "Data request"})
    .getByRole("button", {exact: true, name: "Allow"}).click();

  test("RTM-016-B: a page with the declaration receives a photo and a recording that the person accepted", async () => {
    const {choose, click, confirmation, result} = await open();
    const trackStates = await recordStreams(fixture.page);
    await fixture.page.reload();
    await click("Photo");
    const request = fixture.page.getByRole("region", {name: "Data request"});
    await expect(request).toContainText("Ask you to take a photo with the camera. The page gets only the photos you accept.");
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("You take each photo in Artifact Lib");
    await allow();
    await expect(confirmation).toContainText("only after you accept it");
    expect(await trackStates()).toEqual([]);
    await choose("Open camera");
    await expect(confirmation.getByText("The camera is on.")).toBeVisible();
    await choose("Take photo");
    await expect(confirmation.getByRole("img", {name: "Your photo"})).toBeVisible();
    await expect(result).toHaveText("");
    expect(await trackStates()).toEqual(["ended"]);
    await choose("Use photo");
    await expect(result).toHaveText('[1,{"size":true,"type":"image/jpeg","wide":true}]');

    await click("Record");
    await choose("Record");
    await expect(confirmation.getByText("The microphone is on.")).toBeVisible();
    // The recording ends itself after 2 seconds.
    const recording = confirmation.getByLabel("Your recording");
    await expect(recording).toBeVisible();
    await expect.poll(() => recording.evaluate(
      (audio) => audio instanceof HTMLAudioElement && audio.readyState > 0,
    )).toBe(true);
    await choose("Use recording");
    await expect(result).toContainText('[2,{"size":true,"type":"audio/webm');
    await expect(confirmation).toHaveCount(0);

    await click("Prepare");
    await choose("Continue");
    await expect(result).toHaveText('[3,{"microphone":"granted","camera":"granted"}]');
    expect(await trackStates()).toEqual(["ended", "ended", "ended", "ended"]);
  });

  test("RTM-016-F: an undeclared use is refused, the page has no permission of its own, a refused photo stays in Review, and leaving the artifact ends the use", async () => {
    const trackStates = await recordStreams(fixture.page);
    const other = await pages.publish([htmlPage("index.html", "<h1>Other</h1>")], null);
    const {choose, click, confirmation, preview, result} = await open({
      capabilities: {device: {use: ["camera"]}},
      version: 2,
    });
    await click("Record");
    await expect(result).toHaveText('[1,"Error: not_declared"]');
    await click("Prepare");
    await expect(result).toHaveText('[2,"Error: not_declared"]');
    await click("Too long");
    await expect(result).toHaveText('[3,"Error: invalid_request"]');
    await click("Direct camera");
    await expect(result).toContainText("Error");
    await expect(result).not.toContainText("allowed");
    expect(await trackStates()).toEqual([]);

    await click("Photo");
    await allow();
    await choose("Open camera");
    await choose("Take photo");
    await choose("Cancel");
    await expect(result).toHaveText('[5,"Error: declined"]');
    await expect(preview.locator("#photo")).not.toHaveAttribute("src");

    await click("Photo");
    await choose("Open camera");
    await expect(confirmation.getByText("The camera is on.")).toBeVisible();
    expect(await trackStates()).toEqual(["ended", "live"]);
    await fixture.page.evaluate((id) => {
      const url = new URL(window.location.href);
      url.searchParams.set("artifact", id);
      url.searchParams.delete("version");
      window.history.pushState(null, "", url);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, other.artifact.id);
    await expect(confirmation).toHaveCount(0);
    expect(await trackStates()).toEqual(["ended", "ended"]);
  });

  test("RTM-016: a page receives movement until the person or the page stops it", async () => {
    const {choose, click, result, preview} = await open();
    const motion = preview.locator("#motion");
    const notice = fixture.page.getByRole("region", {name: "Movement"});
    await click("Watch");
    await allow();
    await choose("Allow movement");
    // This computer has no sensor.
    await expect(result).toHaveText('[1,"Error: unavailable"]');
    await expect(notice).toHaveCount(0);

    await fixture.page.evaluate(() => {
      window.setInterval(() => window.dispatchEvent(new DeviceMotionEvent("devicemotion", {
        acceleration: {x: 1, y: 2, z: 3},
      })), 5);
    });
    await click("Watch");
    await choose("Allow movement");
    await expect(result).toHaveText('[2,"watching"]');
    await expect(motion).toContainText('"acceleration":{"x":1,"y":2,"z":3}');
    await click("Watch");
    await expect(result).toHaveText('[3,"Error: conflict"]');
    await notice.getByRole("button", {name: "Stop"}).click();
    await expect(motion).toHaveText("null");
    await expect(notice).toHaveCount(0);
    await click("Watch");
    await choose("Allow movement");
    await expect(notice).toBeVisible();
    await click("Unwatch");
    await expect(notice).toHaveCount(0);
  });

  test("RTM-016: a page receives the text that the person accepted, and nothing when the browser has no speech recognition", async () => {
    const {page} = fixture;
    await page.addInitScript(() => {
      class Recognition extends EventTarget {
        lang = "";
        abort() { /* The question closed. */ }
        start() {
          this.dispatchEvent(Object.assign(new Event("result"), {
            results: [[{transcript: "Bom dia, "}], [{transcript: this.lang}]],
          }));
        }
        stop() {
          this.dispatchEvent(new Event("end"));
        }
      }
      Object.assign(window, {SpeechRecognition: Recognition});
    });
    const {choose, click, confirmation, result} = await open();
    await click("Listen");
    await allow();
    await expect(confirmation).toContainText("to a service of its vendor");
    await choose("Listen");
    await expect(confirmation).toContainText("Bom dia, pt-BR");
    await choose("Stop");
    await choose("Use text");
    await expect(result).toHaveText('[1,{"text":"Bom dia, pt-BR"}]');
    await page.evaluate(() => Object.assign(window, {
      SpeechRecognition: undefined,
      webkitSpeechRecognition: undefined,
    }));
    await click("Listen");
    await expect(result).toHaveText('[2,"Error: unavailable"]');
    await expect(confirmation).toHaveCount(0);
  });
});
