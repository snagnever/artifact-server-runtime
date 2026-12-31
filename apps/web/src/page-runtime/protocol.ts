/*
 * The bridge protocol between a published page and Review. The page script
 * bundles this file, so it has no dependency.
 */

/** The message that offers one port to the review frame. */
export const connectMessageType = "artifact-server-runtime-connect";

/** The version of the bridge protocol. */
export const bridgeProtocolVersion = 1;

/**
 * The name of the `<meta>` element that gives a page its connection key. The
 * review frame adds it only to the document that it mounts, so a page that the
 * preview navigates to has no key.
 */
export const connectionKeyMetaName = "artifact-server-runtime";

/** The largest number of requests that a page can have open. */
export const maximumOpenRequests = 32;

/** The largest number of watches that a page can have. */
export const maximumWatches = 20;

/** The largest request, as UTF-8 JSON. */
export const maximumRequestBytes = 300 * 1024;

/** The largest file that a page can offer. */
export const maximumDownloadBytes = 50 * 1024 * 1024;

/** The largest file that a page can store in its artifact. */
export const maximumUploadBytes = 32 * 1024 * 1024;

/** The longest message that a page can propose for an agent, in characters. */
export const maximumAgentMessageCharacters = 2_000;

/** The longest comment that a page can propose, in characters. */
export const maximumProposedCharacters = 8_192;

/** The largest text of all files together that a page can publish. */
export const maximumPublicationTextBytes = 1024 * 1024;

/** The largest request that publishes files, as UTF-8 JSON. */
export const maximumPublicationRequestBytes = 1_400_000;

/** The most files that one publication can change, and also that it can remove. */
export const maximumPublicationFiles = 50;

/** One text file that a page publishes. */
export interface PublishedText {
  readonly mediaType?: string | undefined;
  readonly path: string;
  readonly text: string;
}

/** One element of a page that a comment points to. */
export interface CommentTarget {
  /** Words for an element without a text. */
  readonly label: string;
  /** Selects only this element. */
  readonly selector: string;
  readonly tagName: string;
  readonly text: string;
}

/** The functions of a device that Review can use for a page. */
export const deviceUses = ["camera", "microphone", "motion", "speech"] as const;

/** One function of a device that Review can use for a page. */
export type DeviceUse = (typeof deviceUses)[number];

/** Whether the browser lets Review use one function. */
export type DevicePermission = "denied" | "granted" | "unavailable";

/** The largest photo that a page receives. */
export const maximumPhotoBytes = 10 * 1024 * 1024;

/** The longest recording that a page receives. */
export const maximumRecordingSeconds = 300;

/** One movement of the device, as the browser reports it. */
export interface MotionSample {
  readonly acceleration: MotionVector | null;
  readonly accelerationIncludingGravity: MotionVector | null;
  readonly orientation: MotionAngles | null;
  readonly rotationRate: MotionAngles | null;
  /** Milliseconds since the watch started. */
  readonly time: number;
}

interface MotionVector {
  readonly x: number | null;
  readonly y: number | null;
  readonly z: number | null;
}

interface MotionAngles {
  readonly alpha: number | null;
  readonly beta: number | null;
  readonly gamma: number | null;
}

/** The panels of Review that a page can hide and open. */
export const pagePanels = ["comments", "people", "share"] as const;

/** One panel of Review that a page can hide and open. */
export type PagePanel = (typeof pagePanels)[number];

/** Each part of Review that a page can open. The last two are dialogs without a button to hide. */
export const openPanels = [...pagePanels, "connect", "compare"] as const;

/** One part of Review that a page can open. */
export type OpenPanel = (typeof openPanels)[number];

/** Every reason that a page can learn for a failed request. */
export type PageErrorCode =
  | "access_denied"
  | "conflict"
  | "consent_required"
  | "declined"
  | "failed"
  | "file_refused"
  | "invalid_request"
  | "limit_reached"
  | "not_declared"
  | "not_found"
  | "quota_exceeded"
  | "rate_limited"
  | "too_large"
  | "unavailable";

/** The first message on a port: Review accepted or refused it. */
export interface ConnectionAnswer {
  readonly type: "ready" | "refused";
}

/** Any JSON value. */
export type JsonValue =
  | boolean
  | null
  | number
  | string
  | readonly JsonValue[]
  | {readonly [name: string]: JsonValue};

/** The value of one document. */
export type DocumentValue = Readonly<Record<string, JsonValue>>;

/** One document as a page receives it. `author` is a visitor ID. */
export interface PageDocument {
  readonly author: string;
  readonly collection: string;
  readonly createdAt: string;
  readonly id: string;
  readonly revision: number;
  readonly updatedAt: string;
  readonly value: DocumentValue;
}

/** One stored file as a page receives it. `author` is a visitor ID. */
export interface PageFile {
  readonly author: string;
  readonly createdAt: string;
  readonly id: string;
  readonly mediaType: string;
  readonly name: string;
  readonly sha256: string;
  readonly size: number;
}

/** Another person as a page receives it. */
export interface PagePerson {
  readonly name: string;
  readonly visitorId: string;
}

/** The person who uses the page. */
export interface PageSelf extends PagePerson {
  readonly email?: string | undefined;
  readonly role: "manager" | "member";
}

/** One file of another artifact of the project. */
export interface ProjectFile {
  readonly mediaType: string;
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
}

/** The files of the current version of another artifact. */
export interface ProjectFileList {
  readonly files: readonly ProjectFile[];
  readonly name: string;
  readonly number: number;
  readonly versionId: string;
}

/** One part of a file of another artifact. */
export interface ProjectFilePart extends Omit<ProjectFile, "path"> {
  readonly content: Blob;
  readonly nextOffset: number | null;
  readonly offset: number;
  readonly versionId: string;
}

/** One person who has the page open. */
export interface PresentPerson {
  readonly name?: string | undefined;
  readonly state: DocumentValue;
  readonly visitorId: string;
}

/** One event of another open page. */
export interface ReceivedEvent {
  readonly topic: string;
  readonly value: JsonValue;
  readonly visitorId: string;
}

/** The answer of an agent to a question of the page. */
export interface AgentAnswer {
  readonly id: string;
  /** The text that the page gave with the question. */
  readonly reference: string | null;
  readonly text: string;
  /** The parsed JSON of an answer with a schema. Null for other answers. */
  readonly value: JsonValue;
}

/** One question of the person in this artifact. */
export interface AskedQuestion {
  readonly answer: Omit<AgentAnswer, "id" | "reference"> | null;
  readonly createdAt: string;
  readonly id: string;
  readonly reference: string | null;
  readonly state: "answered" | "canceled" | "failed" | "reading" | "waiting";
  readonly text: string;
}

/** What each operation returns to the page. */
export type PageResult =
  | null
  | Blob
  | Readonly<Partial<Record<DeviceUse, DevicePermission>>>
  | {readonly text: string}
  | {readonly name: string; readonly size: number}
  | {readonly sent: true}
  | AgentAnswer
  | readonly AskedQuestion[]
  | {readonly number: number; readonly versionId: string}
  | PageFile
  | ProjectFileList
  | ProjectFilePart
  | PageSelf
  | readonly PagePerson[]
  | readonly string[]
  | PageDocument
  | Pick<PageDocument, "collection" | "id" | "revision" | "updatedAt">
  | {readonly documents: readonly PageDocument[]; readonly nextCursor: string | null}
  | {readonly existed: boolean}
  | {readonly stored: true}
  | {readonly files: readonly PageFile[]; readonly nextCursor: string | null}
  | {readonly manager: boolean; readonly visitorId: string | null};

/** One condition of a query. */
export interface QueryCondition {
  readonly field: readonly string[];
  readonly op: "contains" | "eq" | "exists" | "gt" | "gte" | "in" | "lt" | "lte" | "ne";
  readonly value: JsonValue;
}

/** Which documents a query returns. The server checks every part of it. */
export interface QueryOptions {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly orderBy?: {
    readonly direction?: "asc" | "desc" | undefined;
    readonly field: readonly string[];
  } | undefined;
  readonly where?: readonly QueryCondition[] | undefined;
}

/** One request without its ID. */
export type PageOperation =
  | {readonly operation: "device.listen"; readonly language?: string | undefined}
  | {readonly maximumSeconds?: number | undefined; readonly operation: "device.recordAudio"}
  | {readonly names: readonly string[]; readonly operation: "device.request"}
  | {readonly operation: "device.takePhoto" | "device.unwatchMotion" | "device.watchMotion"}
  | {readonly operation: "capabilities" | "profile.me" | "whoami"}
  | {
    readonly content: Blob;
    readonly mediaType: string;
    readonly name: string;
    readonly operation: "downloads.save";
  }
  | {
    readonly content: Blob;
    readonly mediaType: string;
    readonly name: string;
    readonly operation: "files.upload";
  }
  | {
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
    readonly operation: "files.list";
  }
  | {readonly fileId: string; readonly operation: "files.delete"}
  | {readonly operation: "comments.open"; readonly target?: CommentTarget | undefined}
  | {
    readonly body: string;
    readonly operation: "comments.propose";
    readonly target?: CommentTarget | undefined;
  }
  | {readonly operation: "interface.open"; readonly panel: string}
  | {
    readonly files: readonly PublishedText[];
    readonly operation: "publish.save";
    readonly remove?: readonly string[] | undefined;
  }
  | {readonly artifactId: string; readonly operation: "projectFiles.list"}
  | {
    readonly artifactId: string;
    readonly offset?: number | undefined;
    readonly operation: "projectFiles.read";
    readonly path: string;
  }
  | {readonly operation: "profile.find"; readonly text: string}
  | {readonly operation: "profile.get"; readonly visitorIds: readonly string[]}
  | (QueryOptions & {
    readonly collection: string;
    readonly operation: "query";
    readonly scope: "personal" | "shared";
  })
  | (Omit<QueryOptions, "cursor"> & {
    readonly collection: string;
    readonly operation: "watch";
    readonly scope: "personal" | "shared";
    /** The number that the page gives to the watch. */
    readonly watch: number;
  })
  | {readonly operation: "unwatch"; readonly watch: number}
  /** With a topic, the page also expects the events of this topic. */
  | {readonly operation: "presence.start"; readonly topic?: string | undefined}
  | {readonly operation: "presence.stop"}
  | {readonly operation: "presence.set"; readonly state: DocumentValue}
  /** Propose a message that the person sends to an agent. */
  | {readonly operation: "agent.send"; readonly text: string}
  /** Ask an agent of the person. The page selects a new number for each call. */
  | {
    readonly operation: "agent.ask";
    readonly question: number;
    readonly reference?: string | undefined;
    readonly schema?: DocumentValue | undefined;
    readonly text: string;
  }
  /** Cancel the call with this number, or the stored question with this ID. */
  | {readonly operation: "agent.cancel"; readonly question: number | string}
  | {readonly operation: "agent.questions"}
  | {readonly operation: "events.send"; readonly topic: string; readonly value: JsonValue}
  | {
    readonly collection: string;
    readonly cursor?: string | undefined;
    readonly documentId?: string;
    readonly expectedRevision?: number | undefined;
    readonly limit?: number | undefined;
    readonly operation: "delete" | "get" | "list" | "merge" | "set";
    readonly scope: "personal" | "shared";
    readonly value?: JsonValue;
  };

/** The answer to one request. */
export type PageResponse =
  | {readonly id: number; readonly ok: true; readonly value: PageResult}
  | {
    readonly error: {readonly code: PageErrorCode};
    readonly id: number;
    readonly ok: false;
  };

/** A movement that Review sends without a request. Null ends the watch. */
export interface PageMotionEvent {
  readonly motion: MotionSample | null;
}

/** A new result of a watch, or the reason why the watch ended. */
export type PageWatchEvent =
  | {readonly error: {readonly code: PageErrorCode}; readonly watch: number}
  | {readonly value: PageResult; readonly watch: number};

/** New people and events, or the reason why the presence ended. */
export interface PagePresenceEvent {
  readonly presence:
    | {readonly error: {readonly code: PageErrorCode}}
    | {
      readonly events: readonly ReceivedEvent[];
      /** Null if the people did not change. */
      readonly people: readonly PresentPerson[] | null;
    };
}

/** A message that the application sends without a request. */
export type PageEvent = PageMotionEvent | PagePresenceEvent | PageWatchEvent;

/**
 * Accept a port and answer no request. A picture of a page then shows its text
 * for loading, and not its text for a missing connection.
 */
export function holdPort(port: MessagePort): void {
  const answer: ConnectionAnswer = {type: "ready"};
  port.postMessage(answer);
}

/** Refuse one port, so that its page does not wait for an answer. */
export function refusePort(port: MessagePort): void {
  const answer: ConnectionAnswer = {type: "refused"};
  port.postMessage(answer);
  port.close();
}
