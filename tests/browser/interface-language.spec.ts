import {expect, test} from "@playwright/test";

import {startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, pollDeclaration} from "./page-data-fixture.js";

const page = htmlPage("index.html", "<title>Costs</title><h1>Costs</h1>");

test("ADM-014-B: Review uses the language of the browser, and a choice in Settings changes it immediately and stays", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {locale: "pt-BR"});
  try {
    const data = await PageDataFixture.start(fixture);
    const published = await data.publish([page], null, "public_link");
    const {id, projectId} = published.artifact;
    const {baseUrl} = fixture.server;
    const review = fixture.page;
    await review.goto(baseUrl);
    await expect(review).toHaveURL(/\/review\?project=prj_default/u);
    await review.goto(`${baseUrl}/review?project=${projectId}&artifact=${id}`);
    await expect(review.locator("html")).toHaveAttribute("lang", "pt-BR");
    await expect(review.getByRole("tab", {name: "Detalhes"})).toBeVisible();
    await expect(review.getByRole("button", {name: "Compartilhar"})).toBeVisible();

    await review.goto(`${baseUrl}/review/settings`);
    await expect(review.getByRole("button", {name: "Sair"})).toBeVisible();
    await review.getByRole("button", {name: "Idioma"}).click();
    await review.getByRole("radio", {name: "Español"}).check();
    // The page changes without a reload, and the open menu changes with it.
    await expect(review.getByRole("button", {name: "Cerrar sesión"})).toBeVisible();
    await expect(review.getByRole("radio", {name: "Automático"})).not.toBeChecked();
    await expect(review.locator("html")).toHaveAttribute("lang", "es");

    await review.reload();
    await expect(review.getByRole("button", {name: "Cerrar sesión"})).toBeVisible();
    await review.getByRole("button", {name: "Idioma"}).click();
    await review.getByRole("radio", {name: "Automático"}).check();
    await expect(review.getByRole("button", {name: "Sair"})).toBeVisible();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-014-F: an unknown language or stored value and a language file that does not load leave Review in use in English", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {locale: "de-DE"});
  try {
    const data = await PageDataFixture.start(fixture);
    await data.publish([page], null, "public_link");
    const {baseUrl} = fixture.server;
    const review = fixture.page;
    await review.goto(baseUrl);
    await expect(review).toHaveURL(/\/review\?project=prj_default/u);
    await review.evaluate(() => {
      localStorage.setItem("artifact-review-language", "constructor");
    });
    await review.goto(`${baseUrl}/review/settings`);
    await expect(review.getByRole("button", {name: "Sign out"})).toBeVisible();
    await expect(review.locator("html")).toHaveAttribute("lang", "en");
    await review.getByRole("button", {name: "Language"}).click();
    await expect(review.getByRole("radio", {name: "Auto"})).toBeChecked();

    await review.route(/\/assets\/es-[^/]*\.js$/u, (route) => route.abort());
    await review.getByRole("radio", {name: "Español"}).check();
    await review.reload();
    await expect(review.getByRole("button", {name: "Sign out"})).toBeVisible();
    await expect(review.locator("html")).toHaveAttribute("lang", "en");
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("the public viewer uses the language of the browser", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const context = await browser.newContext({locale: "es-MX"});
  try {
    const data = await PageDataFixture.start(fixture);
    // The viewer tells a person without an account where the votes are.
    const published = await data.publish([page], pollDeclaration, "public_link");
    const visitor = await context.newPage();
    await visitor.goto(`${fixture.server.baseUrl}/artifacts/${published.artifact.id}`);
    await expect(visitor.getByRole("link", {name: "Abrir en Artifact Lib"})).toBeVisible();
    await expect(visitor.locator("html")).toHaveAttribute("lang", "es");
  } finally {
    await context.close();
    await stopBrowserFixture(fixture);
  }
});
