import {useEffect, useRef, useState} from "react";

import type {ArtifactRuntime, RuntimeAccess, RuntimeCapabilities} from "@/api/client";

import type {DeviceUse} from "@/page-runtime/protocol";

import {InspectorSection} from "./inspector-section.tsx";
import type {PageDataSession} from "./use-page-data.ts";

type Declaration = NonNullable<ArtifactRuntime["declaration"]>;

function declaresData({data}: Declaration): boolean {
  return data.personal || Object.keys(data.collections).length > 0;
}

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

const fileReaders = {
  manager: "Only the owner and administrators can open these files.",
  member: "Signed-in people who can open the artifact can open these files.",
  public: "Everyone who can open the artifact can open these files.",
} satisfies Record<RuntimeAccess["read"], string>;

const fileWriters = {
  author: "Signed-in people can add files, and delete only their own.",
  manager: "Only the owner and administrators can add and delete them.",
  member: "Signed-in people can add files, and delete every file.",
} satisfies Record<RuntimeAccess["write"], string>;

const deviceWords = {
  camera: {
    effect: "The page can ask for a photo. You take each photo in Review and accept it before the page gets it.",
    title: "Photos",
  },
  microphone: {
    effect: "The page can ask for a recording. You record it in Review and accept it before the page gets it.",
    title: "Recordings",
  },
  motion: {
    effect: "The page can ask for the movement of this device. You can stop it at any time.",
    title: "Movement",
  },
  speech: {
    effect: "The page can ask for text from your speech. Your browser can send the audio to a service of its vendor.",
    title: "Speech",
  },
} satisfies Record<DeviceUse, {readonly effect: string; readonly title: string}>;

/** Name the artifacts that the person can open, and only count the others. */
function ProjectFileNames({projectFiles: {artifacts, otherCount}}: {
  readonly projectFiles: NonNullable<ArtifactRuntime["projectFiles"]>;
}) {
  const others = otherCount === 1 ? "1 artifact" : `${otherCount} artifacts`;
  return (
    <>
      {artifacts.length === 0
        ? null
        : `The page can read the current files of: ${artifacts.map(({name}) => `“${name}”`).join(", ")}. `}
      {otherCount === 0
        ? null
        : `The page also names ${others} that you cannot open. It cannot read what you cannot open.`}
    </>
  );
}

/** Name each capability that the page asks for, in words that say its effect. */
function DeclaredCapabilities({capabilities, projectFiles}: {
  readonly capabilities: RuntimeCapabilities;
  readonly projectFiles: ArtifactRuntime["projectFiles"];
}) {
  const {
    comments, device, downloads, files, interface: panels, presence, profile, publish,
    questions,
  } = capabilities;
  if (Object.keys(capabilities).length === 0) return null;
  return (
    <ul className="as-page-data__list">
      {profile === undefined ? null : (
        <li>
          <strong>Your name and role</strong>
          <span>
            The page gets your name, and whether you manage this artifact. It can
            show your name to other people who allowed this page, and it can find
            their names.
          </span>
        </li>
      )}
      {presence === undefined ? null : (
        <li>
          <strong>That you have the page open</strong>
          <span>
            Other people who allowed this page can see that you have it open, and
            what the page tells them about your actions in it.
          </span>
        </li>
      )}
      {presence?.agent === true ? (
        <li>
          <strong>Messages to an agent</strong>
          <span>
            The page can propose a message. You read each message, select the
            agent, and send it yourself.
          </span>
        </li>
      ) : null}
      {questions === undefined ? null : (
        <li>
          <strong>Questions to your agent</strong>
          <span>
            The page can ask a question. You read each question, select the agent,
            and send it yourself. The page gets the answer.
          </span>
        </li>
      )}
      {device?.use.map((use) => (
        <li key={use}>
          <strong>{deviceWords[use].title}</strong>
          <span>{deviceWords[use].effect}</span>
        </li>
      ))}
      {comments === undefined ? null : (
        <li>
          <strong>Comments</strong>
          <span>The page can propose a comment. You read and post each comment yourself. The page cannot read comments.</span>
        </li>
      )}
      {downloads === undefined ? null : (
        <li>
          <strong>Files to save</strong>
          <span>The page can offer files. You confirm each file before it is saved.</span>
        </li>
      )}
      {files === undefined ? null : (
        <li>
          <strong>Files in this artifact</strong>
          <span>
            {fileReaders[files.read]} {fileWriters[files.write]} The page can store
            a file that you give to it.
          </span>
        </li>
      )}
      {publish === undefined ? null : (
        <li>
          <strong>New versions</strong>
          <span>The page can change the files of this artifact as a new version. You read and accept each change. The version has your name as publisher.</span>
        </li>
      )}
      {projectFiles === null ? null : (
        <li>
          <strong>Files of other artifacts</strong>
          <span>
            <ProjectFileNames projectFiles={projectFiles} /> The page can store what
            it reads, and other people can then read it there.
          </span>
        </li>
      )}
      {panels === undefined ? null : (
        <li>
          <strong>Review panels</strong>
          <span>
            The page can open the share, comments, and people panels.
            {panels.hide.length === 0
              ? null
              : " It hides the Review buttons for some of them. You can show the buttons again."}
          </span>
        </li>
      )}
    </ul>
  );
}

/** Name each collection with the people who can read and change it. */
function DeclaredData({declaration}: {readonly declaration: Declaration}) {
  const {collections, personal} = declaration.data;
  if (!declaresData(declaration)) return null;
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

const answers = {
  granted: "You allowed this page to use the data.",
  not_required: "No answer is necessary.",
  refused: "You did not allow this page to use the data.",
  required: "The page asks you before it uses the data.",
} satisfies Record<ArtifactRuntime["consent"], string>;

/** Ask the person, outside the preview, whether the page can use documents. */
export function PageDataRequest({session}: {readonly session: PageDataSession}) {
  const {asking, reopened, runtime} = session;
  if ((!asking && !reopened) || runtime === null || runtime.declaration === null) return null;
  return (
    <PageDataQuestion
      declaration={runtime.declaration}
      key={runtime.declarationHash}
      runtime={runtime}
      session={session}
    />
  );
}

function PageDataQuestion({declaration, runtime, session}: {
  readonly declaration: Declaration;
  readonly runtime: ArtifactRuntime;
  readonly session: PageDataSession;
}) {
  const {answer, closeQuestion, error, pending, reopened} = session;
  const answered = runtime.consent === "granted" || runtime.consent === "refused";
  const [shareEmail, setShareEmail] = useState(runtime.consent === "granted" && runtime.emailGranted);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!reopened) return undefined;
    // The menu that opened the question first returns the focus to its button.
    const frame = window.requestAnimationFrame(() => {
      heading.current?.focus({preventScroll: true});
    });
    return () => window.cancelAnimationFrame(frame);
  }, [reopened]);

  const {capabilities} = declaration;
  const asksCapability = Object.keys(capabilities).length > 0;
  const asksEmail = capabilities.profile?.email === true;
  return (
    <section aria-label="Data request" className="as-page-data">
      <h2 ref={heading} tabIndex={-1}>
        {asksCapability ? "This page asks for your permission" : "This page wants to use stored data"}
      </h2>
      {answered ? <p>{answers[runtime.consent]}</p> : null}
      <p>
        {declaresData(declaration)
          ? "If you allow it, the page reads and writes these documents as you. "
          : "If you allow it, the page can do this as you. "}
        {capabilities.profile !== undefined
          ? null
          : "The page gets an ID for you, but not your name or email address."}
      </p>
      <DeclaredCapabilities
        capabilities={capabilities}
        projectFiles={runtime.projectFiles}
      />
      <DeclaredData declaration={declaration} />
      {asksEmail ? (
        <label className="as-page-data__choice">
          <input
            checked={shareEmail}
            onChange={(event) => setShareEmail(event.target.checked)}
            type="checkbox"
          />
          Also give the page my email address
        </label>
      ) : null}
      {error === null ? null : <p className="as-inspector-error" role="alert">{error.message}</p>}
      <div className="as-page-data__actions">
        <button
          className="as-button as-button--primary"
          disabled={pending}
          onClick={() => void answer(true, asksEmail && shareEmail)}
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
        {reopened ? (
          <button className="as-button" disabled={pending} onClick={closeQuestion} type="button">
            Close
          </button>
        ) : (
          <small>
            You can change this answer in Details. In full screen, open More, then Page permission.
          </small>
        )}
      </div>
    </section>
  );
}

/** Show, outside the preview, that a manager uses the page as a member. */
export function MemberViewNotice(
  {session: {asMember, viewAsMember}}: {readonly session: PageDataSession},
) {
  if (!asMember) return null;
  return (
    <section aria-label="View as member" className="as-page-data as-page-data--member">
      <p>
        You use this page as a member. Your changes to its data are real, and
        you remain their author.
      </p>
      <button className="as-button" onClick={() => viewAsMember(false)} type="button">
        Stop viewing as member
      </button>
    </section>
  );
}

/** Show the declared data and let the person change the answer. */
export function PageDataInspector({session}: {readonly session: PageDataSession}) {
  const {answer, asking, error, load, pending, reopened, runtime} = session;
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
  const {consent, declaration, emailGranted} = runtime;
  const asksEmail = declaration.capabilities.profile?.email === true;
  return (
    <InspectorSection title="Data">
      <p className="as-inspector-empty">{answers[consent]}</p>
      <DeclaredCapabilities
        capabilities={declaration.capabilities}
        projectFiles={runtime.projectFiles}
      />
      <DeclaredData declaration={declaration} />
      {asksEmail && consent === "granted" ? (
        <label className="as-page-data__choice">
          <input
            checked={emailGranted}
            disabled={pending}
            onChange={(event) => void answer(true, event.target.checked)}
            type="checkbox"
          />
          Give the page my email address
        </label>
      ) : null}
      {error === null || asking || reopened ? null : (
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

/** Let a manager use the page with the rules of a member. */
export function MemberViewSection(
  {session: {asMember, runtime, viewAsMember}}: {readonly session: PageDataSession},
) {
  if (runtime === null || runtime.declaration === null || !runtime.viewer.manager || asMember) {
    return null;
  }
  return (
    <InspectorSection title="Page as a member">
      <p className="as-inspector-empty">The page opens again with the rules of a member.</p>
      <div className="as-inspector-actions">
        <button className="as-button" onClick={() => viewAsMember(true)} type="button">
          View as member
        </button>
      </div>
    </InspectorSection>
  );
}
