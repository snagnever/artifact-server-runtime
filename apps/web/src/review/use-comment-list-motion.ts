import {type RefObject, useLayoutEffect, useRef, useState} from "react";

import type {CommentThread} from "@/api/client";

const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
/** The times of review-motion.css. A comment leaves before the others take its place. */
const leaveMilliseconds = 120;
const moveDelayMilliseconds = 80;
const moveMilliseconds = 140;
const curve = "cubic-bezier(0.2, 0.8, 0.2, 1)";

interface Shown {
  /** The filter and the version. Another list does not move. */
  readonly context: string;
  readonly key: string;
  readonly leaving: readonly CommentThread[];
  readonly threads: readonly CommentThread[];
}

/**
 * The top of each comment in the scrolled area. A motion does not change it. The
 * state is part of the name, so a comment that changes its group appears there.
 */
function commentTops(list: HTMLElement): Map<string, number> {
  const tops = new Map<string, number>();
  for (const item of list.querySelectorAll<HTMLElement>(":scope > li:not([data-leaving])")) {
    const name = item.dataset["comment"];
    if (name !== undefined) tops.set(name, list.offsetTop + item.offsetTop);
  }
  return tops;
}

/**
 * Move the comments when one leaves, comes, or changes its state. The list gets
 * its new layout one time. A comment that leaves stays in the page for a moment,
 * outside the layout and without input.
 */
export function useCommentListMotion(
  list: RefObject<HTMLOListElement | null>,
  threads: readonly CommentThread[],
  context: string,
): {readonly leaving: readonly CommentThread[]; readonly threads: readonly CommentThread[]} {
  const key = `${context}|${threads.map(({id, state}) => `${id} ${state}`).join("|")}`;
  const [shown, setShown] = useState<Shown>({context, key, leaving: [], threads});
  const before = useRef<ReadonlyMap<string, number> | null>(null);
  const changed = shown.key !== key;

  // The page still has the old list here, and the browser did not paint yet.
  useLayoutEffect(() => {
    if (!changed) return;
    const moves = shown.context === context && shown.threads.length > 0 && !lessMotion.matches;
    before.current = moves && list.current !== null ? commentTops(list.current) : null;
    const kept = new Set(threads.map(({id}) => id));
    setShown({
      context,
      key,
      leaving: before.current === null ? [] : shown.threads.filter(({id}) => !kept.has(id)),
      threads,
    });
  }, [changed, context, key, list, shown, threads]);

  useLayoutEffect(() => {
    const root = list.current;
    const old = before.current;
    before.current = null;
    if (root === null || old === null) return;
    const area = root.parentElement ?? root;
    const seen = (top: number, height: number) =>
      top + height > area.scrollTop && top < area.scrollTop + area.clientHeight;
    for (const item of root.querySelectorAll<HTMLElement>(":scope > li[data-leaving]")) {
      item.style.top = `${(old.get(item.dataset["comment"] ?? "") ?? 0) - root.offsetTop}px`;
      item.animate([{opacity: 1}, {opacity: 0}], {duration: leaveMilliseconds, easing: "ease-out", fill: "forwards"});
    }
    const tops = commentTops(root);
    for (const item of root.querySelectorAll<HTMLElement>(":scope > li:not([data-leaving])")) {
      const name = item.dataset["comment"] ?? "";
      const top = tops.get(name) ?? 0;
      const from = old.get(name);
      const height = item.offsetHeight;
      const timing = {delay: moveDelayMilliseconds, duration: moveMilliseconds, easing: curve, fill: "backwards"} as const;
      if (from === undefined) {
        if (seen(top, height)) item.animate([{opacity: 0}, {opacity: 1}], timing);
      } else if (from !== top && (seen(top, height) || seen(from, height))) {
        item.animate([{transform: `translateY(${from - top}px)`}, {transform: "none"}], timing);
      }
    }
  }, [list, shown]);

  useLayoutEffect(() => {
    if (shown.leaving.length === 0) return undefined;
    const timer = setTimeout(
      () => setShown((current) => ({...current, leaving: []})),
      moveDelayMilliseconds + moveMilliseconds,
    );
    return () => clearTimeout(timer);
  }, [shown.leaving]);

  return changed ? shown : {leaving: shown.leaving, threads};
}

/** Slide the comments down when the notice about a resolved comment takes its place. */
export function useRoomForNotice(conversation: RefObject<HTMLElement | null>, notice: boolean): void {
  useLayoutEffect(() => {
    const area = conversation.current;
    const above = area?.previousElementSibling;
    if (!notice || !area || !(above instanceof HTMLElement) || lessMotion.matches) return;
    const room = area.offsetTop - above.offsetTop;
    area.animate([{transform: `translateY(${-room}px)`}, {transform: "none"}], {duration: 160, easing: curve});
  }, [conversation, notice]);
}
