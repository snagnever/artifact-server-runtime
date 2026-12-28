import {
  Camera01Icon,
  Comment01Icon,
  DatabaseIcon,
  Download04Icon,
  Edit02Icon,
  FileUploadIcon,
  FolderLibraryIcon,
  HelpCircleIcon,
  Mic01Icon,
  PanelRightIcon,
  SentIcon,
  SmartPhone01Icon,
  SpeechToTextIcon,
  SquareLock01Icon,
  UserIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import {HugeiconsIcon, type IconSvgElement} from "@hugeicons/react";
import {type ReactNode, useEffect, useRef, useState} from "react";

import type {ArtifactRuntime, RuntimeAccess} from "@/api/client";
import {plural, type PlainMessage, t} from "@/language/language";
import type {DeviceUse} from "@/page-runtime/protocol";
import {errorText} from "@/lib/presentation";
import {InspectorSection} from "./inspector-section.tsx";
import type {PageDataSession} from "./use-page-data.ts";

type Declaration = NonNullable<ArtifactRuntime["declaration"]>;

/** Who can use the data, as complete sentences, so that each language keeps its own order. */
const readers = {
  manager: {
    all: "Only the owner and administrators can read it.",
    files: "Only the owner and administrators can open them.",
    some: "Only the owner and administrators can read some of it.",
    theseFiles: "Only the owner and administrators can open these files.",
  },
  member: {
    all: "Signed-in people who can open the artifact can read it.",
    files: "Signed-in people who can open the artifact can open them.",
    some: "Signed-in people who can open the artifact can read some of it.",
    theseFiles: "Signed-in people who can open the artifact can open these files.",
  },
  public: {
    all: "Everyone who can open the artifact can read it.",
    files: "Everyone who can open the artifact can open them.",
    some: "Everyone who can open the artifact can read some of it.",
    theseFiles: "Everyone who can open the artifact can open these files.",
  },
} as const satisfies Record<
  RuntimeAccess["read"],
  Record<"all" | "files" | "some" | "theseFiles", PlainMessage>
>;

const writers = {
  author: "Signed-in people can add to it, and change only what they added.",
  manager: "Only the owner and administrators can change it.",
  member: "Signed-in people can add to it, and change all of it.",
} as const satisfies Record<RuntimeAccess["write"], PlainMessage>;

const fileWriters = {
  author: "Signed-in people can add files, and delete only their own.",
  manager: "Only the owner and administrators can add and delete them.",
  member: "Signed-in people can add files, and delete every file.",
} as const satisfies Record<RuntimeAccess["write"], PlainMessage>;

/** One thing that a page asks for: an icon, a line for the question, and its full effect. */
interface PermissionItem {
  readonly brief: string;
  readonly effect: ReactNode;
  readonly icon: IconSvgElement;
  readonly id: string;
  readonly title: string;
}

const deviceItems = {
  camera: {
    brief: "Ask you to take a photo with the camera. The page gets only the photos you accept.",
    effect: "The page can ask you to take a photo with the camera. You take each photo in Review, and the page gets only the photos you accept. It cannot see your other photos.",
    icon: Camera01Icon,
    title: "Photos",
  },
  microphone: {
    brief: "Ask you to record sound with the microphone. The page gets only the recordings you accept.",
    effect: "The page can ask you to record sound with the microphone. You make each recording in Review, and the page gets only the recordings you accept.",
    icon: Mic01Icon,
    title: "Recordings",
  },
  motion: {
    brief: "Read the movement of this device. You can stop it at any time.",
    effect: "The page can ask for the movement of this device. You can stop it at any time.",
    icon: SmartPhone01Icon,
    title: "Movement",
  },
  speech: {
    brief: "Ask for text from your speech. Your browser can send the audio to a service of its vendor.",
    effect: "The page can ask for text from your speech. Your browser can send the audio to a service of its vendor.",
    icon: SpeechToTextIcon,
    title: "Speech",
  },
} as const satisfies Record<DeviceUse, Pick<PermissionItem, "icon"> & {
  readonly brief: PlainMessage;
  readonly effect: PlainMessage;
  readonly title: PlainMessage;
}>;

function deviceItem(use: DeviceUse): PermissionItem {
  const {brief, effect, icon, title} = deviceItems[use];
  return {brief: t(brief), effect: t(effect), icon, id: use, title: t(title)};
}

/** Name the artifacts that the person can open, and only count the others. */
function projectFileItem(
  {artifacts, otherCount}: NonNullable<ArtifactRuntime["projectFiles"]>,
): PermissionItem {
  const names = artifacts.map(({name}) => `“${name}”`).join(", ");
  return {
    brief: artifacts.length === 0
      ? t("Read files of other artifacts. You cannot open them, so the page cannot read them now.")
      : t("Read the files of {names}, and store what it reads where other people can read it.", {names}),
    effect: (
      <>
        {artifacts.length === 0
          ? null
          : <>{t("The page can read the current files of: {names}.", {names})}{" "}</>}
        {otherCount === 0
          ? null
          : (
            <>
              {plural(
                otherCount,
                "The page also names {count} artifact that you cannot open. It cannot read what you cannot open.",
                "The page also names {count} artifacts that you cannot open. It cannot read what you cannot open.",
              )}{" "}
            </>
          )}
        {t("The page can store what it reads, and other people can then read it there.")}
      </>
    ),
    icon: FolderLibraryIcon,
    id: "project files",
    title: t("Files of other artifacts"),
  };
}

function capabilityItems(
  {capabilities}: Declaration,
  projectFiles: ArtifactRuntime["projectFiles"],
): readonly PermissionItem[] {
  const {
    comments, device, downloads, files, interface: panels, presence, profile, publish,
    questions,
  } = capabilities;
  const items: PermissionItem[] = [];
  if (profile !== undefined) {
    items.push({
      brief: t("Use your name and role, and show your name to other people who allowed this page."),
      effect: t("The page gets your name, and whether you manage this artifact. It can show your name to other people who allowed this page, and it can find their names."),
      icon: UserIcon,
      id: "profile",
      title: t("Your name and role"),
    });
  }
  if (presence !== undefined) {
    items.push({
      brief: t("Show other people that you have it open, and what you do in it."),
      effect: t("Other people who allowed this page can see that you have it open, and what the page tells them about your actions in it."),
      icon: ViewIcon,
      id: "presence",
      title: t("That you have the page open"),
    });
  }
  if (presence?.agent === true) {
    items.push({
      brief: t("Propose messages to an agent. You read and send each one."),
      effect: t("The page can propose a message. You read each message, select the agent, and send it yourself."),
      icon: SentIcon,
      id: "messages",
      title: t("Messages to an agent"),
    });
  }
  if (questions !== undefined) {
    items.push({
      brief: t("Propose questions to your agent and get the answers. You read and send each one."),
      effect: t("The page can ask a question. You read each question, select the agent, and send it yourself. The page gets the answer."),
      icon: HelpCircleIcon,
      id: "questions",
      title: t("Questions to your agent"),
    });
  }
  for (const use of device?.use ?? []) items.push(deviceItem(use));
  if (comments !== undefined) {
    items.push({
      brief: t("Propose comments. You read and post each one."),
      effect: t("The page can propose a comment. You read and post each comment yourself. The page cannot read comments."),
      icon: Comment01Icon,
      id: "comments",
      title: t("Comments"),
    });
  }
  if (downloads !== undefined) {
    items.push({
      brief: t("Offer files to save. You confirm each one."),
      effect: t("The page can offer files. You confirm each file before it is saved."),
      icon: Download04Icon,
      id: "downloads",
      title: t("Files to save"),
    });
  }
  if (files !== undefined) {
    items.push({
      brief: `${t("Store files that you give to it.")} ${t(readers[files.read].files)}`,
      effect: [
        t(readers[files.read].theseFiles),
        t(fileWriters[files.write]),
        t("The page can store a file that you give to it."),
      ].join(" "),
      icon: FileUploadIcon,
      id: "files",
      title: t("Files in this artifact"),
    });
  }
  if (publish !== undefined) {
    items.push({
      brief: t("Change this artifact in your name. You read and accept each change."),
      effect: t("The page can change the files of this artifact as a new version. You read and accept each change. The version has your name as publisher."),
      icon: Edit02Icon,
      id: "publish",
      title: t("New versions"),
    });
  }
  if (projectFiles !== null) items.push(projectFileItem(projectFiles));
  if (panels !== undefined) {
    const hides = panels.hide.length > 0;
    items.push({
      brief: hides
        ? t("Open the Review panels, and hide some of their buttons.")
        : t("Open the Review panels."),
      effect: [
        t("The page can open the share, comments, and people panels."),
        hides ? t("It hides the Review buttons for some of them. You can show the buttons again.") : "",
      ].filter(Boolean).join(" "),
      icon: PanelRightIcon,
      id: "interface",
      title: t("Review panels"),
    });
  }
  return items;
}

/** One line for all collections. It names the widest group that can read. */
function sharedDataBrief(collections: readonly RuntimeAccess[]): string {
  const reads = new Set(collections.map(({read}) => read));
  const widest = reads.has("public") ? "public" : reads.has("member") ? "member" : "manager";
  const changes = collections.some(({write}) => write !== "manager");
  return [
    changes ? t("Read and change shared data in your name.") : t("Read shared data."),
    t(reads.size === 1 ? readers[widest].all : readers[widest].some),
  ].join(" ");
}

function dataItems({data: {collections, personal}}: Declaration): readonly PermissionItem[] {
  const items = Object.entries(collections).map(([name, access]): PermissionItem => ({
    brief: "",
    effect: `${t(readers[access.read].all)} ${t(writers[access.write])}`,
    icon: DatabaseIcon,
    id: `collection ${name}`,
    title: name,
  }));
  if (personal) {
    items.push({
      brief: t("Keep data that only you can read."),
      effect: t("Only you can read and change it."),
      icon: SquareLock01Icon,
      id: "personal area",
      title: t("Your personal area"),
    });
  }
  return items;
}

function PermissionIcon({icon}: {readonly icon: IconSvgElement}) {
  return <HugeiconsIcon aria-hidden="true" icon={icon} size={18} strokeWidth={1.6} />;
}

/** The short question: what the page can do, one line for each thing. */
function PermissionBrief({declaration, projectFiles}: {
  readonly declaration: Declaration;
  readonly projectFiles: ArtifactRuntime["projectFiles"];
}) {
  const collections = Object.values(declaration.data.collections);
  const lines = [
    ...capabilityItems(declaration, projectFiles),
    ...(collections.length === 0
      ? []
      : [{brief: sharedDataBrief(collections), icon: DatabaseIcon}]),
    ...dataItems(declaration).filter(({brief}) => brief !== ""),
  ];
  return (
    <ul className="as-page-data__brief as-page-data__permissions">
      {lines.map(({brief, icon}) => (
        <li key={brief}>
          <PermissionIcon icon={icon} />
          <span>{brief}</span>
        </li>
      ))}
    </ul>
  );
}

/** Each thing that the page asks for, in words that say its effect. */
function PermissionDetails({declaration, projectFiles}: {
  readonly declaration: Declaration;
  readonly projectFiles: ArtifactRuntime["projectFiles"];
}) {
  const items = [...capabilityItems(declaration, projectFiles), ...dataItems(declaration)];
  return (
    <>
      <ul className="as-page-data__list as-page-data__permissions">
        {items.map(({effect, icon, id, title}) => (
          <li key={id}>
            <PermissionIcon icon={icon} />
            <div>
              <strong>{title}</strong>
              <span>{effect}</span>
            </div>
          </li>
        ))}
      </ul>
      {declaration.capabilities.profile === undefined ? (
        <p>{t("The page gets an ID for you, but not your name or email address.")}</p>
      ) : null}
    </>
  );
}

const answers = {
  granted: "You allowed what this page asks for.",
  not_required: "No answer is necessary.",
  refused: "You did not allow what this page asks for.",
  required: "The page asks you first.",
} as const satisfies Record<ArtifactRuntime["consent"], PlainMessage>;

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
  const [detailed, setDetailed] = useState(false);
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
    <section aria-label={t("Data request")} className="as-page-data">
      <h2 ref={heading} tabIndex={-1}>
        {asksCapability ? t("This page asks for your permission") : t("This page wants to use stored data")}
      </h2>
      {answered ? <p>{t(answers[runtime.consent])}</p> : null}
      <p>{detailed ? t("If you allow it, the page can use:") : t("If you allow it, the page can:")}</p>
      {detailed ? (
        <PermissionDetails declaration={declaration} projectFiles={runtime.projectFiles} />
      ) : (
        <PermissionBrief declaration={declaration} projectFiles={runtime.projectFiles} />
      )}
      {asksEmail ? (
        <label className="as-page-data__choice">
          <input
            checked={shareEmail}
            onChange={(event) => setShareEmail(event.target.checked)}
            type="checkbox"
          />
          {t("Also give the page my email address")}
        </label>
      ) : null}
      {error === null ? null : <p className="as-inspector-error" role="alert">{errorText(error)}</p>}
      <div className="as-page-data__actions">
        <button
          className="as-button as-button--primary"
          disabled={pending}
          onClick={() => void answer(true, asksEmail && shareEmail)}
          type="button"
        >
          {t("Allow")}
        </button>
        <button
          className="as-button"
          disabled={pending}
          onClick={() => void answer(false)}
          type="button"
        >
          {t("Don’t allow")}
        </button>
        <button
          aria-expanded={detailed}
          className="as-page-data__more"
          onClick={() => setDetailed(!detailed)}
          type="button"
        >
          {detailed ? t("Hide details") : t("See details")}
        </button>
        {reopened ? (
          <button className="as-button" disabled={pending} onClick={closeQuestion} type="button">
            {t("Close")}
          </button>
        ) : detailed ? (
          <small>
            {t("You can change this answer in Details. In full screen, open More, then Page permission.")}
          </small>
        ) : null}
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
    <section aria-label={t("View as member")} className="as-page-data as-page-data--member">
      <p>
        {t("You use this page as a member. Your changes to its data are real, and you remain their author.")}
      </p>
      <button className="as-button" onClick={() => viewAsMember(false)} type="button">
        {t("Stop viewing as member")}
      </button>
    </section>
  );
}

/** Show the declared data and let the person change the answer. */
export function PageDataInspector({session}: {readonly session: PageDataSession}) {
  const {answer, asking, error, load, pending, reopened, runtime} = session;
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [detailed, setDetailed] = useState(false);

  useEffect(() => {
    let current = true;
    load().then(
      () => current && setLoadError(null),
      (cause: unknown) => {
        if (current) {
          setLoadError(cause instanceof Error ? cause : new Error(t("The page permission could not be read.")));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [load]);

  if (loadError !== null) {
    return (
      <InspectorSection title={t("Page permission")}>
        <p className="as-inspector-error" role="alert">{errorText(loadError)}</p>
      </InspectorSection>
    );
  }
  if (runtime === null || runtime.declaration === null) return null;
  const {consent, declaration, emailGranted} = runtime;
  const asksEmail = declaration.capabilities.profile?.email === true;
  return (
    <InspectorSection title={t("Page permission")}>
      <p className="as-inspector-empty">{t(answers[consent])}</p>
      <button
        aria-expanded={detailed}
        className="as-page-data__more"
        onClick={() => setDetailed(!detailed)}
        type="button"
      >
        {detailed ? t("Hide details") : consent === "not_required" ? t("See details") : t("See and change")}
      </button>
      {detailed ? (
        <PermissionDetails declaration={declaration} projectFiles={runtime.projectFiles} />
      ) : null}
      {detailed && asksEmail && consent === "granted" ? (
        <label className="as-page-data__choice">
          <input
            checked={emailGranted}
            disabled={pending}
            onChange={(event) => void answer(true, event.target.checked)}
            type="checkbox"
          />
          {t("Give the page my email address")}
        </label>
      ) : null}
      {error === null || asking || reopened ? null : (
        <p className="as-inspector-error" role="alert">{errorText(error)}</p>
      )}
      {!detailed || consent === "not_required" ? null : (
        <div className="as-inspector-actions">
          {consent === "granted" ? null : (
            <button
              className="as-button"
              disabled={pending}
              onClick={() => void answer(true)}
              type="button"
            >
              {t("Allow")}
            </button>
          )}
          {consent === "refused" ? null : (
            <button
              className="as-button"
              disabled={pending}
              onClick={() => void answer(false)}
              type="button"
            >
              {t("Don’t allow")}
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
    <InspectorSection title={t("Page as a member")}>
      <p className="as-inspector-empty">{t("The page opens again with the rules of a member.")}</p>
      <div className="as-inspector-actions">
        <button className="as-button" onClick={() => viewAsMember(true)} type="button">
          {t("View as member")}
        </button>
      </div>
    </InspectorSection>
  );
}
