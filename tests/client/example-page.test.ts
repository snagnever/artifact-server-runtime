import {readFileSync} from "node:fs";
import {join} from "node:path";
import {Script} from "node:vm";

import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";

import {chooseLanguage} from "../../apps/web/src/language/language.js";
import {exampleName, examplePage, firstRequests} from "../../apps/web/src/review/example-page.js";

const source = join(import.meta.dirname, "../../apps/web/src/review");
const files = {
  scene: readFileSync(join(source, "example-scene.svg"), "utf8"),
  template: readFileSync(join(source, "example-page.html"), "utf8"),
};

describe("ADM-053: the example artifact", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      localStorage: {setItem: () => undefined},
      location: new URL("https://acme.artifactlib.example/review/start"),
      navigator: {languages: ["en"]},
    });
    vi.stubGlobal("document", {documentElement: {lang: "en"}});
  });
  afterEach(async () => {
    await chooseLanguage("en");
    vi.unstubAllGlobals();
  });

  test.each([
    ["en", "A weekend in Paraty"],
    ["es", "Fin de semana en Paraty"],
    ["pt", "Fim de semana em Paraty"],
  ] as const)("the page in %s has each text and a script without a syntax error", async (language, name) => {
    await chooseLanguage(language);
    expect(exampleName()).toBe(name);
    const html = examplePage(files);
    expect(html).toContain(`<html lang="${language}">`);
    expect(html).toContain(`<title>${name}</title>`);
    expect(html).not.toMatch(/\{\{\w+\}\}/u);
    const scripts = [...html.matchAll(/<script>(?<code>.*?)<\/script>/gsu)].map(({groups}) => groups?.["code"] ?? "");
    expect(scripts).toHaveLength(1);
    expect(() => new Script(scripts[0] ?? "")).not.toThrow();
  });

  test("the requests name the server as the app of the person shows it", () => {
    for (const request of firstRequests()) expect(request).toContain("artifact-lib-acme");
    vi.stubGlobal("window", {location: new URL("http://127.0.0.1:4000/review/start")});
    for (const request of firstRequests()) expect(request).toContain("Artifact Server");
  });
});
