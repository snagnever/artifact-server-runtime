import {Dialog} from "@base-ui/react/dialog";
import {CheckIcon} from "lucide-react";
import {Icon} from "@/components/icon";
import {useCallback, useEffect, useState} from "react";

import {api, type ArtifactAction, type Session, type Version} from "@/api/client";
import {formatNumber, t} from "@/language/language";
import {actionLabel, errorText, formatTimestamp} from "@/lib/presentation";
import {localAgentId, localAgentName} from "./artifact-ownership.ts";
import {CopyButton} from "./copy-field.tsx";
import {InspectorSection} from "./inspector-section.tsx";
import type {ReviewCommentSession} from "./use-review-comments.ts";

export interface VersionListItem {
  readonly version: Version;
  readonly links: {readonly review: string; readonly version: string};
}

export function VersionsInspector({
  canManage,
  current,
  onMakeCurrent,
  onSelect,
  restricted,
  selectedVersionId,
  versions,
}: {
  readonly canManage: boolean;
  readonly current: Version;
  readonly onMakeCurrent: (
    versionId: string,
    expectedCurrentVersionId: string,
  ) => Promise<boolean>;
  readonly onSelect: (versionId: string) => void;
  /** No other person sees the current version. */
  readonly restricted: boolean;
  readonly selectedVersionId: string | null;
  readonly versions: readonly VersionListItem[];
}) {
  return (
    <InspectorSection anchor="history" count={versions.length} title={t("History")}>
      <ol className="as-version-list">
        {versions.map(({links, version}) => (
          <li key={version.id}>
            <div className="as-version-list__row">
              <button
                aria-current={selectedVersionId === version.id ? "true" : undefined}
                className="as-version-list__select"
                data-selected={selectedVersionId === version.id}
                onClick={() => onSelect(version.id)}
                type="button"
              >
                <span>
                  <strong>{t("Version {number}", {number: version.number})}</strong>
                  <time dateTime={version.createdAt}>{formatTimestamp(version.createdAt)}</time>
                  {version.publishedByPage ? <small>{t("Published from the page")}</small> : null}
                </span>
                <span className="as-version-list__state">
                  {selectedVersionId === version.id ? (
                    <span className="as-viewing">
                      <Icon icon={CheckIcon} size={14} />
                      {t("You are viewing")}
                    </span>
                  ) : null}
                  {version.id === current.id ? <span>{restricted ? t("current##version") : t("Everyone sees this one")}</span> : null}
                </span>
              </button>
              <div className="as-version-list__actions">
                {!canManage || version.id === current.id ? null : (
                  <MakeCurrentControl
                    current={current}
                    onConfirm={onMakeCurrent}
                    version={version}
                  />
                )}
                <CopyButton label={t("link to version {number}", {number: version.number})} value={links.review} />
              </div>
            </div>
          </li>
        ))}
      </ol>
    </InspectorSection>
  );
}

export function ActivityInspector({
  artifactId,
  projectId,
  principal,
  comments,
  versions,
}: {
  readonly artifactId: string;
  readonly projectId: string;
  readonly principal: Session["principal"];
  readonly comments: ReviewCommentSession;
  readonly versions: readonly VersionListItem[];
}) {
  const byId = new Map(versions.map(({version}) => [version.id, version.number]));
  // The activity API supplies IDs, not biographies. Only name authors this
  // reviewer already knows from the signed-in account or visible discussion.
  const names = new Map<string, string>();
  for (const thread of comments.threads) names.set(thread.author.principalId, thread.author.displayName);
  for (const replies of comments.repliesByThread.values()) {
    for (const reply of replies) names.set(reply.author.principalId, reply.author.displayName);
  }
  names.set(localAgentId, t(localAgentName));
  names.set(principal.id, t("You"));
  const [actions, setActions] = useState<readonly ArtifactAction[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const load = useCallback(async (cursor: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.actions(projectId, artifactId, cursor);
      setActions((current) => cursor === null ? page.actions : [...current, ...page.actions]);
      setNextCursor(page.nextCursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Activity loading failed.")));
    } finally {
      setLoading(false);
    }
  }, [artifactId, projectId]);
  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <div className="as-inspector-stack">
      <InspectorSection count={actions.length} title={t("Artifact activity")}>
        {actions.length === 0 && loading ? <p className="as-inspector-empty">{t("Loading activity…")}</p> : null}
        {actions.length === 0 && !loading && error === null ? <p className="as-inspector-empty">{t("No activity recorded.")}</p> : null}
        <ol className="as-activity-list">
          {actions.map((action) => {
            const number = byId.get(action.versionId);
            const id = action.principalId;
            const name = names.get(id);
            const actor = id === principal.id || id === localAgentId
              ? name : `${name ?? t("Account")} · …${id.slice(-8)}`;
            return (
              <li key={action.id}>
                <details>
                  <summary>
                    <strong>{actionLabel(action.action)}{action.byPage ? ` ${t("from the page")}` : ""}</strong>
                    <span>{number === undefined ? t("Version details") : `v${number}`}</span>
                    <span className="as-activity-byline">
                      {actor}
                      <time dateTime={action.createdAt}>{formatTimestamp(action.createdAt)}</time>
                    </span>
                  </summary>
                  <dl>
                    <dt>{t("Account ID")}</dt><dd>{action.principalId}</dd>
                    {action.authorizedByPrincipalId === null ? null : (
                      <>
                        <dt>{t("Authorized by")}</dt>
                        <dd>{action.authorizedByPrincipalId}</dd>
                      </>
                    )}
                    <dt>{t("Version ID")}</dt><dd>{action.versionId}</dd>
                    <dt>{t("Timestamp")}</dt><dd>{action.createdAt}</dd>
                  </dl>
                </details>
              </li>
            );
          })}
        </ol>
        <span className="as-visually-hidden" role="status">
          {loading ? t("Loading activity…") : t("{count} events loaded", {count: formatNumber(actions.length)})}
        </span>
        {error === null ? null : <p className="as-inspector-error" role="alert">{errorText(error)}</p>}
        {nextCursor === null && error === null ? null : (
          <button className="as-button" disabled={loading} onClick={() => void load(nextCursor)} type="button">
            {loading ? t("Loading…") : error === null ? t("Load more") : t("Retry activity")}
          </button>
        )}
      </InspectorSection>
    </div>
  );
}

function MakeCurrentControl({
  current,
  onConfirm,
  version,
}: {
  readonly current: Version;
  readonly onConfirm: (
    versionId: string,
    expectedCurrentVersionId: string,
  ) => Promise<boolean>;
  readonly version: Version;
}) {
  const [from, setFrom] = useState<Version | null>(null);
  const [pending, setPending] = useState(false);
  const confirm = async (): Promise<void> => {
    if (pending || from === null) return;
    setPending(true);
    await onConfirm(version.id, from.id);
    setPending(false);
    setFrom(null);
  };
  return (
    <Dialog.Root
      onOpenChange={(next) => {
        if (!pending) setFrom(next ? current : null);
      }}
      open={from !== null}
    >
      <Dialog.Trigger className="as-version-list__make-current">
        {t("Use this version")}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="as-confirm-dialog__backdrop" />
        <Dialog.Popup className="as-confirm-dialog">
          <Dialog.Title>{t("Use Version {number} as the current version?", {number: version.number})}</Dialog.Title>
          <Dialog.Description>
            {t("Each person who opens the artifact, also with a public link, will see Version {next} and not Version {current}. Nothing is deleted. Each version stays in History with its comments.", {
              current: from?.number ?? current.number,
              next: version.number,
            })}
          </Dialog.Description>
          <div className="as-confirm-dialog__actions">
            <Dialog.Close className="as-button" disabled={pending}>{t("Cancel")}</Dialog.Close>
            <button
              className="as-button as-button--primary"
              disabled={pending}
              onClick={() => void confirm()}
              type="button"
            >
              {pending ? t("Changing…") : t("Use this version")}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
