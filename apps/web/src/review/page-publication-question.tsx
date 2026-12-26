import {useMemo, useState} from "react";

import {type DiffBlock, diffLines} from "@/lib/line-diff";
import type {ConfirmationAnswer} from "@/page-runtime/confirmations";
import type {FileChange, ProposedPublication} from "@/page-runtime/publication";

const contextLines = 3;
// These characters change the order of the text on the screen, so the person
// could read another text than the one that the page sent.
const directionMarks = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

const changeNames = {
  added: "Added",
  changed: "Changed",
  removed: "Removed",
} satisfies Record<FileChange["kind"], string>;

/** Ask the person to accept a version that a page made. */
export function PublicationQuestion({answer, publication}: {
  readonly answer: (answer: ConfirmationAnswer) => void;
  readonly publication: ProposedPublication;
}) {
  const {changes, publish, versionNumber} = publication;
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState<"failed" | "open" | "publishing">("open");
  const accept = async (): Promise<void> => {
    setStatus("publishing");
    const result = await publish(idempotencyKey);
    if (result === null) setStatus("failed");
    else answer(result);
  };
  return (
    <>
      <h2>Publish a new version from this page?</h2>
      <p>
        The page made these changes to version {versionNumber}. The new version
        has your name as publisher, and everyone who can open the artifact gets it.
      </p>
      <ul className="as-page-data__list as-page-changes">
        {changes.map((change) => <Change change={change} key={change.path} />)}
      </ul>
      {status === "failed"
        ? <p className="as-inspector-error" role="alert">The version could not be published. Try again.</p>
        : null}
      <div className="as-page-data__actions">
        <button
          className="as-button as-button--primary"
          disabled={status === "publishing"}
          onClick={() => void accept()}
          type="button"
        >
          {status === "publishing" ? "Publishing…" : "Publish version"}
        </button>
        <button
          className="as-button"
          disabled={status === "publishing"}
          onClick={() => answer({code: "declined"})}
          type="button"
        >
          Don’t publish
        </button>
      </div>
    </>
  );
}

function Change({change}: {readonly change: FileChange}) {
  const {before, kind, mediaType, path, text} = change;
  const blocks = useMemo(() => diffLines(before ?? "", text ?? ""), [before, text]);
  const count = (wanted: DiffBlock["kind"]): number =>
    blocks.reduce((sum, block) => block.kind === wanted ? sum + block.lines.length : sum, 0);
  const unreadable = before === null && kind !== "added";
  return (
    <li>
      <details>
        <summary>
          <strong>{changeNames[kind]}: <bdi>{visibleText(path)}</bdi></strong>
          <span>
            {unreadable
              ? "Review cannot show the text of the saved file."
              : `${lineCount(count("added"))} added, ${lineCount(count("removed"))} removed`}
            {mediaType === null ? null : `, ${visibleText(mediaType)}`}
          </span>
        </summary>
        {blocks.length === 0
          ? <p>There is no text to show.</p>
          : (
            <pre className="as-line-diff">
              {blocks.map((block, index) => (
                <Block
                  block={block}
                  first={index === 0}
                  key={`${index}-${block.kind}`}
                  last={index === blocks.length - 1}
                />
              ))}
            </pre>
          )}
      </details>
    </li>
  );
}

const marks = {added: "+", removed: "-", same: " "} satisfies Record<DiffBlock["kind"], string>;

/** Equal lines show only next to a change. */
function Block({block: {kind, lines}, first, last}: {
  readonly block: DiffBlock;
  readonly first: boolean;
  readonly last: boolean;
}) {
  const before = first ? 0 : contextLines;
  const after = last ? 0 : contextLines;
  const hidden = kind === "same" ? lines.length - before - after : 0;
  const shown = (part: readonly string[]): string =>
    part.map((line) => `${marks[kind]} ${visibleText(line)}\n`).join("");
  if (hidden <= 0) return <span data-kind={kind}>{shown(lines)}</span>;
  return (
    <>
      <span data-kind={kind}>{shown(lines.slice(0, before))}</span>
      <span data-kind="hidden">{`${lineCount(hidden)} without a change\n`}</span>
      <span data-kind={kind}>{shown(lines.slice(lines.length - after))}</span>
    </>
  );
}

function lineCount(count: number): string {
  return `${count} ${count === 1 ? "line" : "lines"}`;
}

function visibleText(text: string): string {
  return text.replaceAll(
    directionMarks,
    (mark) => `\\u{${(mark.codePointAt(0) ?? 0).toString(16)}}`,
  );
}
