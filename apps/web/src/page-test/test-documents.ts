import {
  mergeDocumentValue,
  parseDocumentValue,
} from "../../../../src/application/document-input.js";
import {
  type DocumentQuery,
  documentOrderDirections,
  selectDocuments,
} from "../../../../src/application/document-query.js";
import {collectionPermissions} from "../../../../src/application/data-access.js";
import {
  type CollectionPermissions,
  defaultDocumentLimits,
  documentReach,
  type DocumentReach,
} from "../../../../src/core/artifact-data.js";
import {type PageRequest, PageRequestRefused} from "../page-runtime/connection.ts";
import type {DocumentValue, PageDocument, PageResult} from "../page-runtime/protocol.ts";
import type {PageChanges} from "../page-runtime/watches.ts";
import {runRule} from "./rules.ts";
import type {SeededDocument, TestSettings} from "./settings.ts";

type Scope = "personal" | "shared";

/** One request that reads or changes documents. */
export type DocumentRequest = Exclude<
  Extract<PageRequest, {collection: string}>,
  {operation: "watch"}
>;

type WriteRequest = Extract<DocumentRequest, {operation: "merge" | "set"}>;
type DeleteRequest = Extract<DocumentRequest, {operation: "delete"}>;

/** A change that another person makes during a test. */
export interface ForeignChange {
  readonly collection: string;
  readonly id: string;
  /** Null deletes the document. */
  readonly value: DocumentValue | null;
}

interface StoredDocument extends PageDocument {
  readonly scope: Scope;
}

const stateSchemaVersion = 1;
const storageKey = "artifact-server-page-test";
const defaultPageSize = 100;
const maximumPageSize = 200;
const maximumPageBytes = 1024 * 1024;

interface StoredState {
  readonly documents: readonly StoredDocument[];
  readonly revision: number;
  /** The documents of the settings. Other settings start a new test. */
  readonly seed: string;
  readonly version: typeof stateSchemaVersion;
}

/**
 * The documents of one test. They follow the access levels, the revisions, and
 * the query rules of the server, and they stay after a reload of the page.
 */
export class TestDocuments {
  readonly #changedAt = new Map<string, {readonly collection: string; readonly scope: Scope; revision: number}>();
  readonly #documents = new Map<string, StoredDocument>();
  #revision = 0;
  readonly #seed: string;
  readonly #settings: TestSettings;
  readonly #storage: Storage | null;
  readonly #waiting = new Set<() => void>();

  constructor(settings: TestSettings, storage: Storage | null) {
    this.#settings = settings;
    this.#storage = storage;
    this.#seed = JSON.stringify([settings.documents, settings.visitor.visitorId]);
    const kept = this.#readState();
    if (kept === null) {
      for (const document of settings.documents) this.#addSeed(document);
      return;
    }
    this.#revision = kept.revision;
    for (const document of kept.documents) this.#documents.set(keyOf(document), document);
  }

  /** Every document of the test, also those that the visitor cannot read. */
  get all(): readonly StoredDocument[] {
    return structuredClone([...this.#documents.values()]);
  }

  perform(request: DocumentRequest): PageResult {
    const permissions = this.#permissions(request);
    switch (request.operation) {
      case "delete": return this.#delete(request, permissions);
      case "get": return this.#get(request, permissions);
      case "list": return this.#list(request);
      case "query": return this.query(request);
      default: return this.#write(request, permissions);
    }
  }

  /** Return one page of the documents that match a query. */
  query({cursor, orderBy, where = [], ...area}: DocumentQueryRequest): DocumentPage {
    return this.#select(area, {
      orderBy: orderBy === undefined ? null : {
        direction: orderBy.direction ?? documentOrderDirections.asc,
        field: orderBy.field,
      },
      where,
    }, {cursor: cursor ?? null, startAfter: ""});
  }

  /** Change a shared document as another person, without the access levels. */
  changeAs(author: string, {collection, id, value}: ForeignChange): void {
    const key = keyOf({collection, id, scope: "shared"});
    if (value === null) {
      this.#documents.delete(key);
      this.#record({collection, scope: "shared"});
      return;
    }
    this.#store({author, collection, id, scope: "shared", value});
  }

  /** Wait for a change after a revision, as the server does. */
  async readChanges(after: number | null, signal: AbortSignal): Promise<PageChanges> {
    if (after !== null && after >= this.#revision) await this.#nextChange(signal);
    const collections = after === null
      ? []
      : [...this.#changedAt.values()]
        .filter(({revision}) => revision > after)
        .map(({collection, scope}) => ({collection, scope}));
    return {collections, revision: this.#revision};
  }

  /** Forget the documents, so that the next page starts with the settings. */
  reset(): void {
    this.#storage?.removeItem(storageKey);
  }

  #permissions({collection, scope}: {
    readonly collection: string;
    readonly scope: Scope;
  }): CollectionPermissions {
    const {declaration, visitor: {role}} = this.#settings;
    if (role === "public" && scope === "personal") {
      throw new PageRequestRefused("access_denied");
    }
    return collectionPermissions({collection, scope}, role, declaration);
  }

  /** The cursor of a list is the ID of the last document. */
  #list({cursor, ...area}: Extract<DocumentRequest, {operation: "list"}>): DocumentPage {
    const {documents, nextCursor} = this.#select(
      area,
      {orderBy: null, where: []},
      {cursor: null, startAfter: cursor ?? ""},
    );
    return {documents, nextCursor: nextCursor === null ? null : documents.at(-1)?.id ?? null};
  }

  #select(
    {collection, limit = defaultPageSize, scope}: Pick<
      DocumentQueryRequest,
      "collection" | "limit" | "scope"
    >,
    query: DocumentQuery,
    {cursor, startAfter}: {readonly cursor: string | null; readonly startAfter: string},
  ): DocumentPage {
    requireRead(this.#permissions({collection, scope}));
    if (limit > maximumPageSize) throw new PageRequestRefused("invalid_request");
    const selection = runRule(selectDocuments(
      {artifactId: "test", collection, scope},
      query,
      {cursor, limit, maximumBytes: maximumPageBytes},
    ));
    for (const document of this.#documents.values()) {
      if (
        document.collection === collection && document.scope === scope &&
        document.id > startAfter
      ) {
        selection.offer(document);
      }
    }
    const {documents, nextCursor} = selection.page();
    return {documents: documents.map(visibleFields), nextCursor};
  }

  #get(
    {collection, documentId, scope}: Extract<DocumentRequest, {operation: "get"}>,
    permissions: CollectionPermissions,
  ): PageResult {
    requireRead(permissions);
    const stored = this.#documents.get(keyOf({collection, id: documentId, scope}));
    if (stored !== undefined) return visibleFields(stored);
    throw new PageRequestRefused(permissions.declared ? "not_found" : "not_declared");
  }

  #write(
    {collection, documentId, expectedRevision, operation, scope, value}: WriteRequest,
    {declared, write}: CollectionPermissions,
  ): PageResult {
    if (!declared) throw new PageRequestRefused("not_declared");
    const parsed = runRule(parseDocumentValue(value));
    const stored = this.#documents.get(keyOf({collection, id: documentId, scope}));
    this.#requireReach(write, stored);
    requireRevision(expectedRevision, stored);
    const next = operation === "merge"
      ? mergeDocumentValue(stored?.value ?? {}, parsed)
      : parsed;
    const {id, revision, updatedAt} = this.#store({
      author: this.#settings.visitor.visitorId,
      collection,
      id: documentId,
      scope,
      value: next,
    });
    return {collection, id, revision, updatedAt};
  }

  #delete(
    {collection, documentId, expectedRevision, scope}: DeleteRequest,
    permissions: CollectionPermissions,
  ): PageResult {
    if (!permissions.declared && permissions.delete === documentReach.none) {
      throw new PageRequestRefused("not_declared");
    }
    const key = keyOf({collection, id: documentId, scope});
    const stored = this.#documents.get(key);
    this.#requireReach(permissions.delete, stored);
    if (stored === undefined) return {existed: false};
    requireRevision(expectedRevision, stored);
    this.#documents.delete(key);
    this.#record({collection, scope});
    return {existed: true};
  }

  #requireReach(reach: DocumentReach, stored: StoredDocument | undefined): void {
    const isOwn = stored === undefined ||
      stored.author === this.#settings.visitor.visitorId;
    if (reach === documentReach.any || (reach === documentReach.own && isOwn)) return;
    throw new PageRequestRefused("access_denied");
  }

  #addSeed({author, collection, id, scope, value}: SeededDocument): void {
    const {visitorId} = this.#settings.visitor;
    this.#store({
      author: scope === "personal" ? visitorId : author ?? visitorId,
      collection,
      id,
      scope,
      value,
    });
  }

  /** Store one value. The first author of a document stays its author. */
  #store({author, collection, id, scope, value}: Pick<
    StoredDocument,
    "author" | "collection" | "id" | "scope" | "value"
  >): StoredDocument {
    const size = new TextEncoder().encode(JSON.stringify(value)).byteLength;
    if (size > defaultDocumentLimits.documentBytes) throw new PageRequestRefused("too_large");
    const key = keyOf({collection, id, scope});
    const stored = this.#documents.get(key);
    const updatedAt = new Date().toISOString();
    const document: StoredDocument = {
      author: stored?.author ?? author,
      collection,
      createdAt: stored?.createdAt ?? updatedAt,
      id,
      revision: this.#revision + 1,
      scope,
      updatedAt,
      value,
    };
    this.#documents.set(key, document);
    this.#record({collection, scope});
    return document;
  }

  /** Give the change a revision, keep the state, and tell each waiting watch. */
  #record({collection, scope}: {readonly collection: string; readonly scope: Scope}): void {
    this.#revision += 1;
    this.#changedAt.set(`${scope} ${collection}`, {collection, revision: this.#revision, scope});
    const state: StoredState = {
      documents: [...this.#documents.values()],
      revision: this.#revision,
      seed: this.#seed,
      version: stateSchemaVersion,
    };
    try {
      this.#storage?.setItem(storageKey, JSON.stringify(state));
    } catch {
      console.warn(
        "Page test: the browser has no space for the documents, so they do not stay after a reload.",
      );
    }
    for (const wake of this.#waiting) wake();
  }

  #nextChange(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const wake = (): void => {
        this.#waiting.delete(wake);
        resolve();
      };
      this.#waiting.add(wake);
      signal.addEventListener("abort", () => {
        this.#waiting.delete(wake);
        reject(new PageRequestRefused("failed"));
      }, {once: true});
    });
  }

  #readState(): StoredState | null {
    const text = this.#storage?.getItem(storageKey) ?? null;
    if (text === null) return null;
    // Only this class writes under its key.
    const state: StoredState = JSON.parse(text);
    return state.version === stateSchemaVersion && state.seed === this.#seed ? state : null;
  }
}

type DocumentQueryRequest = Omit<
  Extract<DocumentRequest, {operation: "query"}>,
  "id" | "operation"
>;

interface DocumentPage {
  readonly documents: readonly PageDocument[];
  readonly nextCursor: string | null;
}

function keyOf({collection, id, scope}: Pick<StoredDocument, "collection" | "id" | "scope">): string {
  return `${scope} ${collection} ${id}`;
}

function requireRead({declared, read}: CollectionPermissions): void {
  if (!read) throw new PageRequestRefused(declared ? "access_denied" : "not_declared");
}

function requireRevision(
  expected: number | undefined,
  stored: StoredDocument | undefined,
): void {
  if (expected === undefined || expected === (stored?.revision ?? 0)) return;
  throw new PageRequestRefused("conflict");
}

function visibleFields(
  {author, collection, createdAt, id, revision, updatedAt, value}: PageDocument,
): PageDocument {
  return {author, collection, createdAt, id, revision, updatedAt, value};
}
