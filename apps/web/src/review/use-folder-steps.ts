import {useCallback, useRef} from "react";
import {z} from "zod";

const prefix = "review-folder ";
/** The state of a step that shows a folder. Other steps have another state. */
const folderStepSchema = z.string().startsWith(prefix).transform((state) => state.slice(prefix.length));

/**
 * Give an open folder of the library its own step in the browser history, so
 * that Back returns to all artifacts. The address does not change, because the
 * link of a project shows the complete project.
 */
export function useFolderSteps(setFolder: (folderId: string | null) => void) {
  const shown = useRef<string | null>(null);
  const open = useCallback((folderId: string): void => {
    window.history.pushState(`${prefix}${folderId}`, "");
    shown.current = folderId;
    setFolder(folderId);
  }, [setFolder]);
  /** Follow Back and Forward to a step that shows the library. */
  const follow = useCallback(({state}: PopStateEvent): void => {
    const folderId = folderStepSchema.safeParse(state).data ?? null;
    // A folder that came from the filters has no step, so it stays.
    if (folderId !== null || shown.current !== null) setFolder(folderId);
    shown.current = folderId;
  }, [setFolder]);
  return {follow, open};
}
