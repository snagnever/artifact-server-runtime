import {describe, expect, test} from "vitest";

import {
  readWorkspaceHost,
  workspaceNameProblem,
  workspaceOrigin,
  workspaceTitle,
} from "../../src/core/workspace.js";

const domains = {content: "pages.example.net", workspaces: "example.com"};

describe("the address of a workspace", () => {
  test.each(["abc", "qive", "team-2", "a".repeat(40)])("accepts the name %s", (name) => {
    expect(workspaceNameProblem(name)).toBeNull();
  });

  test.each([
    "",
    "ab",
    "a".repeat(41),
    "Acme",
    "-acme",
    "acme-",
    "ac_me",
    "ac.me",
    "acmé",
    "xn--acme-dna",
  ])("refuses the form of the name %s", (name) => {
    expect(workspaceNameProblem(name)).toBe("invalid");
  });

  test.each(["www", "app", "api", "admin"])("keeps the name %s", (name) => {
    expect(workspaceNameProblem(name)).toBe("reserved");
  });

  test.each([
    ["acme.example.com", {kind: "workspace", name: "acme"}],
    ["ACME.Example.com", {kind: "workspace", name: "acme"}],
    ["token-1.pages.example.net", {kind: "content", token: "token-1"}],
    ["example.com", {kind: "unknown"}],
    ["pages.example.net", {kind: "unknown"}],
    ["www.example.com", {kind: "unknown"}],
    ["account.example.com", {kind: "account"}],
    ["accounts.example.com", {kind: "unknown"}],
    ["account.pages.example.net", {kind: "content", token: "account"}],
    ["a.acme.example.com", {kind: "unknown"}],
    ["acme.example.com.", {kind: "service"}],
    ["acmeexample.com", {kind: "service"}],
    ["acme.example.com.attacker.example", {kind: "service"}],
    ["10.0.0.4", {kind: "service"}],
  ])("reads the host %s", (hostname, expected) => {
    expect(readWorkspaceHost(hostname, domains)).toEqual(expected);
  });

  test.each([
    ["Acme", "Acme"],
    ["  Acme \n  Research ", "Acme Research"],
    ["", null],
    ["   ", null],
    ["a".repeat(61), null],
    ["Acme\u202E", null],
  ])("reads the title %j", (value, expected) => {
    expect(workspaceTitle(value)).toBe(expected);
  });

  test("reads a content domain that is below the domain of the workspaces", () => {
    const nested = {content: "pages.example.com", workspaces: "example.com"};
    expect(readWorkspaceHost("t1.pages.example.com", nested))
      .toEqual({kind: "content", token: "t1"});
  });

  test("keeps the scheme and the port in the origin of a workspace", () => {
    expect(workspaceOrigin("http://localhost:8787", "acme"))
      .toBe("http://acme.localhost:8787");
  });
});
