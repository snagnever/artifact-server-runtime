import {
  forwardRef,
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {Popover} from "@base-ui/react/popover";
import {CheckIcon, EllipsisIcon, FunnelIcon, XIcon} from "lucide-react";
import {Icon} from "@/components/icon";

import {
  api,
  type AgentPresence,
  type CommentThread,
} from "@/api/client";
import {useCommentPoll} from "@/components/comments/comment-poll";
import {CommentText} from "@/components/comments/comment-text";
import {bundleOfThreads} from "@/components/dispatch/dispatch-bundle";
import {
  dispatchIsCancelable,
  DispatchReceipt,
} from "@/components/dispatch/dispatch-state";
import {useDispatchUndo} from "@/components/dispatch/dispatch-toast";
import {PresenceAvatar} from "@/components/dispatch/presence-avatar";
import {SendToAgentControl} from "@/components/dispatch/send-to-agent-dialog";
import {useAgentDestination} from "@/components/dispatch/use-agent-destination";
import {currentLocale, formatNumber, plural, t} from "@/language/language";
import {Text} from "@/language/text";
import {errorText, formatTimestamp} from "@/lib/presentation";
import {reviewAnchorSchema} from "@/review-frame/protocol";

import {ReviewReply} from "./review-reply.tsx";
import {ReviewDraftComposer} from "./review-draft-composer.tsx";
import {SelectionComposer, selectionExcerpt, type SelectionEditor} from "./review-selection.tsx";
import {useCommentListMotion, useRoomForNotice} from "./use-comment-list-motion.ts";
import {useCommentViewport} from "./use-comment-viewport.ts";
import type {ReviewCommentSession} from "./use-review-comments.ts";
import {useSentComments} from "./use-sent-comments.ts";

function agentPresenceSummary(agents: readonly AgentPresence[] | null): string {
  if (agents === null) return t("Checking presence…");
  const connectedCount = agents.filter((agent) => agent.connected).length;
  const offlineCount = agents.length - connectedCount;
  if (offlineCount === 0) {
    return connectedCount === 0 ? t("No agents connected") : t("{count} connected", {count: formatNumber(connectedCount)});
  }
  return t("{connected} connected · {offline} offline", {
    connected: formatNumber(connectedCount),
    offline: formatNumber(offlineCount),
  });
}

/** The ⋯ menu of one comment. Send all, above the list, is the usual way. */
function CommentOptions({children}: {readonly children: ReactNode}) {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={t("Comment options")} className="as-icon-button as-comment-options">
        <Icon icon={EllipsisIcon} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" className="as-focus-options" sideOffset={6}>
          <Popover.Popup aria-label={t("Comment options")} className="as-comment-options__popup">
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

type CommentView = "all" | "open" | "resolved" | "sent";

export interface ReviewCommentsInspectorHandle {
  readonly reload: () => Promise<void>;
  readonly compose: () => void;
}

/** The same discussion appears in the desktop inspector and the mobile sheet. */
export const ReviewCommentsInspector = forwardRef<ReviewCommentsInspectorHandle, {
  readonly canDeleteAny: boolean;
  readonly canDispatch: boolean;
  readonly editor: SelectionEditor;
  /** The card over the page has the editor, so the list shows none. */
  readonly editorElsewhere?: boolean;
  readonly canComment: boolean;
  readonly principalId: string;
  readonly session: ReviewCommentSession;
  readonly versionId: string | null;
}>(function ReviewCommentsInspector({
  canDeleteAny,
  canDispatch,
  canComment,
  editor,
  editorElsewhere = false,
  principalId,
  session,
  versionId,
}, ref) {
  const unanchored = new Set(session.unanchoredIds);
  const numbering = useMemo(() => new Map(
    session.annotations.map(({threadId}, index) => [threadId, index + 1]),
  ), [session.annotations]);
  const [agents, setAgents] = useState<readonly AgentPresence[] | null>(null);
  const [agentError, setAgentError] = useState<Error | null>(null);
  const destination = useAgentDestination(agents ?? [], principalId, session.projectId, agents !== null);
  const presenceRequest = useRef(0);
  const [view, setView] = useState<CommentView>("open");
  const {
    error: sentError,
    load: loadSent,
    loading: sentLoading,
    receipts,
    replies: sentReplies,
    threads: sentThreads,
  } = useSentComments(session, versionId, view === "sent");
  const selectedCard = useRef<HTMLElement>(null);
  const commentsRoot = useRef<HTMLDivElement>(null);
  useCommentViewport(commentsRoot);
  const filter = useRef<HTMLSelectElement>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [resolved, setResolved] = useState<CommentThread | null>(null);
  const focusFrame = useRef(0);
  /** The last comment that changed its state, for the focus after the change. */
  const [changed, setChanged] = useState<{
    readonly neighbor: string | undefined;
    readonly origin: Element | null;
    readonly thread: string;
  } | null>(null);

  const loadAgents = useCallback(async (): Promise<void> => {
    const request = ++presenceRequest.current;
    try {
      const listed = await api.agentPresence();
      if (presenceRequest.current !== request) return;
      setAgents(listed);
      setAgentError(null);
    } catch (caught) {
      if (presenceRequest.current !== request) return;
      setAgentError(caught instanceof Error ? caught : new Error(t("Agent presence failed.")));
    }
  }, []);

  const reloadDispatchSurface = useCallback(async (): Promise<void> => {
    await Promise.all([session.reload(), loadSent(), loadAgents()]);
  }, [loadAgents, loadSent, session.reload]);
  useImperativeHandle(ref, () => ({
    compose: () => {
      const root = commentsRoot.current;
      const input = root?.querySelector("div[data-new-thread-composer] textarea");
      if (input instanceof HTMLTextAreaElement) input.focus();
      else root?.querySelector<HTMLButtonElement>(".as-comments__start")?.click();
    },
    reload: reloadDispatchSurface,
  }), [reloadDispatchSurface]);
  useEffect(() => {
    void loadAgents();
    return () => { presenceRequest.current += 1; };
  }, [loadAgents]);
  useCommentPoll(loadAgents, session.projectId !== "");

  const openThreads = session.threads.filter((thread) => thread.state === "open");
  const showSent = () => {
    setView("sent");
    setResolved(null);
    filter.current?.focus();
  };
  const dispatchUndo = useDispatchUndo({
    busy: destination.busy,
    canCancel: canDispatch,
    canRetry: (ids) => {
      if (!canDispatch || session.loadError !== null || agentError !== null) return false;
      const open = new Set(openThreads.map(({id}) => id));
      return ids.every((id) => open.has(id));
    },
    onSent: () => setResolved(null),
    projectId: session.projectId,
    receipts,
    refresh: reloadDispatchSurface,
    showSent,
  });
  const returned = openThreads.filter(({id}) => {
    const state = receipts.get(id)?.state;
    return state === "canceled" || state === "failed";
  });
  const resolvedThreads = session.threads.filter((thread) => thread.state === "resolved");
  const visibleThreads = view === "sent"
    ? sentThreads
    : view === "all"
      ? [...openThreads, ...resolvedThreads]
      : view === "open"
        ? openThreads
        : resolvedThreads;
  const conversation = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const listed = useCommentListMotion(list, visibleThreads, view);
  const visibleReplies = view === "sent" ? sentReplies : session.repliesByThread;
  const loadingVisible = view === "sent" ? sentLoading : session.loading;
  const visibleError = view === "sent" ? sentError : session.loadError;
  // Before the first send, Sent is an empty choice.
  const showsSent = view === "sent" || sentThreads.length > 0 || sentError !== null;
  const now = Date.now();
  const hasDestination = destination.connected.length > 0;
  const canSend = canDispatch && !dispatchUndo.pending && agentError === null && session.loadError === null;

  const showSelected = useEffectEvent((threadId: string): void => {
    const selectedState = session.threads.find(({id}) => id === threadId)?.state;
    setView((previous) => previous === "all" || selectedState === "resolved" ? "all" : "open");
  });
  useEffect(() => {
    if (session.selectedThreadId === null) return undefined;
    showSelected(session.selectedThreadId);
    const frame = window.requestAnimationFrame(() => {
      selectedCard.current?.scrollIntoView({block: "nearest"});
    });
    return () => window.cancelAnimationFrame(frame);
  }, [session.selectedThreadId, session.selectionRequest]);

  const undoAvailable = resolved !== null && canComment && view !== "sent" &&
    session.threads.some((item) => item.id === resolved.id && item.state === "resolved" &&
      item.updatedAt === resolved.updatedAt);
  useRoomForNotice(conversation, undoAvailable);

  const changeState = async (thread: CommentThread, undo = false): Promise<void> => {
    if (changing !== null) return;
    // A new change replaces the focus of the last one.
    window.cancelAnimationFrame(focusFrame.current);
    const origin = document.activeElement;
    const index = visibleThreads.findIndex(({id}) => id === thread.id);
    const neighbor = visibleThreads[index + 1] ?? visibleThreads[index - 1];
    setChanging(thread.id);
    const updated = await session.changeState(thread);
    setChanging(null);
    if (updated === null) return;
    setResolved(updated.state === "resolved" ? updated : null);
    if (undo) session.selectThread(updated.id);
    setChanged({neighbor: neighbor?.id, origin, thread: updated.id});
  };

  // The effect runs after the list has the change. A frame alone can come before it.
  useLayoutEffect(() => {
    if (changed === null) return undefined;
    focusFrame.current = window.requestAnimationFrame(() => {
      // Preserve focus if the user moved elsewhere while saving.
      if (document.activeElement !== document.body && document.activeElement !== changed.origin) return;
      const cards = Array.from(commentsRoot.current?.querySelectorAll<HTMLElement>("li:not([data-leaving]) > article") ?? []);
      const card = cards.find((item) => item.dataset["thread"] === changed.thread)
        ?? cards.find((item) => item.dataset["thread"] === changed.neighbor);
      (card ?? filter.current)?.focus();
    });
    return () => window.cancelAnimationFrame(focusFrame.current);
  }, [changed]);

  return (
    <div className="as-comments" ref={commentsRoot}>
      {dispatchUndo.element}
      <div className="as-comments__tools">
        <label className="as-comment-filter">
          <Icon icon={FunnelIcon} size={16} />
          <select
            aria-label={t("Comment filter")}
            ref={filter}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "open" || value === "all" || value === "resolved" || value === "sent") {
                setResolved(null);
                setView(value);
              }
            }}
            value={view}
          >
            <option value="open">{t("Open ({count})", {count: openThreads.length})}</option>
            <option value="all">
              {showsSent
                ? t("All unsent ({count})", {count: session.threads.length})
                : t("All ({count})", {count: session.threads.length})}
            </option>
            <option value="resolved">{t("Resolved ({count})", {count: resolvedThreads.length})}</option>
            {showsSent ? <option value="sent">{t("Sent ({count})", {count: sentThreads.length})}</option> : null}
          </select>
        </label>
        {agents === null && agentError === null ? (
          <span className="as-comments__checking" role="status">{t("Checking agents…")}</span>
        ) : null}
      </div>
      {agents === null || agents.length === 0 ? null : (
        <div className="as-comments__agents">
          <span>{agentPresenceSummary(agents)}</span>
          <div aria-label={t("Agent presence")} role="group">
            {agents.map((agent) => (
              <PresenceAvatar agent={agent} directory={destination.directory(agent)} key={agent.id} now={now} />
            ))}
          </div>
        </div>
      )}
      {canDispatch && !hasDestination && destination.disconnectedName !== null ? (
        <p className="as-comments__read-only" role="status">{t("{agent} disconnected — pick another", {agent: destination.disconnectedName})}</p>
      ) : null}
      {agentError === null ? null : (
        <p className="as-comments__error" role="alert">
          {errorText(agentError)} <button onClick={() => void loadAgents()} type="button">{t("Retry connection")}</button>
        </p>
      )}
      {canSend && hasDestination && (view === "open" || view === "all") ? (
        <div className="as-comments__send-all">
          <SendToAgentControl
            destination={destination}
            buttonSize="xs"
            buttonVariant="default"
            feedback={dispatchUndo.feedback}
            label={t("Send all open ({count})…", {count: openThreads.length})}
            onRefresh={reloadDispatchSurface}
            oneAgentLabel={(name) => t("Send all open ({count}) to {name}", {count: openThreads.length, name})}
            openCount={openThreads.length}
            projectId={session.projectId}
            resolveBundle={() => Promise.resolve(bundleOfThreads(openThreads))}
          />
        </div>
      ) : null}
      {canComment ? null : (
        <p className="as-comments__read-only">
          {t("Comments are read-only for this account or archived project.")}
        </p>
      )}
      {undoAvailable ? (
        <div className="as-resolution">
          <span role="status">{t("Comment resolved")}</span>
          <button
            className="as-button"
            disabled={changing !== null}
            onClick={() => void changeState(resolved, true)}
            type="button"
          >
            {changing === resolved.id ? t("Reopening…") : t("Undo")}
          </button>
          <button
            aria-label={t("Dismiss resolution")}
            className="as-icon-button"
            onClick={() => {
              setResolved(null);
              filter.current?.focus();
            }}
            type="button"
          >
            <Icon icon={XIcon} size={14} />
          </button>
        </div>
      ) : null}
      {session.error === null ? null : (
        <p className="as-comments__error" role="alert">
          {errorText(session.error)} <button onClick={() => void session.reload()} type="button">{t("Refresh comments")}</button>
        </p>
      )}
      {visibleError === null ? null : (
        <p className="as-comments__error" role="alert">
          {visibleThreads.length === 0 ? t("Couldn’t load comments.") : t("Showing previously loaded comments.")}
          {" "}{errorText(visibleError)}{" "}
          <button
            disabled={loadingVisible}
            onClick={() => void (view === "sent" ? loadSent() : session.reload())}
            type="button"
          >
            {loadingVisible ? t("Retrying…") : view === "sent" ? t("Retry sent") : t("Retry comments")}
          </button>
        </p>
      )}
      <div className="as-comments__conversation" ref={conversation}>
        {editor.notice === null ? null : <p className="as-inspector-empty" role="status">{editor.notice}</p>}
        {view === "sent" && sentThreads.length > 0 ? (
          <p className="as-comments__read-only">{t("Sent comments stay out of Open while held for delivery.")}</p>
        ) : null}
        {view === "sent" && returned.length > 0 ? (
          <div className="as-comments__read-only">
            {plural(returned.length, "{count} comment returned to Open.", "{count} comments returned to Open.")}
            <button
              className="as-button"
              onClick={() => {
                setView("open");
                filter.current?.focus();
              }}
              type="button"
            >
              {t("View open")}
            </button>
          </div>
        ) : null}
        {visibleError === null && loadingVisible && visibleThreads.length === 0 ? (
          <p className="as-inspector-empty">{t("Loading comments…")}</p>
        ) : null}
        {visibleError === null && !loadingVisible && visibleThreads.length === 0 && (view !== "sent" || returned.length === 0) ? (
          <p className="as-inspector-empty">
            {view === "all"
              ? t("No comments on this version yet.")
              : view === "sent"
                ? t("No sent comments on this version.")
                : view === "open" && resolvedThreads.length > 0
                  ? t("All comments on this version are resolved.")
                  : view === "open" ? t("No open comments on this version.") : t("No resolved comments on this version.")}
          </p>
        ) : null}
        <ol className="as-comment-list" ref={list}>
          {[...listed.threads, ...listed.leaving].map((thread) => {
            const leaving = listed.leaving.includes(thread);
            const receipt = receipts.get(thread.id);
            const sentDispatch = view === "sent" ? receipt : undefined;
            const recipient = receipt && agents?.find(({id}) => id === receipt.agentId);
            const showReceipt = receipt && (view === "sent" || receipt.state === "failed" || receipt.state === "canceled");
            const replies = visibleReplies.get(thread.id) ?? [];
            const parsed = reviewAnchorSchema.safeParse(thread.anchor);
            const target = parsed.success && thread.path !== null ? parsed.data : null;
            const lost = view !== "sent" && thread.state === "open" && target !== null
              && session.activePath === thread.path && unanchored.has(thread.id);
            const number = numbering.get(thread.id);
            const updated = new Date(thread.updatedAt);
            return (
              <li data-comment={`${thread.id} ${thread.state}`} data-leaving={leaving ? "true" : undefined} inert={leaving} key={thread.id}>
                <article
                  aria-current={session.selectedThreadId === thread.id ? "true" : undefined}
                  className="as-comment-card"
                  data-thread={thread.id}
                  tabIndex={-1}
                  data-selected={session.selectedThreadId === thread.id}
                  ref={session.selectedThreadId === thread.id ? selectedCard : null}
                >
                  <div className="as-comment-card__body">
                    {target === null ? null : (
                      <button
                        className="as-comment-quote"
                        disabled={view === "sent" || thread.state !== "open" || lost}
                        onClick={() => {
                          if (thread.path !== null && thread.path !== session.activePath) session.openPath(thread.path);
                          session.selectThread(thread.id);
                        }}
                        type="button"
                      >
                        {number === undefined ? null : <span className="as-comment-pin">{number}</span>}
                        <span>{selectionExcerpt(target.originalText, target.htmlAnchor)}</span>
                        {target.htmlAdditionalTargets?.length
                          ? <small>+{target.htmlAdditionalTargets.length}</small> : null}
                      </button>
                    )}
                    <CommentText body={thread.body} commentId={thread.id} />
                    <footer>
                      <div className="as-comment-card__meta">
                        <span className="as-visually-hidden">
                          {t("Updated")}{" "}<time dateTime={thread.updatedAt}>
                            {formatTimestamp(thread.updatedAt)}
                          </time>
                        </span>
                        <span className={target !== null && !lost && session.activePath === thread.path ? "as-visually-hidden" : undefined}>
                          {thread.path === null ? t("Whole version") : (
                            <>{t("Page")}{" "}<code>{thread.path}</code></>
                          )}
                        </span>
                        {parsed.success && parsed.data.proposedBy === "page"
                          ? <span>{t("Proposed by the page")}</span> : null}
                      </div>
                      {lost ? (
                        <small>{t("Location unavailable in this version. The saved selection could not be found.")}</small>
                      ) : null}

                    </footer>
                  </div>
                  <header>
                    <span aria-hidden="true" className="as-comment-initials">
                      {thread.author.displayName.trim().split(/\s+/u).slice(0, 2).map((word) => word[0]).join("").toUpperCase()}
                    </span>
                    <strong title={thread.author.displayName}>{thread.author.displayName}</strong>
                    <time dateTime={thread.updatedAt} title={formatTimestamp(thread.updatedAt)}>
                      {updated.toLocaleTimeString(currentLocale(), {hour: "numeric", minute: "2-digit"})}
                    </time>
                    <span className={thread.state === "open" ? "as-visually-hidden" : undefined} data-state={thread.state}>
                      {thread.state === "open" ? t("open##a comment that is not resolved") : t("resolved##a comment")}
                    </span>
                  </header>
                  {showReceipt ? (
                    <DispatchReceipt
                      agent={recipient}
                      directory={recipient && destination.ambiguous(recipient) ? destination.directory(recipient) : null}
                      dispatch={receipt}
                      hasReplies={replies.length > 0}
                    />
                  ) : null}
                  {replies.length === 0 ? null : (
                    <section
                      aria-label={plural(replies.length, "{count} reply", "{count} replies")}
                      className="as-comment-card__conversation"
                    >
                      <p className="as-comment-card__conversation-label">
                        {plural(replies.length, "{count} reply", "{count} replies")}
                      </p>
                      <ol className="as-comment-replies">
                        {replies.map((reply) => (
                          <ReviewReply
                            canDeleteAny={canDeleteAny}
                            canMutate={canComment}
                            key={reply.id}
                            onDelete={async (item) => {
                              const removed = await session.deleteReply(item);
                              if (removed && view === "sent") await loadSent();
                              return removed;
                            }}
                            onUpdate={async (item, body, mentions) => {
                              const updatedReply = await session.updateReply(item, body, mentions);
                              if (updatedReply && view === "sent") await loadSent();
                              return updatedReply;
                            }}
                            principalId={principalId}
                            reply={reply}
                          />
                        ))}
                      </ol>
                    </section>
                  )}
                  <div className="as-comment-card__actions">
                    {view !== "sent" && canComment && thread.state === "open"
                        && session.artifactId !== null ? (
                      <ReviewDraftComposer
                        context={{artifactId: session.artifactId, principalId, threadId: thread.id, versionId: null}}
                        submit={(body, key, mentions) => session.createReply(thread, body, key, mentions)}
                      />
                    ) : null}
                    {view === "sent" ? (
                      canDispatch && sentDispatch !== undefined && dispatchIsCancelable(sentDispatch.state) ? (
                        <button
                          className="as-button"
                          disabled={dispatchUndo.pending || destination.busy}
                          onClick={() => void dispatchUndo.cancel([sentDispatch])}
                          type="button"
                        >
                          {sentDispatch.threadIds.length > 1
                            ? t("Cancel send ({count} comments)", {count: sentDispatch.threadIds.length})
                            : t("Cancel send")}
                        </button>
                      ) : null
                    ) : (
                      <>
                        {canSend && hasDestination && thread.state === "open" ? (
                          <CommentOptions>
                            <SendToAgentControl
                              destination={destination}
                              buttonSize="xs"
                              buttonVariant="outline"
                              feedback={dispatchUndo.feedback}
                              label={t("Send this comment…")}
                              onRefresh={reloadDispatchSurface}
                              oneAgentLabel={(name) => t("Send this comment to {name}", {name})}
                              openCount={1}
                              projectId={session.projectId}
                              reasonDisplay="hidden"
                              resolveBundle={() => Promise.resolve(bundleOfThreads([thread]))}
                            />
                          </CommentOptions>
                        ) : null}
                        {thread.path === null || (target !== null && !lost && thread.state === "open") ? null : (
                          <button
                            className="as-button"
                            onClick={() => {
                              if (thread.path !== null) session.openPath(thread.path);
                            }}
                            type="button"
                          >
                            {t("Open file")}
                          </button>
                        )}
                        {canComment ? (
                          <button
                            className="as-button"
                            disabled={changing !== null}
                            onClick={() => void changeState(thread)}
                            type="button"
                          >
                            {thread.state === "open" ? <Icon icon={CheckIcon} size={15} /> : null}
                            {changing === thread.id
                              ? thread.state === "open" ? t("Resolving…") : t("Reopening…")
                              : thread.state === "open" ? t("Resolve") : t("Reopen")}
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ol>
        {canDispatch && agents !== null && agentError === null && !hasDestination && openThreads.length > 0 && view !== "sent" ? (
          <p className="as-comments__connect">
            <Text
              message="{link} to send it these comments."
              values={{link: <a href="/review/settings/mcp">{t("Connect your AI")}</a>}}
            />
          </p>
        ) : null}
      </div>
      {editorElsewhere ? null : canComment && editor.active !== null ? (
        <SelectionComposer
          draft={editor.active}
          editor={editor}
          key={editor.active.context.threadId}
          session={session}
        />
      ) : canComment && versionId !== null && session.artifactId !== null ? (
        <ReviewDraftComposer
          context={{artifactId: session.artifactId, principalId, threadId: null, versionId}}
          key={`${session.artifactId}-${versionId}`}
          submit={(body, key, mentions) => session.submit(body, null, null, key, mentions)}
        />
      ) : null}
    </div>
  );
});
