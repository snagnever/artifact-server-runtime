import {describe, expect, test} from "vitest";

import {membershipRoles} from "../../src/core/identity.js";
import {
  type AccountHome,
  accountHomePageHtml,
  accountInvitationPageHtml,
  accountProblemPageHtml,
  accountSignInPageHtml,
} from "../../src/http/account-pages.js";

const hostile = '"><script>alert(1)</script>';
const home: AccountHome = {
  account: {
    createdAt: "2026-12-29T00:00:00.000Z",
    displayName: "Ana",
    email: `ana${hostile}@example.test`,
    id: "account_1",
  },
  csrfToken: "token",
  refused: {name: hostile, problem: "used", title: hostile},
  signUp: true,
  workspaceSuffix: ".example.com",
  workspaces: [{
    origin: "https://acme.example.com",
    role: membershipRoles.owner,
    title: hostile,
  }],
};

describe("the pages of the account host", () => {
  test.each([
    ["en-US,en;q=0.9", "en", "Create a workspace", "Owner"],
    ["es-MX", "es", "Crear un workspace", "Propietario"],
    ["pt-BR,en;q=0.5", "pt-BR", "Criar um workspace", "Dono"],
    ["fr", "en", "Create a workspace", "Owner"],
  ])("show the language of the browser for %s", (language, tag, title, role) => {
    const html = accountHomePageHtml(home, language);
    expect(html).toContain(`<html lang="${tag}">`);
    expect(html).toContain(title);
    expect(html).toContain(`acme.example.com · ${role}`);
  });

  test("write what a person typed as text", () => {
    const pages = [
      accountHomePageHtml(home, "en"),
      accountInvitationPageHtml({
        account: home.account,
        action: "/invitation",
        csrfToken: home.csrfToken,
        // A value with the name of another place stays as the person wrote it.
        invitedBy: `{workspace}${hostile}`,
        role: membershipRoles.member,
        title: hostile,
      }, "en"),
      accountProblemPageHtml("no_access", home.account.email, `/enter?${hostile}`, "en"),
    ];
    for (const html of pages) {
      expect(html).not.toContain("<script");
      expect(html).toContain("&lt;script&gt;");
    }
  });

  test("show no form and another explanation while the sign-up is closed", () => {
    const html = accountHomePageHtml({
      ...home,
      refused: null,
      signUp: false,
      workspaces: [],
    }, "en");
    expect(html).not.toContain('action="/workspaces"');
    expect(html).toContain("Ask an administrator of the workspace to add your email.");
    expect(accountSignInPageHtml(false, "en")).not.toContain("create one");
    expect(accountSignInPageHtml(true, "en")).toContain("create one");
  });
});
