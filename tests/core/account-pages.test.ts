import {describe, expect, test} from "vitest";

import {membershipRoles} from "../../src/core/identity.js";
import {
  accountDeletedPageHtml,
  accountDeletionPageHtml,
  workspaceDeletionPageHtml,
} from "../../src/http/account-deletion-pages.js";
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
  deleteAccountUrl: "/delete-account",
  refused: {name: hostile, problem: "used", title: hostile},
  signUp: true,
  workspaceSuffix: ".example.com",
  workspaces: [{
    deleteUrl: "/delete-workspace?name=acme",
    origin: "https://acme.example.com",
    role: membershipRoles.owner,
    title: hostile,
  }],
};

const workspaceDeletion = {
  action: "/delete-workspace?name=acme",
  csrfToken: "token",
  name: "acme",
  refused: false,
  retentionDays: 30,
  title: hostile,
};
const accountDeletion = {
  action: "/delete-account",
  csrfToken: "token",
  email: home.account.email,
  refused: {kind: "only_owner", workspaces: [{name: "acme", title: hostile}]},
} as const;

describe("the pages of the account host", () => {
  test.each([
    ["en", "after <strong>30</strong> days", "in a few minutes", "Your sign-in", "We deleted your account"],
    ["es", "después de <strong>30</strong> días", "en unos minutos", "Tu inicio de sesión", "Eliminamos tu cuenta"],
    ["pt", "depois de <strong>30</strong> dias", "em alguns minutos", "Seu login", "Excluímos sua conta"],
  ])("say in %s what a deletion removes and when", (language, days, soon, account, deleted) => {
    const page = (retentionDays: number | null) =>
      workspaceDeletionPageHtml({...workspaceDeletion, retentionDays}, language);
    expect(page(30)).toContain(days);
    expect(page(0)).toContain(soon);
    expect(page(null)).not.toContain(soon);
    expect(page(null)).not.toContain("<strong>30</strong>");
    expect(accountDeletionPageHtml(accountDeletion, language)).toContain(account);
    expect(accountDeletedPageHtml(language)).toContain(deleted);
  });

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
      workspaceDeletionPageHtml(workspaceDeletion, "en"),
      accountDeletionPageHtml(accountDeletion, "en"),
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
