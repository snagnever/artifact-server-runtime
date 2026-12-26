import {useEffect, useState} from "react";

import type {ArtifactRuntime, RuntimeAccess} from "@/api/client";

import {InspectorSection} from "./inspector-section.tsx";
import type {PageDataSession} from "./use-page-data.ts";

type Declaration = NonNullable<ArtifactRuntime["declaration"]>;

const readers = {
  manager: "Only the owner and administrators can read this collection.",
  member: "Signed-in people who can open the artifact can read this collection.",
  public: "Everyone who can open the artifact can read this collection.",
} satisfies Record<RuntimeAccess["read"], string>;

const writers = {
  author: "Signed-in people can add documents, and change only their own.",
  manager: "Only the owner and administrators can change it.",
  member: "Signed-in people can add documents, and change every document.",
} satisfies Record<RuntimeAccess["write"], string>;

/** Name each collection with the people who can read and change it. */
function DeclaredData({declaration}: {readonly declaration: Declaration}) {
  const {collections, personal} = declaration.data;
  return (
    <ul className="as-page-data__list">
      {Object.entries(collections).map(([name, access]) => (
        <li key={name}>
          <strong>{name}</strong>
          <span>{readers[access.read]} {writers[access.write]}</span>
        </li>
      ))}
      {personal ? (
        <li key="personal area">
          <strong>Your personal area</strong>
          <span>Only you can read and change these documents.</span>
        </li>
      ) : null}
    </ul>
  );
}

/** Ask the person, outside the preview, whether the page can use documents. */
export function PageDataRequest({session}: {readonly session: PageDataSession}) {
  const {answer, asking, error, pending, runtime} = session;
  const declaration = runtime?.declaration ?? null;
  if (!asking || declaration === null) return null;
  return (
    <section aria-label="Data request" className="as-page-data">
      <h2>This page wants to use stored data</h2>
      <p>
        If you allow it, the page reads and writes these documents as you. The
        page gets an ID for you, but not your name or email address.
      </p>
      <DeclaredData declaration={declaration} />
      {error === null ? null : <p className="as-inspector-error" role="alert">{error.message}</p>}
      <div className="as-page-data__actions">
        <button
          className="as-button as-button--primary"
          disabled={pending}
          onClick={() => void answer(true)}
          type="button"
        >
          Allow
        </button>
        <button
          className="as-button"
          disabled={pending}
          onClick={() => void answer(false)}
          type="button"
        >
          Don’t allow
        </button>
        <small>You can change this answer in Details.</small>
      </div>
    </section>
  );
}

const answers = {
  granted: "You allowed this page to use the data.",
  not_required: "No answer is necessary.",
  refused: "You did not allow this page to use the data.",
  required: "The page asks you before it uses the data.",
} satisfies Record<ArtifactRuntime["consent"], string>;

/** Show the declared data and let the person change the answer. */
export function PageDataInspector({session}: {readonly session: PageDataSession}) {
  const {answer, asking, error, load, pending, runtime} = session;
  const [loadError, setLoadError] = useState<Error | null>(null);

  useEffect(() => {
    let current = true;
    load().then(
      () => current && setLoadError(null),
      (cause: unknown) => {
        if (current) {
          setLoadError(cause instanceof Error ? cause : new Error("The data could not be read."));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [load]);

  if (loadError !== null) {
    return (
      <InspectorSection title="Data">
        <p className="as-inspector-error" role="alert">{loadError.message}</p>
      </InspectorSection>
    );
  }
  if (runtime === null || runtime.declaration === null) return null;
  const {consent, declaration} = runtime;
  return (
    <InspectorSection title="Data">
      <p className="as-inspector-empty">{answers[consent]}</p>
      <DeclaredData declaration={declaration} />
      {error === null || asking ? null : (
        <p className="as-inspector-error" role="alert">{error.message}</p>
      )}
      {consent === "not_required" ? null : (
        <div className="as-inspector-actions">
          {consent === "granted" ? null : (
            <button
              className="as-button"
              disabled={pending}
              onClick={() => void answer(true)}
              type="button"
            >
              Allow data
            </button>
          )}
          {consent === "refused" ? null : (
            <button
              className="as-button"
              disabled={pending}
              onClick={() => void answer(false)}
              type="button"
            >
              Don’t allow data
            </button>
          )}
        </div>
      )}
    </InspectorSection>
  );
}
