import {useCallback, useEffect, useRef, useState} from "react";

import {api} from "@/api/client";
import type {ListedFolder} from "@/api/library";
import {t} from "@/language/language";

/** The folders of the selected project. */
export function useProjectFolders(projectId: string) {
  const [items, setItems] = useState<readonly ListedFolder[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const generation = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    if (projectId === "") return;
    const request = ++generation.current;
    try {
      const folders = await api.folders(projectId);
      if (request !== generation.current) return;
      // The same folders keep their identity, so nothing that depends on them loads again.
      setItems((current) => JSON.stringify(current) === JSON.stringify(folders) ? current : folders);
      setError(null);
    } catch (caught) {
      if (request !== generation.current) return;
      setError(caught instanceof Error ? caught : new Error(t("The folders did not load.")));
    }
  }, [projectId]);

  useEffect(() => {
    setItems([]);
    void reload();
    return () => {
      generation.current += 1;
    };
  }, [reload]);

  return {error, items, reload};
}

export type ProjectFolders = ReturnType<typeof useProjectFolders>;
