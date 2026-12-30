import {useId} from "react";

import {type PublicLinkItem} from "@/api/client";
import {Button, ButtonLink} from "@/components/ui/button";
import {Checkbox} from "@/components/ui/checkbox";
import {t} from "@/language/language";
import {formatTimestamp} from "@/lib/presentation";
import {projectName} from "./project-name.ts";
import {reviewHref} from "./review-routes.ts";
import {linkKey} from "./settings-public-link-changes.ts";

function shortAddress(item: PublicLinkItem) {
  return `${new URL(item.links.public).host}/…/${item.artifact.id.slice(-8)}`;
}

export function ReleaseName({item, previousVersion, showId = false}: {
  readonly item: PublicLinkItem;
  readonly previousVersion?: number | undefined;
  readonly showId?: boolean;
}) {
  return (
    <>
      <strong><bdi>{item.artifact.name}</bdi></strong>
      <div className="as-public-links__meta">
        <bdi>{projectName(item.project)}</bdi>
        {item.project.archivedAt === null ? null : ` (${t("Archived")})`}
        <span aria-hidden="true"> · </span>
        {previousVersion === undefined
          ? <span>{t("Version {number}", {number: item.currentVersion.number})}</span>
          : <strong>{t("Version {from} → Version {to}", {from: previousVersion, to: item.currentVersion.number})}</strong>}
      </div>
      {showId ? <code className="as-public-links__id" title={item.links.public}>{shortAddress(item)}</code> : null}
    </>
  );
}

interface InventoryActions {
  readonly disabled: boolean;
  readonly onChange: (items: readonly PublicLinkItem[], checked: boolean) => void;
  readonly onConfirm: (items: readonly PublicLinkItem[], origin: HTMLElement) => void;
}

function LinkRow({item, checked, disabled, onChange, onConfirm}: InventoryActions & {
  readonly item: PublicLinkItem;
  readonly checked: boolean;
}) {
  const label = useId();
  const review = reviewHref({
    artifactId: item.artifact.id,
    mode: null,
    path: null,
    projectId: item.project.id,
    versionId: item.currentVersion.id,
    view: "focus",
  });
  return (
    <tr data-selected={checked}>
      <td>
        <Checkbox
          aria-label={t("Select {artifact} in {project}, version {number}", {
            artifact: item.artifact.name,
            number: item.currentVersion.number,
            project: projectName(item.project),
          })}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(value) => onChange([item], value)}
        />
      </td>
      <td id={label}>
        <ReleaseName item={item} />
        {item.opensPublicly ? null : (
          <p className="as-public-links__meta">{t("Offline: the owner has no access.")}</p>
        )}
      </td>
      <td>
        <a
          aria-label={item.links.public}
          className="as-public-links__url"
          href={item.links.public}
          rel="noreferrer"
          target="_blank"
          title={item.links.public}
        >
          {shortAddress(item)}
        </a>
        <time className="as-public-links__meta" dateTime={item.currentVersion.createdAt}>
          {t("Saved {when}", {when: formatTimestamp(item.currentVersion.createdAt)})}
        </time>
      </td>
      <td>
        <div className="as-public-links__actions">
          <ButtonLink
            aria-label={t("Review {artifact} in {project}, version {number}", {
              artifact: item.artifact.name,
              number: item.currentVersion.number,
              project: projectName(item.project),
            })}
            href={review}
            size="xs"
            variant="outline"
          >
            {t("Review##open the page to examine it")}
          </ButtonLink>
          <ButtonLink
            aria-describedby={label}
            href={item.links.public}
            rel="noreferrer"
            size="xs"
            target="_blank"
            variant="outline"
          >
            {t("Open link")}
          </ButtonLink>
          <Button
            aria-describedby={label}
            disabled={disabled}
            onClick={(event) => onConfirm([item], event.currentTarget)}
            size="xs"
            type="button"
            variant="ghost"
          >
            {t("Close link")}
          </Button>
        </div>
      </td>
    </tr>
  );
}

export function PublicLinkInventory({items, selected, ...actions}: InventoryActions & {
  readonly items: readonly PublicLinkItem[];
  readonly selected: ReadonlySet<string>;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("No public links left on this page. Check another page or reload the list.")}</p>;
  }
  const count = items.filter((item) => selected.has(linkKey(item))).length;
  return (
    <div className="as-public-links__inventory">
      <table aria-label={t("Public links inventory")}>
        <colgroup>
          <col className="as-public-links__select" />
          <col className="as-public-links__artifact" />
          <col />
          <col className="as-public-links__actions-column" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">
              <Checkbox
                aria-label={t("Select all visible public links")}
                checked={count === items.length}
                disabled={actions.disabled}
                indeterminate={count > 0 && count < items.length}
                onCheckedChange={(value) => actions.onChange(items, value)}
              />
            </th>
            <th scope="col">{t("Artifact")}</th>
            <th scope="col">{t("Public link")}</th>
            <th className="text-right" scope="col">{t("Actions")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <LinkRow checked={selected.has(linkKey(item))} item={item} key={linkKey(item)} {...actions} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
