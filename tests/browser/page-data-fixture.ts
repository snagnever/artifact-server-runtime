import {type BrowserContext, expect, type FrameLocator, type Page} from "@playwright/test";
import {z} from "zod";

import {insertMemberSession} from "../support/member-session.js";
import type {PublishResponse, TestSiteFile} from "../support/publishing.js";
import {
  type BrowserActor,
  type RequestBody,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import type {BrowserFixture} from "./browser-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

/** The declaration of the poll that these tests publish. */
export const pollDeclaration = {
  data: {
    collections: {votes: {read: "member", write: "author"}},
    personal: true,
  },
  version: 1,
};

/** An HTML file of a published test site. */
export function htmlPage(path: string, html: string): TestSiteFile {
  return {
    bytes: new TextEncoder().encode(`<!doctype html><html lang="en">${html}</html>`),
    mediaType: "text/html; charset=utf-8",
    path,
  };
}

/** One member who is signed in to the browser of a fixture. */
export interface SignedInMember {
  readonly actor: BrowserActor;
  readonly email: string;
  readonly name: string;
  readonly sessionToken: string;
}

/** Publishes pages with a declaration and opens them in Review as a member. */
export class PageDataFixture {
  readonly client: RestrictedAccessClient;
  readonly #fixture: BrowserFixture;

  private constructor(fixture: BrowserFixture, client: RestrictedAccessClient) {
    this.#fixture = fixture;
    this.client = client;
  }

  static async start(fixture: BrowserFixture): Promise<PageDataFixture> {
    return new PageDataFixture(
      fixture,
      await RestrictedAccessClient.start(fixture.server, fixture.installation),
    );
  }

  /** Admit one member and give a browser context that member's session. */
  async signIn(
    name: string,
    email: string,
    context: BrowserContext = this.#fixture.context,
  ): Promise<SignedInMember> {
    const {memberId} = await this.client.member(name, email);
    if (memberId === null) throw new Error("The member has no ID.");
    const cookies = insertMemberSession(this.#fixture.installation, memberId);
    const url = this.#fixture.server.baseUrl;
    await context.addCookies([
      {name: "artifact_session", url, value: cookies.session},
      {name: "artifact_csrf", url, value: cookies.csrf},
    ]);
    return {actor: {cookies, id: memberId}, email, name, sessionToken: cookies.session};
  }

  async publish(
    files: readonly TestSiteFile[],
    declaration: RequestBody | null = pollDeclaration,
    access: "account_required" | "public_link" = "account_required",
  ): Promise<PublishResponse> {
    const published = await publishFiles(this.#fixture, files, {access, mode: "interact"});
    if (declaration !== null) await this.declare(published, declaration);
    return published;
  }

  async declare(published: PublishResponse, declaration: RequestBody): Promise<void> {
    const response = await this.client.api(
      this.client.administrator,
      "PUT",
      `/api/v1/artifacts/${published.artifact.id}/runtime?projectId=${published.artifact.projectId}`,
      {declaration, expectedCurrentVersionId: published.version.id},
    );
    expect(response.status).toBe(200);
  }

  /** Open one version in Review and return the document of its page. */
  async open(published: PublishResponse): Promise<FrameLocator> {
    const {page, server} = this.#fixture;
    await page.goto(
      `${server.baseUrl}/review?project=${published.artifact.projectId}&artifact=${published.artifact.id}&version=${published.version.id}`,
    );
    return previewOf(page);
  }

  /** Read the documents of one shared collection as the administrator's key. */
  async documents(published: PublishResponse, collection: string): Promise<unknown[]> {
    const response = await fetch(
      `${this.#fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/data/shared/${collection}`,
      {headers: {Authorization: `Bearer ${this.#fixture.installation.apiToken}`}},
    );
    return z.object({documents: z.array(z.unknown())}).parse(await response.json()).documents;
  }
}

/** The document of the page that Review shows. */
export function previewOf(page: Page): FrameLocator {
  return page.frameLocator(".as-artifact-frame").frameLocator("iframe");
}
