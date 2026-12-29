import {type RefObject, useEffect, useState} from "react";

import {watchSettled} from "@/lib/settled";

/** Whether the element of a question stays in its place long enough to accept it. */
export function useSettled(element: RefObject<HTMLElement | null>): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (element.current === null) return undefined;
    return watchSettled(element.current, setSettled);
  }, [element]);
  return settled;
}
