import {useState} from "react";

import {api, type ArtifactDetails} from "@/api/client";
import type {ArtifactPlacement} from "@/api/library";
import {t} from "@/language/language";
import type {ArtifactCatalog} from "./use-artifact-catalog.ts";

type Artifact = ArtifactDetails["artifact"];

/** What the last move did, until the next action. */
interface MoveResult {
  readonly failed: readonly string[];
  /** Null after a move to no folder. */
  readonly folder: {readonly id: string; readonly name: string} | null;
  readonly moved: number;
}

type Selected = ReadonlyMap<string, Artifact>;

/** Choose more than one artifact of the library, and put them in one folder. */
export function useLibrarySelection(projectId: string, catalog: ArtifactCatalog) {
  // Null while a click on a row opens its artifact.
  const [selected, setSelected] = useState<Selected | null>(null);
  const [result, setResult] = useState<MoveResult | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [pending, setPending] = useState(false);

  const start = (): void => {
    setResult(null);
    setSelected(new Map());
  };
  const cancel = (): void => {
    setError(null);
    setSelected(null);
  };
  const toggle = (artifact: Artifact): void => {
    setSelected((current) => {
      const next = new Map(current);
      if (!next.delete(artifact.id)) next.set(artifact.id, artifact);
      return next;
    });
  };
  /** Report whether the move ended, so that the choice of the folder can close. */
  const run = async (move: () => Promise<void>): Promise<boolean> => {
    setPending(true);
    setError(null);
    try {
      await move();
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("The change failed.")));
      return false;
    } finally {
      setPending(false);
    }
  };
  const put = async (folder: MoveResult["folder"]): Promise<void> => {
    if (selected === null) return;
    const artifacts = [...selected.values()];
    const answers = await Promise.allSettled(
      artifacts.map(({id}) => api.setFolder(projectId, id, folder?.id ?? null)),
    );
    const placements: ArtifactPlacement[] = [];
    const remaining = new Map<string, Artifact>();
    for (const [index, answer] of answers.entries()) {
      const artifact = artifacts[index];
      if (answer.status === "fulfilled") placements.push(answer.value);
      else if (artifact !== undefined) remaining.set(artifact.id, artifact);
    }
    catalog.placementsChanged(placements);
    setResult({
      failed: [...remaining.values()].map(({name}) => name),
      folder,
      moved: placements.length,
    });
    // The artifacts that did not move stay selected for another try.
    setSelected(remaining.size === 0 ? null : remaining);
  };

  return {
    cancel,
    dismissResult: () => setResult(null),
    error,
    moveTo: (folder: MoveResult["folder"]) => run(() => put(folder)),
    moveToNew: (name: string) => run(async () => put(await api.createFolder(projectId, name))),
    pending,
    result,
    selected,
    start,
    toggle,
  };
}

export type LibrarySelection = ReturnType<typeof useLibrarySelection>;
