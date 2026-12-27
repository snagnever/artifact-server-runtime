import {useEffect, useRef, useState} from "react";

import {api, type ArtifactComparison, type Version} from "@/api/client";
import {formatNumber, plural, t} from "@/language/language";
import {errorText} from "@/lib/presentation";

interface Pair {
  readonly from: string;
  readonly to: string;
}

type Result =
  | {readonly status: "idle" | "pending"}
  | {readonly status: "failed"; readonly message: string}
  | {readonly status: "ready"; readonly comparison: ArtifactComparison};

interface Comparison {
  readonly pair: Pair;
  readonly result: Result;
  readonly select: (pair: Pair) => void;
  readonly compare: () => Promise<void>;
}

/** Keep the pair while visiting a file. Invalidate both successes and errors
 * on every new selection, including a quick switch back to the same pair. */
export function useVersionComparison(
  projectId: string,
  artifactId: string | null,
  versions: readonly {readonly version: Version}[],
  currentId: string | undefined,
): Comparison {
  const [choice, setChoice] = useState<Pair | null>(null);
  const [result, setResult] = useState<Result>({status: "idle"});
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setChoice(null);
    setResult({status: "idle"});
  }, [projectId, artifactId]);

  const pair = choice ?? {
    from: versions.findLast(({version}) => version.id !== currentId)?.version.id ?? "",
    to: currentId ?? "",
  };

  const select = (next: Pair): void => {
    generation.current += 1;
    setChoice(next);
    setResult({status: "idle"});
  };

  const compare = async (): Promise<void> => {
    if (artifactId === null || pair.from === pair.to || result.status === "pending") return;
    const request = ++generation.current;
    setChoice(pair);
    setResult({status: "pending"});
    try {
      const comparison = await api.comparison(projectId, artifactId, pair.from, pair.to);
      if (request === generation.current) setResult({status: "ready", comparison});
    } catch (caught) {
      if (request === generation.current) {
        setResult({
          message: caught instanceof Error ? errorText(caught) : t("Could not compare these versions."),
          status: "failed",
        });
      }
    }
  };
  return {compare, pair, result, select};
}

export function CompareVersions({
  comparison: {compare, pair, result, select},
  onOpen,
  versions,
}: {
  readonly comparison: Comparison;
  readonly onOpen: (versionId: string, path: string) => void;
  readonly versions: readonly {readonly version: Version}[];
}) {
  const pending = result.status === "pending";
  const identical = pair.from === pair.to;
  return (
    <section aria-label={t("Compare versions")} className="as-inspector-section">
      <header><h2>{t("Compare versions")}</h2></header>
      <form
        className="as-compare-form"
        onSubmit={(event) => {
          event.preventDefault();
          void compare();
        }}
      >
        {(["from", "to"] as const).map((side) => (
          <label key={side}>
            <span>{side === "from" ? t("From") : t("To")}</span>
            <select
              onChange={(event) => select({...pair, [side]: event.currentTarget.value})}
              value={pair[side]}
            >
              {versions.map(({version}) => (
                <option key={version.id} value={version.id}>{t("Version {number}", {number: version.number})}</option>
              ))}
            </select>
          </label>
        ))}
        {result.status === "failed" ? (
          <p className="as-inspector-error" role="alert">{result.message}</p>
        ) : null}
        <button className="as-button as-button--secondary" disabled={pending || identical} type="submit">
          {pending ? t("Comparing…") : result.status === "failed" ? t("Retry comparison") : t("Compare")}
        </button>
      </form>
      <span className="as-visually-hidden" role="status">
        {pending ? t("Comparing versions") : result.status === "ready" ? t("Comparison ready") : ""}
      </span>
      {identical ? <p className="as-inspector-empty">{t("Choose two different versions.")}</p> : null}
      {result.status === "ready"
        ? <ComparisonResults comparison={result.comparison} onOpen={onOpen} />
        : null}
    </section>
  );
}

function ComparisonResults({
  comparison,
  onOpen,
}: {
  readonly comparison: ArtifactComparison;
  readonly onOpen: (versionId: string, path: string) => void;
}) {
  const {added, changed, from, removed, renamed, to, unchangedCount} = comparison;
  const files = [
    ...added.map((entry) => ({kind: t("Added"), path: entry.path, version: to})),
    ...changed.map((entry) => ({kind: t("Changed"), path: entry.after.path, version: to})),
    ...removed.map((entry) => ({kind: t("Removed"), path: entry.path, version: from})),
    ...renamed.flatMap((entry) => [
      {kind: t("Renamed from"), path: entry.from.path, version: from},
      {kind: t("Renamed to"), path: entry.to.path, version: to},
    ]),
  ];
  return (
    <div className="as-compare-result">
      <h3>{t("Version {from} → {to}", {from: from.number, to: to.number})}</h3>
      <div className="as-comparison-summary">
        <span>{plural(added.length, "{count} added##one file", "{count} added##files")}</span>
        <span>{plural(changed.length, "{count} changed##one file", "{count} changed##files")}</span>
        <span>{plural(removed.length, "{count} removed##one file", "{count} removed##files")}</span>
        <span>{plural(renamed.length, "{count} renamed##one file", "{count} renamed##files")}</span>
        <span>{t("{count} unchanged", {count: formatNumber(unchangedCount)})}</span>
      </div>
      <h3>{t("Changed files")}</h3>
      {files.length === 0 ? (
        <p className="as-inspector-empty">{t("These versions have the same files.")}</p>
      ) : (
        <ol className="as-comparison-list">
          {files.map(({kind, path, version}) => (
            <li key={`${kind}-${path}`}>
              <button onClick={() => onOpen(version.id, path)} type="button">
                <span>{kind} · v{version.number}</span>
                <code>{path}</code>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
