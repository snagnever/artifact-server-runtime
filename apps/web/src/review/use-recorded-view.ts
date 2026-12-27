import {useEffect} from "react";

import {api} from "@/api/client";

/** How long an artifact is open before it counts, so that a pass with J or K does not. */
const openDelayMilliseconds = 1_000;

/** Count one opening of each artifact that the person opens. The server skips the owner. */
export function useRecordedView(projectId: string, artifactId: string | null): void {
  useEffect(() => {
    if (artifactId === null) return undefined;
    const timer = window.setTimeout(() => {
      // An opening without a count must not disturb the person who reads the page.
      void api.recordView(projectId, artifactId).catch(() => undefined);
    }, openDelayMilliseconds);
    return () => window.clearTimeout(timer);
  }, [artifactId, projectId]);
}
