import {useEffect, useMemo, useRef, useState} from "react";

import {api, type PublicLinkItem, type PublicLinkPage} from "@/api/client";
import {ErrorPanel, PageHeader, StatePanel} from "@/components/product";
import {Button} from "@/components/ui/button";
import {formatNumber, plural, t} from "@/language/language";
import {serverText} from "@/language/server-text";
import {errorMessage} from "@/lib/presentation";
import {
  linkKey,
  prepareChange,
  prepareRetry,
  type LinkChange,
  type LinkFailure,
} from "./settings-public-link-changes.ts";
import {BlockedLinkList, useBlockedLinks} from "./settings-public-link-blocks.tsx";
import {PublicLinkDialog} from "./settings-public-link-dialog.tsx";
import {PublicLinkInventory, ReleaseName} from "./settings-public-link-inventory.tsx";
import {PageReportList, usePageReports} from "./settings-public-link-reports.tsx";

const maximumBulkSize = 100;
type RequestKind = "reload" | "next" | "refresh";

interface Confirmation {
  readonly changes: readonly LinkChange[];
  readonly origin: HTMLElement;
}

/** Administrator-only inventory across all projects. Pages keep their own cursors while access changes. */
export function PublicLinksScreen({reports}: {readonly reports: boolean}) {
  const [pages, setPages] = useState<readonly PublicLinkPage[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const blocks = useBlockedLinks();
  const pageReports = usePageReports(reports);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [failures, setFailures] = useState<readonly LinkFailure[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [error, setError] = useState<{kind: RequestKind; cause: Error} | null>(null);
  const [loading, setLoading] = useState<RequestKind | null>("reload");
  const toolbar = useRef<HTMLDivElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const problem = useRef<HTMLDivElement>(null);
  const busy = loading !== null;
  const loaded = useMemo(() => pages.flatMap((page) => page.publicLinks), [pages]);
  const current = pages[pageIndex];
  const visible = current?.publicLinks ?? [];
  const fullyLoaded = pages.at(-1)?.nextCursor === null;
  const retryable = failures.filter(({result}) => result.retry !== "not_retryable");

  const load = async (kind: "reload" | "next") => {
    const cursor = kind === "reload" ? null : current?.nextCursor;
    if (cursor === undefined || (kind === "next" && cursor === null)) return;
    setLoading(kind);
    setError(null);
    try {
      const page = await api.publicLinks(cursor);
      if (kind === "reload") {
        setPages([page]);
        setPageIndex(0);
        setSelected(new Set());
        setLimitReached(false);
        setFailures([]);
        setNotice(null);
      } else {
        setPages((previous) => [...previous, page]);
        setPageIndex((index) => index + 1);
      }
    } catch (caught) {
      setError({kind, cause: caught instanceof Error ? caught : new Error(t("Couldn’t load public links."))});
    } finally {
      setLoading(null);
    }
  };
  useEffect(() => { void load("reload"); }, []);
  const reloadAll = () => {
    void load("reload");
    void blocks.reload();
    if (reports) void pageReports.load();
  };
  useEffect(() => {
    if (error !== null) problem.current?.focus();
  }, [error]);
  const lastPage = useRef(0);
  useEffect(() => {
    if (lastPage.current === pageIndex) return;
    lastPage.current = pageIndex;
    toolbar.current?.focus({preventScroll: true});
    toolbar.current?.scrollIntoView({block: "start"});
  }, [pageIndex]);

  const selectItems = (items: readonly PublicLinkItem[], checked: boolean) => {
    const next = new Set(selected);
    for (const item of items) {
      if (checked) next.add(linkKey(item));
      else next.delete(linkKey(item));
    }
    // A page selection is one action. Never silently add only part of it.
    setLimitReached(next.size > maximumBulkSize);
    if (next.size <= maximumBulkSize) setSelected(next);
  };

  const removeItems = (keys: ReadonlySet<string>) => {
    if (keys.size === 0) return;
    setPages((previous) => previous.map((page) => ({
      ...page,
      publicLinks: page.publicLinks.filter((item) => !keys.has(linkKey(item))),
    })));
    setSelected((previous) => new Set([...previous].filter((key) => !keys.has(key))));
    setLimitReached(false);
  };

  const confirm = (items: readonly PublicLinkItem[], origin: HTMLElement) => {
    setConfirmation({changes: items.map(prepareChange), origin});
  };

  const reviewFailures = async () => {
    const origin = retryButton.current;
    if (origin === null) return;
    setLoading("refresh");
    setError(null);
    try {
      const batch = retryable.slice(0, maximumBulkSize);
      const refreshed = await Promise.all(batch.map(prepareRetry));
      const alreadyPrivate = new Set(batch
        .filter((_, index) => refreshed[index] === null)
        .map(({item}) => linkKey(item)));
      if (alreadyPrivate.size > 0) {
        removeItems(alreadyPrivate);
        setFailures((previous) => previous.filter(({item}) => !alreadyPrivate.has(linkKey(item))));
        setNotice(plural(alreadyPrivate.size, "{count} link was already closed.", "{count} links were already closed."));
      }
      const changes = refreshed.filter((entry) => entry !== null);
      if (changes.length > 0) setConfirmation({changes, origin});
    } catch (caught) {
      setError({kind: "refresh", cause: caught instanceof Error ? caught : new Error(t("Couldn’t check access."))});
    } finally {
      setLoading(null);
    }
  };

  if (pages.length === 0) {
    return error === null
      ? <StatePanel title={t("Loading public links")} description={t("Checking access across all projects.")} />
      : <ErrorPanel error={error.cause} onRetry={() => void load("reload")} />;
  }

  const empty = loaded.length === 0 && fullyLoaded;
  const summary = (
    <span aria-atomic="true" className="as-public-links__counts" role="status">
      <strong>{plural(selected.size, "{count} selected##one link", "{count} selected##links")}</strong>
      {" · "}{plural(loaded.length, "{count} loaded##one link", "{count} loaded##links")}
      {" · "}{plural(visible.length, "{count} visible##one link", "{count} visible##links")}
    </span>
  );
  return (
    <div className="as-public-links">
      <PageHeader
        actions={(
          <Button disabled={busy} onClick={reloadAll} type="button" variant="outline">
            {loading === "reload" ? t("Reloading…") : t("Reload")}
          </Button>
        )}
        description={t("Review opens the version shown. Open link opens the shared address, which always has the latest version.")}
        title={t("Shared links")}
      />
      {error === null ? null : (
        <div className="as-public-links__problem" ref={problem} role="alert" tabIndex={-1}>
          <p>{errorMessage(error.cause)}</p>
          <Button
            disabled={busy}
            onClick={() => error.kind === "refresh" ? void reviewFailures() : void load(error.kind)}
            type="button"
            variant="outline"
          >
            {t("Try again")}
          </Button>
        </div>
      )}
      {notice === null && failures.length === 0 ? null : (
        <div className="as-public-links__result" id="public-link-result" tabIndex={-1}>
          {notice === null ? null : <p role="status">{notice}</p>}
          {failures.length === 0 ? null : (
            <>
              <div role="alert">
                <h2>{plural(failures.length, "{count} link was not changed", "{count} links were not changed")}</h2>
              </div>
              <ul aria-label={t("Unchanged public links")} className="as-link-dialog__list" tabIndex={0}>
                {failures.map(({item, result}) => (
                  <li key={linkKey(item)}>
                    <ReleaseName item={item} showId />
                    <p>{result.retry === "refresh_current_version"
                      ? t("The release or access changed. Retry to check the latest version.")
                      : serverText(result.error.message, result.error.code)}</p>
                  </li>
                ))}
              </ul>
              {retryable.length === 0 ? null : (
                <Button
                  disabled={busy}
                  onClick={() => void reviewFailures()}
                  ref={retryButton}
                  type="button"
                  variant="outline"
                >
                  {loading === "refresh" ? t("Checking versions…") : retryable.length > maximumBulkSize
                    ? t("Retry first {count} failed", {count: maximumBulkSize})
                    : t("Retry failed")}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      <PageReportList {...pageReports} disabled={busy} onConfirm={confirm} />
      {empty ? (
        <StatePanel title={t("No public links")} description={t("No artifacts are currently public in any project.")} />
      ) : (
        <>
          <div aria-label={t("Public links, page {number}", {number: pageIndex + 1})} className="as-public-links__toolbar" ref={toolbar} role="group" tabIndex={-1}>
            <div className="as-public-links__choose">
              {(visible.length !== loaded.length || !fullyLoaded) && (
                <Button
                  disabled={busy || visible.length === 0}
                  onClick={() => selectItems(visible, true)}
                  type="button"
                  variant="outline"
                >
                  {t("Select visible ({count})", {count: visible.length})}
                </Button>
              )}
              {(visible.length !== loaded.length || fullyLoaded) && (
                <Button
                  disabled={busy || loaded.length === 0 || loaded.length > maximumBulkSize}
                  onClick={() => selectItems(loaded, true)}
                  type="button"
                  variant="outline"
                >
                  {fullyLoaded
                    ? t("Select all ({count})", {count: loaded.length})
                    : t("Select all loaded ({count})", {count: loaded.length})}
                </Button>
              )}
            </div>
            <span className="as-public-links__meta">{t("Up to {count} at a time", {count: maximumBulkSize})}</span>
          </div>
          <PublicLinkInventory
            disabled={busy}
            items={visible}
            onChange={selectItems}
            onConfirm={confirm}
            selected={selected}
          />
          <nav aria-label={t("Public links pagination")} className="as-public-links__pagination">
            <Button
              disabled={busy || pageIndex === 0}
              onClick={() => { setError(null); setPageIndex(pageIndex - 1); }}
              type="button"
              variant="outline"
            >
              {t("Previous")}
            </Button>
            <span>{t("Page {number}", {number: pageIndex + 1})}</span>
            <Button
              disabled={busy || current?.nextCursor === null}
              onClick={() => {
                if (pages[pageIndex + 1] === undefined) void load("next");
                else { setError(null); setPageIndex(pageIndex + 1); }
              }}
              type="button"
              variant="outline"
            >
              {loading === "next" ? t("Loading…") : t("Next")}
            </Button>
          </nav>
          <section aria-label={t("Bulk selection")} className="as-public-links__selection">
            {summary}
            {limitReached ? <p role="alert">{t("Select up to {count} links. Your selection hasn’t changed.", {count: maximumBulkSize})}</p> : null}
            {selected.size === 0 ? null : (
              <div className="as-public-links__actions">
                <Button
                  disabled={busy}
                  onClick={() => {
                    setSelected(new Set());
                    setLimitReached(false);
                    toolbar.current?.focus({preventScroll: true});
                  }}
                  type="button"
                  variant="ghost"
                >
                  {t("Clear selection")}
                </Button>
                <Button
                  disabled={busy}
                  onClick={(event) => confirm(loaded.filter((item) => selected.has(linkKey(item))), event.currentTarget)}
                  type="button"
                >
                  {t("Close {count}", {count: formatNumber(selected.size)})}
                </Button>
              </div>
            )}
          </section>
        </>
      )}
      <BlockedLinkList {...blocks} />
      {confirmation === null ? null : (
        <PublicLinkDialog
          changes={confirmation.changes}
          key={confirmation.changes[0]?.command.idempotencyKey}
          onClose={() => setConfirmation((pending) => pending === confirmation ? null : pending)}
          onResult={({succeeded, failed, warning}) => {
            const attempted = new Set(confirmation.changes.map(({item}) => linkKey(item)));
            removeItems(succeeded);
            pageReports.removePages(succeeded);
            if (succeeded.size > 0) void blocks.reload();
            setSelected((previous) => new Set([...previous].filter((key) => !attempted.has(key))));
            setError(null);
            setFailures([...failures.filter(({item}) => !attempted.has(linkKey(item))), ...failed]);
            setNotice(succeeded.size === 0 ? null :
              [
                plural(succeeded.size, "{count} public link is now closed.", "{count} public links are now closed."),
                serverText(warning),
              ].join(" "));
          }}
          origin={confirmation.origin}
        />
      )}
    </div>
  );
}
