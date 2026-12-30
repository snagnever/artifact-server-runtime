import {type KeyboardEvent, useContext, useEffect, useMemo, useRef, useState} from "react";

import type {MentionCandidates, MentionInput} from "@/api/mentions";
import {searchable} from "@/lib/search";

import {CommentMentions} from "./comment-mentions.ts";
import {
  completesName,
  mentionKey,
  namedMentions,
  possibleNames,
  searchAtCaret,
} from "./mention-text.ts";

const searchDelayMilliseconds = 150;
const nobody: MentionCandidates = {agents: [], members: []};

/** One person or agent in the list under the text. */
export interface MentionOption {
  /** The email of a member, or the connected agent that answers to the name. */
  readonly detail: string | null;
  readonly key: string;
  readonly kind: "agent" | "member";
  readonly name: string;
}

/** Add an answer of the server. A newer answer replaces an older one. */
function withCandidates(known: MentionCandidates, found: MentionCandidates): MentionCandidates {
  return {
    agents: [...new Map([...known.agents, ...found.agents].map((agent) => [agent.name, agent])).values()],
    members: [...new Map(
      [...known.members, ...found.members].map((member) => [member.memberId, member]),
    ).values()],
  };
}

function optionsOf({agents, members}: MentionCandidates, text: string): readonly MentionOption[] {
  const searched = searchable(text);
  return [
    ...agents.filter(({name}) => name.startsWith(searched))
      .map(({connectedAgent, name}): MentionOption => ({
        detail: connectedAgent,
        key: mentionKey("agent", name),
        kind: "agent",
        name,
      })),
    ...members
      .filter(({email, name}) => searchable(name).includes(searched) || searchable(email).includes(searched))
      .map(({email, memberId, name}): MentionOption => ({
        detail: email,
        key: mentionKey("member", memberId),
        kind: "member",
        name: name.trim(),
      })),
  ];
}

/** Offer people and agents after an at sign, and find who the text mentions. */
export function useMentionSearch({body, commentId, onInsert}: {
  readonly body: string;
  /** The stored comment that the person edits. */
  readonly commentId: string | undefined;
  /** Receives the text with the selected name, and the place after the name. */
  readonly onInsert: (body: string, caret: number) => void;
}) {
  const session = useContext(CommentMentions);
  const [caret, setCaret] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [known, setKnown] = useState(nobody);
  const [found, setFound] = useState<{
    readonly candidates: MentionCandidates;
    readonly text: string;
  } | null>(null);
  const [active, setActive] = useState(0);
  const [stored] = useState<ReadonlySet<string>>(() => new Set(
    commentId === undefined
      ? []
      : session?.mentionsOf(commentId).map(({kind, target}) => mentionKey(kind, target)),
  ));
  const [selected, setSelected] = useState(stored);

  const names = useMemo(() => [
    ...known.agents.map(({name}) => name),
    ...known.members.map(({name}) => name.trim()),
  ].filter((name) => name !== ""), [known]);
  const atCaret = session === null || caret === null ? null : searchAtCaret(body, caret);
  const search = atCaret === null || atCaret.start === dismissed || completesName(atCaret.text, names)
    ? null
    : atCaret;
  const text = search?.text ?? null;
  // A longer text cannot find a name that a part of it did not find.
  const settled = found !== null && text !== null && (found.text === text
    || (text.startsWith(found.text) && optionsOf(found.candidates, found.text).length === 0));
  const options = found === null || text === null || !text.startsWith(found.text)
    ? []
    : optionsOf(found.candidates, text);

  const find = session?.find;
  useEffect(() => {
    if (text === null || settled || find === undefined) return undefined;
    let current = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const candidates = await find(text);
          if (!current) return;
          setKnown((before) => withCandidates(before, candidates));
          setFound({candidates, text});
          setActive(0);
        } catch {
          // The person continues without the list. The post checks the names again.
        }
      })();
    }, text === "" ? 0 : searchDelayMilliseconds);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [find, settled, text]);

  const highlighted = options[Math.min(active, options.length - 1)];
  const select = ({key, name}: MentionOption): void => {
    if (search === null) return;
    const end = search.start + 1 + search.text.length;
    const rest = body.slice(end);
    const before = `${body.slice(0, search.start)}@${name}`;
    setSelected((keys) => new Set([...keys, key]));
    setDismissed(search.start);
    onInsert(/^\s/u.test(rest) ? before + rest : `${before} ${rest}`, before.length + 1);
  };
  const close = (): void => setDismissed(search?.start ?? null);

  /** Whether the list used the key, so that the text field ignores it. */
  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (highlighted === undefined || event.ctrlKey || event.metaKey || event.altKey) return false;
    const index = options.indexOf(highlighted);
    switch (event.key) {
      case "ArrowDown":
        setActive((index + 1) % options.length);
        return true;
      case "ArrowUp":
        setActive((index + options.length - 1) % options.length);
        return true;
      case "Enter":
      case "Tab":
        if (event.shiftKey) return false;
        select(highlighted);
        return true;
      case "Escape":
        close();
        return true;
      default:
        return false;
    }
  };

  const mentions = useMemo(() => namedMentions(body, known, selected), [body, known, selected]);
  /** The new names that no connected agent answers to now. */
  const waiting = mentions.flatMap(({input, key}) =>
    input.kind === "agent" && !stored.has(key)
      && known.agents.find(({name}) => name === input.name)?.connectedAgent === null
      ? [`@${input.name}`] : []);

  /** Ask the server about each name, also one that the person did not select. */
  const resolve = async (written: string): Promise<readonly MentionInput[]> => {
    if (session === null) return [];
    const answers = await Promise.all(possibleNames(written).map((name) => session.find(name)));
    const candidates = answers.reduce(withCandidates, nobody);
    setKnown((before) => withCandidates(before, candidates));
    return namedMentions(written, candidates, selected).map(({input}) => input);
  };

  // A restored draft and a stored comment can already have names.
  const initial = useRef({body, resolve});
  useEffect(() => {
    void initial.current.resolve(initial.current.body).catch(() => undefined);
  }, []);

  return {
    close,
    highlighted,
    mentions,
    /** The members that the stored comment does not mention, so they get a notice. */
    newMembers: mentions.filter(({input, key}) => input.kind === "member" && !stored.has(key)),
    /** Receives the caret of the text field, or null for a selection and no focus. */
    onCaret: (written: string, position: number | null) => {
      setCaret(position);
      // Another at sign, or a return to this one, shows the list again.
      if (position === null || searchAtCaret(written, position)?.start !== dismissed) setDismissed(null);
    },
    onKeyDown,
    options,
    resolve,
    select,
    setActive,
    waiting,
  };
}
