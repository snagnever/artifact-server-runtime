import {useEffect, useRef, useState} from "react";

import {api, type BlockedLink} from "@/api/client";
import {ErrorPanel} from "@/components/product";
import {Button} from "@/components/ui/button";
import {t} from "@/language/language";
import {Text} from "@/language/text";
import {errorMessage, formatTimestamp} from "@/lib/presentation";

import {projectName} from "./project-name.ts";

/** Read the artifacts that cannot have a public link. */
export function useBlockedLinks() {
  const [links, setLinks] = useState<readonly BlockedLink[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = async (cursor: string | null) => {
    setError(null);
    try {
      const page = await api.blockedLinks(cursor);
      setLinks((current) => cursor === null
        ? page.blockedLinks
        : [...current, ...page.blockedLinks]);
      setNextCursor(page.nextCursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("The blocked links did not load.")));
    }
  };
  useEffect(() => { void load(null); }, []);
  return {
    error,
    links,
    loadMore: nextCursor === null ? null : () => load(nextCursor),
    reload: () => load(null),
    remove: (artifactId: string) => setLinks((current) =>
      current.filter((link) => link.artifactId !== artifactId)),
  };
}

/** The blocked links. An admin ends a block, except a block of the operator. */
export function BlockedLinkList(
  {error, links, loadMore, reload, remove}: ReturnType<typeof useBlockedLinks>,
) {
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [allowed, setAllowed] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  if (error !== null) return <ErrorPanel error={error} onRetry={() => void reload()} />;
  if (links.length === 0 && allowed === null) return null;
  const allow = async (link: BlockedLink) => {
    setPending(link.artifactId);
    setFailure(null);
    setAllowed(null);
    try {
      await api.unblockLink(link);
      setAllowed(link.artifactName);
      remove(link.artifactId);
      // The button of the row is gone, so the focus goes to the list.
      title.current?.focus();
    } catch (caught) {
      setFailure(caught instanceof Error ? errorMessage(caught) : t("The block did not end."));
    } finally {
      setPending(null);
    }
  };
  return (
    <section aria-labelledby="blocked-links-title" className="flex flex-col gap-3">
      <h2 className="text-base font-semibold" id="blocked-links-title" ref={title} tabIndex={-1}>{t("Blocked links")}</h2>
      {failure === null ? null : <p className="text-sm text-destructive" role="alert">{failure}</p>}
      <p className="text-sm empty:hidden" role="status">
        {allowed === null ? null : (
          <Text
            message="{artifact} can have a public link again. The link stays closed until someone opens it."
            values={{artifact: <bdi>{allowed}</bdi>}}
          />
        )}
      </p>
      {links.length === 0 ? null : (
        <ul className="as-invitations">
          {links.map((link) => (
            <li key={link.artifactId}>
              <div>
                <strong><bdi>{link.artifactName}</bdi></strong>
                <p className="as-public-links__meta">
                  <bdi>{projectName({id: link.projectId, name: link.projectName})}</bdi>{" · "}
                  <Text
                    message="Blocked on {date}"
                    values={{date: <time dateTime={link.blockedAt}>{formatTimestamp(link.blockedAt)}</time>}}
                  />
                  {link.source === "service" ? <>{" · "}{t("Only the operator of the service can end this block.")}</> : null}
                </p>
              </div>
              {link.source === "service" ? null : (
                <Button
                  aria-label={t("Allow a public link for {artifact}", {artifact: link.artifactName})}
                  disabled={pending !== null}
                  onClick={() => void allow(link)}
                  type="button"
                  variant="ghost"
                >
                  {pending === link.artifactId ? t("Saving…") : t("Allow link")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {loadMore === null ? null : (
        <div><Button onClick={() => void loadMore()} type="button" variant="outline">{t("Load more")}</Button></div>
      )}
    </section>
  );
}
