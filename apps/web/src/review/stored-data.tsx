import {Dialog} from "@base-ui/react/dialog";
import {useCallback, useEffect, useRef, useState} from "react";

import {
  api,
  ApiError,
  type ArtifactRuntime,
  type StoredData,
  type StoredDataTarget,
  type StoredRecord,
} from "@/api/client";
import {formatNumber, plural, t} from "@/language/language";
import {errorMessage, formatTimestamp} from "@/lib/presentation";
import {visibleText} from "@/lib/visible-text";
import {downloadName, saveFile} from "@/page-runtime/downloads";

import {InspectorSection} from "./inspector-section.tsx";
import {StoredRecordDeletion, StoredRecordEditor} from "./stored-record-change.tsx";
import {
  maximumColumns,
  numberAuthors,
  recordField,
  recordFields,
  recordsAsCsv,
  recordsAsJson,
  shownText,
} from "./stored-records.ts";
import type {PageDataSession} from "./use-page-data.ts";

type StoredCollection = StoredData["collections"][number];

/** The most visitor IDs that one request for names accepts. */
const namesPerRequest = 100;

const noNames: ReadonlyMap<string, string> = new Map();

function recordCount(count: number): string {
  return plural(count, "{count} record", "{count} records");
}

function failureText(cause: unknown): string {
  return cause instanceof Error ? errorMessage(cause) : t("The data could not be read.");
}

/**
 * Read the names of the authors. The server gives a name only if the page asks
 * for names and both people allowed it, so a refusal only means no name.
 */
async function readNames(
  {artifactId, projectId}: StoredDataTarget,
  runtime: ArtifactRuntime | null,
  records: readonly StoredRecord[],
): Promise<ReadonlyMap<string, string>> {
  if (runtime?.declaration?.capabilities.profile === undefined) return noNames;
  const authors = [...new Set(records.map(({author}) => author))];
  const requests: Promise<{people: readonly {name: string; visitorId: string}[]}>[] = [];
  for (let start = 0; start < authors.length; start += namesPerRequest) {
    requests.push(api.people(projectId, artifactId, {
      visitorIds: authors.slice(start, start + namesPerRequest),
    }));
  }
  try {
    const answers = await Promise.all(requests);
    return new Map(answers.flatMap(({people}) =>
      people.map(({name, visitorId}): [string, string] => [visitorId, name])));
  } catch {
    return noNames;
  }
}

/** Show the owner and the administrators the data that the page keeps. */
export function StoredDataSection({artifactId, artifactName, canChange, projectId, session}: {
  readonly artifactId: string;
  readonly artifactName: string;
  /** False in an archived project, which accepts no change. */
  readonly canChange: boolean;
  readonly projectId: string;
  readonly session: PageDataSession;
}) {
  const {asMember, runtime} = session;
  const [stored, setStored] = useState<StoredData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const manages = runtime?.viewer.manager === true && !asMember;

  const load = useCallback(async (): Promise<StoredData> => {
    const next = await api.storedData({artifactId, projectId});
    setStored(next);
    setError(null);
    return next;
  }, [artifactId, projectId]);

  useEffect(() => {
    if (!manages) return;
    load().catch((cause: unknown) => setError(failureText(cause)));
  }, [load, manages]);

  if (!manages) return null;
  if (error !== null) {
    return (
      <InspectorSection title={t("Page data")}>
        <p className="as-inspector-error" role="alert">{error}</p>
      </InspectorSection>
    );
  }
  // An open dialog stays after the deletion of the last record.
  if (stored === null || (stored.collections.length === 0 && !open)) return null;
  const total = stored.collections.reduce((sum, {documentCount}) => sum + documentCount, 0);
  return (
    <InspectorSection title={t("Page data")}>
      <p className="as-inspector-empty">{t("The page keeps {records}.", {records: recordCount(total)})}</p>
      <Dialog.Root onOpenChange={setOpen} open={open}>
        <div className="as-inspector-actions">
          <Dialog.Trigger className="as-button as-button--secondary">{t("See data")}</Dialog.Trigger>
        </div>
        <Dialog.Portal>
          <Dialog.Backdrop className="as-confirm-dialog__backdrop" />
          <Dialog.Popup className="as-stored-data">
            <StoredDataTable
              artifactName={artifactName}
              canChange={canChange}
              onReload={load}
              runtime={runtime}
              stored={stored}
              target={{artifactId, projectId}}
            />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </InspectorSection>
  );
}

interface RecordPage {
  readonly names: ReadonlyMap<string, string>;
  readonly nextCursor: string | null;
  readonly records: readonly StoredRecord[];
}

type Change = {readonly kind: "delete" | "edit"; readonly record: StoredRecord};

function StoredDataTable({artifactName, canChange, onReload, runtime, stored, target}: {
  readonly artifactName: string;
  readonly canChange: boolean;
  readonly onReload: () => Promise<StoredData>;
  readonly runtime: ArtifactRuntime;
  readonly stored: StoredData;
  readonly target: StoredDataTarget;
}) {
  const {artifactId, projectId} = target;
  const [selected, setSelected] = useState(stored.collections[0]?.collection ?? null);
  const [page, setPage] = useState<RecordPage | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  // Only the last read can change the table, and a closed dialog ends a download.
  const reads = useRef(0);
  const collection = stored.collections.find((item) => item.collection === selected) ?? null;

  const read = useCallback(async (
    name: string,
    previous: RecordPage | null,
  ): Promise<void> => {
    reads.current += 1;
    const current = reads.current;
    setPending(true);
    setError(null);
    try {
      const {documents, nextCursor} = await api.storedRecords(
        {artifactId, projectId}, name, previous?.nextCursor ?? null,
      );
      const names = await readNames({artifactId, projectId}, runtime, documents);
      if (current !== reads.current) return;
      setPage({
        names: new Map([...previous?.names ?? [], ...names]),
        nextCursor,
        records: [...previous?.records ?? [], ...documents],
      });
    } catch (cause) {
      if (current === reads.current) setError(failureText(cause));
    }
    if (current === reads.current) setPending(false);
  }, [artifactId, projectId, runtime]);

  useEffect(() => {
    setPage(null);
    if (selected !== null) void read(selected, null);
    return () => {
      reads.current += 1;
    };
  }, [read, selected]);

  const reload = async (): Promise<void> => {
    setStatus("");
    try {
      const next = await onReload();
      const kept = next.collections.some((item) => item.collection === selected);
      if (kept && selected !== null) await read(selected, null);
      else setSelected(next.collections[0]?.collection ?? null);
    } catch (cause) {
      setError(failureText(cause));
    }
  };

  const download = async (kind: "csv" | "json"): Promise<void> => {
    if (collection === null) return;
    reads.current += 1;
    const current = reads.current;
    setPending(true);
    setError(null);
    try {
      const records: StoredRecord[] = [];
      let cursor: string | null = null;
      do {
        // Each page starts after the last record of the page before it.
        // oxlint-disable-next-line no-await-in-loop
        const next = await api.storedRecords(target, collection.collection, cursor);
        if (current !== reads.current) return;
        records.push(...next.documents);
        cursor = next.nextCursor;
        setStatus(plural(records.length, "{count} record read…", "{count} records read…"));
      } while (cursor !== null);
      const text = kind === "json"
        ? recordsAsJson(records)
        : recordsAsCsv(records, await readNames(target, runtime, records));
      if (current !== reads.current) return;
      const name = `${artifactName} - ${collection.collection.replaceAll("/", " ")}`;
      saveFile({content: new Blob([text]), name: `${downloadName(name)}.${kind}`});
      setStatus(t("The file has {records}.", {records: recordCount(records.length)}));
    } catch (cause) {
      if (current !== reads.current) return;
      setStatus("");
      setError(failureText(cause));
    }
    setPending(false);
  };

  const finish = (message: string): void => {
    setChange(null);
    setStatus(message);
    title.current?.focus();
  };

  const saveRecord = async (value: StoredRecord["value"]): Promise<void> => {
    if (change === null) return;
    const {record} = change;
    const saved = await explainConflict(api.changeStoredRecord(target, record, value));
    setPage((previous) => previous === null ? null : {
      ...previous,
      records: previous.records.map((item) =>
        item.id === record.id ? {...item, ...saved, value} : item),
    });
    finish(t("The record has the new values."));
  };

  const deleteRecord = async (): Promise<void> => {
    if (change === null) return;
    const {record} = change;
    await explainConflict(api.deleteStoredRecord(target, record));
    setPage((previous) => previous === null ? null : {
      ...previous,
      records: previous.records.filter(({id}) => id !== record.id),
    });
    finish(t("The record was deleted."));
    await onReload().catch((cause: unknown) => setError(failureText(cause)));
  };

  return (
    <>
      <header className="as-stored-data__header">
        <div>
          <Dialog.Title ref={title} tabIndex={-1}>{t("Page data")}</Dialog.Title>
          <Dialog.Description>
            {t("What the page keeps for everyone. Only the owner and administrators can open this list.")}
            {runtime.declaration?.data.personal === true
              ? ` ${t("Personal data is not here: only the person who wrote it can see it.")}`
              : null}
          </Dialog.Description>
        </div>
        <Dialog.Close className="as-button as-button--secondary">{t("Close")}</Dialog.Close>
      </header>
      {change === null ? null : change.kind === "edit" ? (
        <StoredRecordEditor onCancel={() => finish("")} onSave={saveRecord} record={change.record} />
      ) : (
        <StoredRecordDeletion onCancel={() => finish("")} onDelete={deleteRecord} record={change.record} />
      )}
      <div className="as-stored-data__list" hidden={change !== null}>
        <div className="as-stored-data__tools">
          {stored.collections.length < 2 ? null : (
            <label>
              {t("List")}
              <select
                onChange={(event) => {
                  setStatus("");
                  setSelected(event.currentTarget.value);
                }}
                value={selected ?? ""}
              >
                {stored.collections.map(({collection: name, documentCount}) => (
                  <option key={name} value={name}>{name} ({formatNumber(documentCount)})</option>
                ))}
              </select>
            </label>
          )}
          <button
            className="as-button as-button--secondary"
            disabled={pending || collection === null}
            onClick={() => void download("csv")}
            type="button"
          >
            {t("Download spreadsheet (CSV)")}
          </button>
          <button
            className="as-button as-button--secondary"
            disabled={pending || collection === null}
            onClick={() => void download("json")}
            type="button"
          >
            {t("Download JSON")}
          </button>
          <button
            className="as-button as-button--secondary"
            disabled={pending}
            onClick={() => void reload()}
            type="button"
          >
            {t("Reload")}
          </button>
        </div>
        <p className="as-stored-data__status" role="status">{status}</p>
        {error === null ? null : <p className="as-inspector-error" role="alert">{error}</p>}
        {collection === null ? (
          <p className="as-inspector-empty">{t("The page keeps no data.")}</p>
        ) : page === null ? (
          error === null ? <p className="as-inspector-empty">{t("Loading data…")}</p> : null
        ) : (
          <>
            {canChange ? <ChangeRule collection={collection} /> : null}
            <RecordTable
              canChange={canChange}
              collection={collection}
              onChange={(next) => {
                setStatus("");
                setChange(next);
              }}
              page={page}
              visitorId={stored.visitorId}
            />
            {page.nextCursor === null ? null : (
              <button
                className="as-button as-button--secondary"
                disabled={pending}
                onClick={() => void read(collection.collection, page)}
                type="button"
              >
                {t("Show more")}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

async function explainConflict<Result>(change: Promise<Result>): Promise<Result> {
  try {
    return await change;
  } catch (cause) {
    if (cause instanceof ApiError && cause.code === "DOCUMENT_CONFLICT") {
      throw new Error(t("This record changed after you opened the list. Cancel, and select Reload to see the current values."), {cause});
    }
    throw new Error(failureText(cause), {cause});
  }
}

/** Say why some records have no Edit button. */
function ChangeRule({collection: {declared, write}}: {readonly collection: StoredCollection}) {
  if (write === "any") return null;
  return (
    <p className="as-inspector-empty">
      {declared
        ? t("Only the person who wrote a record can change it. You can delete each record.")
        : t("The page does not use this list any more. You can only delete its records.")}
    </p>
  );
}

function RecordTable({canChange, collection, onChange, page, visitorId}: {
  readonly canChange: boolean;
  readonly collection: StoredCollection;
  readonly onChange: (change: Change) => void;
  readonly page: RecordPage;
  readonly visitorId: string | null;
}) {
  const {names, records} = page;
  const fields = recordFields(records);
  const columns = fields.slice(0, maximumColumns);
  const authors = numberAuthors(records);
  return (
    <>
      <div className="as-stored-data__table" role="region" aria-label={t("Records")} tabIndex={0}>
        <table>
          <thead>
            <tr>
              {columns.map((field) => <th key={field} scope="col">{visibleText(field)}</th>)}
              <th scope="col">{t("Written by")}</th>
              <th scope="col">{t("Changed")}</th>
              {canChange ? <th scope="col"><span className="sr-only">{t("Actions")}</span></th> : null}
            </tr>
          </thead>
          <tbody>
            {records.map((record) => {
              const {author, id, updatedAt, value} = record;
              const mayEdit = Object.keys(value).length > 0
                && (collection.write === "any" || (collection.write === "own" && author === visitorId));
              return (
                <tr key={id}>
                  {columns.map((field) => (
                    <td dir="auto" key={field}>
                      <span>{shownText(recordField(value, field))}</span>
                    </td>
                  ))}
                  <td>
                    {author === visitorId
                      ? t("You")
                      : names.get(author) ?? t("Person {number}", {number: authors.get(author) ?? ""})}
                  </td>
                  <td><time dateTime={updatedAt}>{formatTimestamp(updatedAt)}</time></td>
                  {canChange ? (
                    <td className="as-stored-data__actions">
                      {mayEdit ? (
                        <button className="as-button as-button--secondary" onClick={() => onChange({kind: "edit", record})} type="button">
                          {t("Edit")}
                        </button>
                      ) : null}
                      <button className="as-button as-button--secondary" onClick={() => onChange({kind: "delete", record})} type="button">
                        {t("Delete")}
                      </button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="as-inspector-empty">
        {records.length < collection.documentCount
          ? t("{shown} of {records}.", {records: recordCount(collection.documentCount), shown: formatNumber(records.length)})
          : `${recordCount(records.length)}.`}
        {fields.length > columns.length
          ? ` ${t("The table shows {shown} of {total} fields. The files have each field.", {
            shown: formatNumber(columns.length),
            total: formatNumber(fields.length),
          })}`
          : null}
      </p>
    </>
  );
}
