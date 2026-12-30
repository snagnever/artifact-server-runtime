import type {ArtifactMention, MentionCandidates, MentionInput} from "../../api/mentions.ts";

import {
  maximumCommentMentions,
  mentionPattern,
} from "../../../../../src/core/comment-mention.js";

/** The longest text after an at sign that searches for a name. */
const maximumSearchCharacters = 60;
/** The part of a comment that the server compares with the names of members. */
const maximumNameCharacters = 200;

/** The at sign that the person writes a name after. */
export interface MentionSearch {
  readonly start: number;
  readonly text: string;
}

/** One person or agent that a comment text names. */
export interface NamedMention {
  readonly input: MentionInput;
  readonly key: string;
  readonly label: string;
}

/** A part of a comment. A mention has the address of its target. */
export interface CommentPart {
  readonly mention: ArtifactMention | null;
  readonly text: string;
}

/** The same key for a mention to send, a candidate, and a stored mention. */
export function mentionKey(kind: "agent" | "member", target: string): string {
  return `${kind}:${target}`;
}

/** Find the name that the person writes at the caret, or null. */
export function searchAtCaret(body: string, caret: number): MentionSearch | null {
  const start = body.lastIndexOf("@", caret - 1);
  if (caret === 0 || start === -1) return null;
  const text = body.slice(start + 1, caret);
  return /[\p{L}\p{N}_]$/u.test(body.slice(0, start)) || /^\s|\n/u.test(text)
      || text.length > maximumSearchCharacters
    ? null
    : {start, text};
}

/** Whether the text after an at sign has a complete name and more after it. */
export function completesName(text: string, names: readonly string[]): boolean {
  const [found] = `@${text}`.matchAll(mentionPattern(names) ?? /$^/gu);
  return found?.index === 0 && found[0].length <= text.length;
}

/** The text after each at sign that can start a name. */
export function possibleNames(body: string): readonly string[] {
  const texts = Array.from(
    body.matchAll(/(?<![\p{L}\p{N}_])@(?=\S)/gu),
    ({index}) => {
      const [line = ""] = body.slice(index + 1, index + 1 + maximumNameCharacters).split("\n", 1);
      return line;
    },
  );
  return [...new Set(texts)].slice(0, maximumCommentMentions);
}

/**
 * Find who a comment text names. Two members can have one name. Then the text
 * names the member that the person selected, and nobody without a selection.
 */
export function namedMentions(
  body: string,
  {agents, members}: MentionCandidates,
  selected: ReadonlySet<string>,
): readonly NamedMention[] {
  const candidates = [
    ...agents.map(({name}): NamedMention => ({
      input: {kind: "agent", name},
      key: mentionKey("agent", name),
      label: name,
    })),
    ...members.map(({memberId, name}): NamedMention => ({
      input: {kind: "member", memberId},
      key: mentionKey("member", memberId),
      label: name.trim(),
    })),
  ].filter(({label}) => label !== "");
  const pattern = mentionPattern(candidates.map(({label}) => label));
  if (pattern === null) return [];
  const found = new Map<string, NamedMention>();
  for (const [, name = ""] of body.matchAll(pattern)) {
    const same = candidates.filter(({label}) => label.toLowerCase() === name.toLowerCase());
    const chosen = same.filter(({key}) => selected.has(key));
    const agent = same.filter(({input}) => input.kind === "agent");
    const named = chosen.length > 0 ? chosen : agent.length > 0 ? agent : same.length === 1 ? same : [];
    for (const mention of named) found.set(mention.key, mention);
  }
  return [...found.values()].slice(0, maximumCommentMentions);
}

/** Divide a comment at its stored mentions. */
export function commentParts(
  body: string,
  mentions: readonly ArtifactMention[],
): readonly CommentPart[] {
  const pattern = mentionPattern(mentions.map(({label}) => label));
  if (pattern === null) return [{mention: null, text: body}];
  const parts: CommentPart[] = [];
  let end = 0;
  for (const match of body.matchAll(pattern)) {
    const name = match[1]?.toLowerCase();
    if (match.index > end) parts.push({mention: null, text: body.slice(end, match.index)});
    parts.push({
      mention: mentions.find(({label}) => label.toLowerCase() === name) ?? null,
      text: match[0],
    });
    end = match.index + match[0].length;
  }
  if (end < body.length) parts.push({mention: null, text: body.slice(end)});
  return parts;
}
