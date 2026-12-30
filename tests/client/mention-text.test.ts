import {describe, expect, test} from "vitest";

import type {ArtifactMention, MentionCandidates} from "../../apps/web/src/api/mentions.js";
import {
  commentParts,
  completesName,
  namedMentions,
  possibleNames,
  searchAtCaret,
} from "../../apps/web/src/components/comments/mention-text.js";

const candidates: MentionCandidates = {
  agents: [{connectedAgent: null, name: "claude"}, {connectedAgent: null, name: "agent"}],
  members: [
    {email: "ana@example.test", memberId: "ana", name: "Ana"},
    {email: "maria@example.test", memberId: "maria", name: "Ana Maria"},
    {email: "joao.1@example.test", memberId: "joao-1", name: "João"},
    {email: "joao.2@example.test", memberId: "joao-2", name: "João"},
    {email: "claude@example.test", memberId: "claude-person", name: "Claude"},
  ],
};
const keysIn = (body: string, selected: readonly string[] = []) =>
  namedMentions(body, candidates, new Set(selected)).map(({key}) => key);

describe("the names in a comment", () => {
  test.each([
    ["Ask @", 5, {start: 4, text: ""}],
    ["Ask @an", 7, {start: 4, text: "an"}],
    ["Ask @an", 6, {start: 4, text: "a"}],
    ["Ask @Ana Ma", 11, {start: 4, text: "Ana Ma"}],
    ["(@cl", 4, {start: 1, text: "cl"}],
    ["ana@example", 11, null],
    ["Meet @ noon", 11, null],
    ["Ask @an\nthen", 12, null],
    ["@", 0, null],
    [`@${"a".repeat(61)}`, 62, null],
  ])("the text %j at %i searches for %j", (body, caret, expected) => {
    expect(searchAtCaret(body, caret)).toEqual(expected);
  });

  test("a search ends after a complete name", () => {
    expect(completesName("claude", ["claude"])).toBe(false);
    expect(completesName("Claude ", ["claude"])).toBe(true);
    expect(completesName("claudette", ["claude"])).toBe(false);
    expect(completesName("claude ", [])).toBe(false);
  });

  test("a comment asks about the text after each at sign that can start a name", () => {
    expect(possibleNames("@Ana, see ana@example.test and @ 3.\n(@claude)\n@Ana, see"))
      .toEqual(["Ana, see ana@example.test and @ 3.", "claude)", "Ana, see"]);
  });

  test("the longest name wins, and letter case does not matter", () => {
    expect(keysIn("@ana maria and @CLAUDE")).toEqual(["member:maria", "agent:claude"]);
    expect(keysIn("@Ana and @Anabel")).toEqual(["member:ana"]);
  });

  test("two members with one name need a selection, and an agent wins over a member", () => {
    expect(keysIn("@João")).toEqual([]);
    expect(keysIn("@João", ["member:joao-2"])).toEqual(["member:joao-2"]);
    expect(keysIn("@Claude", ["member:claude-person"])).toEqual(["member:claude-person"]);
  });

  test("a comment divides at its stored mentions", () => {
    const mention: ArtifactMention = {
      agent: null, commentId: "c", kind: "member", label: "Ana", target: "ana", threadId: "t",
    };
    expect(commentParts("Hi @Ana. @Bob", [mention])).toEqual([
      {mention: null, text: "Hi "},
      {mention, text: "@Ana"},
      {mention: null, text: ". @Bob"},
    ]);
    expect(commentParts("Hi", [])).toEqual([{mention: null, text: "Hi"}]);
  });
});
