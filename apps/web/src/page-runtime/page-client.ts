import {commentTarget} from "./comment-target.ts";
import {
  type ConnectionAnswer,
  maximumOpenRequests,
  type DocumentValue,
  type JsonValue,
  type MotionSample,
  type PageErrorCode,
  type PageEvent,
  type PageOperation,
  type PagePresenceEvent,
  type PageResponse,
  type PageResult,
  type PresentPerson,
  type PublishedText,
  type QueryOptions,
} from "./protocol.ts";

/*
 * The functions that a page finds in `window.artifactServer`. They run in the
 * untrusted page, so they hold no credential, and the other side of the port
 * checks every message again.
 */

const connectionTimeoutMilliseconds = 5_000;

interface ListOptions {
  readonly cursor?: string | null;
  readonly limit?: number;
}

/** The options of a query. The last page of a query has a null cursor. */
type PageQuery = Omit<QueryOptions, "cursor"> & {readonly cursor?: string | null};

interface ChangeOptions {
  readonly expectedRevision?: number;
}

type DocumentScope = "personal" | "shared";

/** Receives the first result of a watch, and one more after each change. */
type WatchCallback = (result: PageResult) => void;

/** Receives the people who have the page open, after each change. */
type PeopleCallback = (people: readonly PresentPerson[]) => void;

/** Receives one event of another open page. */
type EventCallback = (value: JsonValue, sender: {readonly visitorId: string}) => void;

/** Receives the people, or the events of one topic. */
type PresenceListener =
  | {readonly callback: PeopleCallback; readonly onError: WatchErrorCallback; readonly topic: null}
  | {readonly callback: EventCallback; readonly onError: WatchErrorCallback; readonly topic: string};

/** Receives the reason if the watch ends without a call of the page. */
type WatchErrorCallback = (error: PageDataError) => void;

/** The documents of one collection. */
interface Collection {
  readonly delete: (documentId: string, options?: ChangeOptions) => Promise<PageResult>;
  readonly get: (documentId: string) => Promise<PageResult>;
  readonly list: (options?: ListOptions) => Promise<PageResult>;
  readonly merge: (documentId: string, value: JsonValue, options?: ChangeOptions) => Promise<PageResult>;
  readonly query: (options?: PageQuery) => Promise<PageResult>;
  readonly set: (documentId: string, value: JsonValue, options?: ChangeOptions) => Promise<PageResult>;
  /** Watch the first page of a query. The returned function ends the watch. */
  readonly watch: (
    options: Omit<PageQuery, "cursor">,
    callback: WatchCallback,
    onError?: WatchErrorCallback,
  ) => () => void;
}

/** One file that the page offers to the person. */
interface OfferedFile {
  readonly content: Blob | string;
  readonly mediaType?: string;
  readonly name: string;
}

/** Receives each movement. Null means that the watch ended. */
type MotionCallback = (sample: MotionSample | null) => void;

/** A watch that the page can end. */
interface MotionWatch {
  readonly stop: () => Promise<PageResult>;
}

/** The functions that a page can call. */
export interface PageRuntime {
  /** The names of the capabilities that the page can use here. */
  readonly capabilities: () => Promise<PageResult>;
  readonly data: {
    readonly personal: (collection: string) => Collection;
    readonly shared: (collection: string) => Collection;
    readonly whoami: () => Promise<PageResult>;
  };
  readonly device: {
    readonly listen: (options?: {readonly language?: string}) => Promise<PageResult>;
    readonly recordAudio: (options?: {readonly maximumSeconds?: number}) => Promise<PageResult>;
    readonly request: (names: readonly string[]) => Promise<PageResult>;
    readonly takePhoto: () => Promise<PageResult>;
    readonly watchMotion: (callback: MotionCallback) => Promise<MotionWatch>;
  };
  readonly comments: {
    readonly open: (options?: CommentOptions) => Promise<PageResult>;
    readonly propose: (
      options: CommentOptions & {readonly body: string},
    ) => Promise<PageResult>;
  };
  readonly downloads: {
    readonly save: (file: OfferedFile) => Promise<PageResult>;
  };
  readonly files: {
    readonly delete: (fileId: string) => Promise<PageResult>;
    readonly list: (options?: ListOptions) => Promise<PageResult>;
    readonly upload: (file: Blob, options?: {readonly name?: string}) => Promise<PageResult>;
    /** The address of a file on the content host of the page. */
    readonly url: (fileId: string) => string;
  };
  readonly agent: {
    /** Review shows the text, and the person selects the agent and sends it. */
    readonly send: (message: {readonly text: string}) => Promise<PageResult>;
    /** Wait for the answer of the agent that the person selects. */
    readonly ask: (
      question: {
        /** A text for the page alone, such as the ID of a row. */
        readonly reference?: string;
        readonly schema?: DocumentValue;
        readonly text: string;
      },
      options?: {readonly signal?: AbortSignal},
    ) => Promise<PageResult>;
    readonly cancel: (questionId: string) => Promise<PageResult>;
    /** The questions of the person in this artifact, also from an earlier visit. */
    readonly questions: () => Promise<PageResult>;
  };
  readonly events: {
    /** Receive the events of a topic. The returned function ends it. */
    readonly on: (
      topic: string,
      callback: EventCallback,
      onError?: WatchErrorCallback,
    ) => () => void;
    readonly send: (topic: string, value: JsonValue) => Promise<PageResult>;
  };
  readonly interface: {
    readonly open: (panel: string) => Promise<PageResult>;
  };
  readonly presence: {
    readonly set: (state: DocumentValue) => Promise<PageResult>;
    /** Receive the people who have the page open. The returned function ends it. */
    readonly watch: (callback: PeopleCallback, onError?: WatchErrorCallback) => () => void;
  };
  readonly profile: {
    readonly find: (text: string) => Promise<PageResult>;
    readonly get: (visitorIds: readonly string[]) => Promise<PageResult>;
    readonly me: () => Promise<PageResult>;
  };
  readonly projectFiles: {
    readonly list: (artifactId: string) => Promise<PageResult>;
    readonly read: (
      artifactId: string,
      path: string,
      options?: {readonly offset?: number},
    ) => Promise<PageResult>;
  };
  readonly publish: {
    readonly save: (change: PublishedChange) => Promise<PageResult>;
  };
}

/** The files that the new version adds, changes, or does not keep. */
interface PublishedChange {
  readonly files: readonly PublishedText[];
  readonly remove?: readonly string[];
}

/** The place of a comment in the page. */
interface CommentOptions {
  readonly element?: Element | null;
}

declare global {
  interface Window {
    artifactServer?: PageRuntime;
  }
}

/** The failure of one request. A page reads the reason in `code`. */
class PageDataError extends Error {
  readonly code: PageErrorCode;

  constructor(code: PageErrorCode) {
    super(`The artifact data request failed: ${code}.`);
    this.name = "PageDataError";
    this.code = code;
  }
}

interface PendingRequest {
  readonly message: PageOperation;
  readonly reject: (error: PageDataError) => void;
  readonly resolve: (value: PageResult) => void;
}

type SendRequest = (message: PageOperation) => Promise<PageResult>;

/** The functions that use the port of a page. */
export interface PageConnection {
  /** Receive the presence until the returned function ends it. */
  readonly listen: (listener: PresenceListener) => () => void;
  /** Set the receiver of each movement that Review sends. */
  readonly receiveMotion: (callback: MotionCallback | null) => void;
  readonly send: SendRequest;
  readonly watch: (
    request: Omit<WatchOperation, "operation" | "watch">,
    receiver: WatchReceiver,
  ) => () => void;
}

type WatchOperation = Extract<PageOperation, {operation: "watch"}>;

interface WatchReceiver {
  readonly callback: WatchCallback;
  readonly onError: WatchErrorCallback;
}

/**
 * Offer one port and return the functions that use it. Without an offer, each
 * request fails with `unavailable`. Requests wait for the connection, and at
 * most 32 of them are open at a time.
 */
export function openConnection(
  offer: ((port: MessagePort) => void) | null,
): PageConnection {
  const waiting: PendingRequest[] = [];
  const open = new Map<number, PendingRequest>();
  const watches = new Map<number, WatchReceiver>();
  const listeners = new Set<PresenceListener>();
  /** The people of the last event, for a listener that starts later. */
  let people: readonly PresentPerson[] | null = null;
  let lastWatch = 0;
  let motionCallback: MotionCallback | null = null;
  let port: MessagePort | null = null;
  let unavailable = false;
  let lastId = 0;

  const sendWaiting = (): void => {
    if (port === null) return;
    for (const request of waiting.splice(0, maximumOpenRequests - open.size)) {
      lastId += 1;
      open.set(lastId, request);
      port.postMessage({...request.message, id: lastId});
    }
  };

  const becomeUnavailable = (): void => {
    unavailable = true;
    for (const request of waiting.splice(0)) request.reject(new PageDataError("unavailable"));
  };

  const endWatch = (watch: number, error: PageDataError): void => {
    const receiver = watches.get(watch);
    watches.delete(watch);
    receiver?.onError(error);
  };

  const endListener = (listener: PresenceListener): boolean => {
    const ended = listeners.delete(listener);
    if (listeners.size === 0) people = null;
    return ended;
  };

  const receivePresence = ({presence}: PagePresenceEvent): void => {
    // A callback can add a listener, and this event is not for it.
    const current = [...listeners];
    if ("error" in presence) {
      const error = new PageDataError(presence.error.code);
      for (const listener of current) {
        if (endListener(listener)) listener.onError(error);
      }
      return;
    }
    if (presence.people !== null && current.length > 0) people = presence.people;
    for (const listener of current) {
      if (listener.topic === null) {
        if (presence.people !== null) listener.callback(presence.people);
      } else {
        for (const {topic, value, visitorId} of presence.events) {
          if (topic === listener.topic) listener.callback(value, {visitorId});
        }
      }
    }
  };

  const receive = (response: PageEvent | PageResponse): void => {
    if ("presence" in response) {
      receivePresence(response);
      return;
    }
    if ("motion" in response) {
      motionCallback?.(response.motion);
      return;
    }
    if ("watch" in response) {
      if ("error" in response) {
        endWatch(response.watch, new PageDataError(response.error.code));
      } else {
        watches.get(response.watch)?.callback(response.value);
      }
      return;
    }
    const request = open.get(response.id);
    if (request === undefined) return;
    open.delete(response.id);
    if (response.ok) request.resolve(response.value);
    else request.reject(new PageDataError(response.error.code));
    sendWaiting();
  };

  if (offer === null) {
    becomeUnavailable();
  } else {
    const {port1, port2} = new MessageChannel();
    const timeout = window.setTimeout(() => {
      port1.close();
      becomeUnavailable();
    }, connectionTimeoutMilliseconds);
    port1.addEventListener("message", ({data}: MessageEvent<ConnectionAnswer>) => {
      window.clearTimeout(timeout);
      if (data.type !== "ready") {
        port1.close();
        becomeUnavailable();
        return;
      }
      port1.addEventListener("message", (event: MessageEvent<PageEvent | PageResponse>) => receive(event.data));
      port = port1;
      sendWaiting();
    }, {once: true});
    port1.start();
    offer(port2);
  }

  const send: SendRequest = async (message) => {
    let snapshot: PageOperation;
    try {
      // The page can change its value while the request waits.
      snapshot = JSON.parse(JSON.stringify(message));
      // JSON has no form for a file, and a page cannot change a `Blob`.
      if (message.operation === "downloads.save" || message.operation === "files.upload") {
        const plain: typeof message = JSON.parse(JSON.stringify(message));
        snapshot = {...plain, content: message.content};
      }
    } catch {
      throw new PageDataError("invalid_request");
    }
    if (unavailable) throw new PageDataError("unavailable");
    return new Promise((resolve, reject) => {
      waiting.push({message: snapshot, reject, resolve});
      sendWaiting();
    });
  };
  return {
    listen: (listener) => {
      listeners.add(listener);
      if (listener.topic === null && people !== null) {
        const known = people;
        queueMicrotask(() => {
          if (listeners.has(listener)) listener.callback(known);
        });
      }
      void send({operation: "presence.start", topic: listener.topic ?? undefined}).catch(
        (error: PageDataError) => {
          if (endListener(listener)) listener.onError(error);
        },
      );
      return () => {
        if (endListener(listener) && listeners.size === 0) {
          void send({operation: "presence.stop"}).catch(() => null);
        }
      };
    },
    receiveMotion: (callback) => {
      motionCallback = callback;
    },
    send,
    watch: (request, receiver) => {
      lastWatch += 1;
      const watch = lastWatch;
      watches.set(watch, receiver);
      void send({...request, operation: "watch", watch}).then(
        (value) => watches.get(watch)?.callback(value),
        (error: PageDataError) => endWatch(watch, error),
      );
      return () => {
        // Without a connection there is nothing left to end.
        if (watches.delete(watch)) void send({operation: "unwatch", watch}).catch(() => null);
      };
    },
  };
}

/** A comment without an element belongs to the version and not to one place. */
function targetOf(element: Element | null | undefined) {
  if (element === undefined || element === null) return undefined;
  const target = element instanceof Element ? commentTarget(element) : null;
  if (target === null) throw new PageDataError("invalid_request");
  return target;
}

/** Create the function that asks an agent and that a signal can cancel. */
function askWith(send: SendRequest): PageRuntime["agent"]["ask"] {
  let lastQuestion = 0;
  return async ({reference, schema, text}, {signal} = {}) => {
    signal?.throwIfAborted();
    lastQuestion += 1;
    const question = lastQuestion;
    const answer = send({operation: "agent.ask", question, reference, schema, text});
    if (signal === undefined) return answer;
    return new Promise((resolve, reject) => {
      const cancel = (): void => {
        reject(signal.reason);
        void send({operation: "agent.cancel", question}).catch(() => null);
      };
      signal.addEventListener("abort", cancel, {once: true});
      void answer.then(resolve, reject).finally(() => {
        signal.removeEventListener("abort", cancel);
      });
    });
  };
}

/** Create the functions of a page for one connection. */
export function createRuntime(
  {listen, receiveMotion, send, watch}: PageConnection,
  fileUrl: (fileId: string) => string,
): PageRuntime {
  const collectionOf = (scope: DocumentScope) => (collection: string): Collection => {
    const target = {collection, scope};
    const documents: Collection = {
      delete: (documentId, {expectedRevision} = {}) =>
        send({...target, documentId, expectedRevision, operation: "delete"}),
      get: (documentId) => send({...target, documentId, operation: "get"}),
      // The last page has a null cursor. Without a cursor, a list starts again.
      list: ({cursor, limit} = {}) =>
        send({...target, cursor: cursor ?? undefined, limit, operation: "list"}),
      merge: (documentId, value, {expectedRevision} = {}) =>
        send({...target, documentId, expectedRevision, operation: "merge", value}),
      query: ({cursor, limit, orderBy, where} = {}) =>
        send({
          ...target,
          cursor: cursor ?? undefined,
          limit,
          operation: "query",
          orderBy,
          where,
        }),
      set: (documentId, value, {expectedRevision} = {}) =>
        send({...target, documentId, expectedRevision, operation: "set", value}),
      watch: ({limit, orderBy, where}, callback, onError = reportError) =>
        watch({...target, limit, orderBy, where}, {callback, onError}),
    };
    return Object.freeze(documents);
  };
  return Object.freeze({
    capabilities: () => send({operation: "capabilities"}),
    data: Object.freeze({
      personal: collectionOf("personal"),
      shared: collectionOf("shared"),
      whoami: () => send({operation: "whoami"}),
    }),
    device: Object.freeze({
      listen: ({language}: {readonly language?: string} = {}) =>
        send({language, operation: "device.listen"}),
      recordAudio: ({maximumSeconds}: {readonly maximumSeconds?: number} = {}) =>
        send({maximumSeconds, operation: "device.recordAudio"}),
      request: (names: readonly string[]) => send({names, operation: "device.request"}),
      takePhoto: () => send({operation: "device.takePhoto"}),
      watchMotion: async (callback: MotionCallback) => {
        await send({operation: "device.watchMotion"});
        receiveMotion(callback);
        return Object.freeze({
          stop: () => send({operation: "device.unwatchMotion"}),
        });
      },
    }),
    comments: Object.freeze({
      open: async ({element}: CommentOptions = {}) =>
        send({operation: "comments.open", target: targetOf(element)}),
      propose: async ({body, element}: CommentOptions & {readonly body: string}) =>
        send({body, operation: "comments.propose", target: targetOf(element)}),
    }),
    downloads: Object.freeze({
      save: async ({content, mediaType, name}: OfferedFile) => {
        const file = content instanceof Blob
          ? content
          : new Blob([content], {type: "text/plain"});
        return send({
          content: file,
          mediaType: mediaType ?? file.type,
          name,
          operation: "downloads.save",
        });
      },
    }),
    files: Object.freeze({
      delete: (fileId: string) => send({fileId, operation: "files.delete"}),
      list: ({cursor, limit}: ListOptions = {}) =>
        send({cursor: cursor ?? undefined, limit, operation: "files.list"}),
      upload: async (file: Blob, {name}: {readonly name?: string} = {}) => {
        if (!(file instanceof Blob)) throw new PageDataError("invalid_request");
        return send({
          content: file,
          mediaType: file.type,
          name: name ?? (file instanceof File ? file.name : ""),
          operation: "files.upload",
        });
      },
      url: fileUrl,
    }),
    agent: Object.freeze({
      ask: askWith(send),
      cancel: async (questionId: string) =>
        send({operation: "agent.cancel", question: questionId}),
      questions: () => send({operation: "agent.questions"}),
      send: async ({text}: {readonly text: string}) => send({operation: "agent.send", text}),
    }),
    events: Object.freeze({
      on: (topic: string, callback: EventCallback, onError: WatchErrorCallback = reportError) =>
        listen({callback, onError, topic}),
      send: (topic: string, value: JsonValue) =>
        send({operation: "events.send", topic, value}),
    }),
    interface: Object.freeze({
      open: (panel: string) => send({operation: "interface.open", panel}),
    }),
    presence: Object.freeze({
      set: (state: DocumentValue) => send({operation: "presence.set", state}),
      watch: (callback: PeopleCallback, onError: WatchErrorCallback = reportError) =>
        listen({callback, onError, topic: null}),
    }),
    profile: Object.freeze({
      find: (text: string) => send({operation: "profile.find", text}),
      get: (visitorIds: readonly string[]) => send({operation: "profile.get", visitorIds}),
      me: () => send({operation: "profile.me"}),
    }),
    projectFiles: Object.freeze({
      list: (artifactId: string) => send({artifactId, operation: "projectFiles.list"}),
      read: (
        artifactId: string,
        path: string,
        {offset}: {readonly offset?: number} = {},
      ) => send({artifactId, offset, operation: "projectFiles.read", path}),
    }),
    publish: Object.freeze({
      save: async ({files, remove}: PublishedChange) =>
        send({files, operation: "publish.save", remove}),
    }),
  });
}
