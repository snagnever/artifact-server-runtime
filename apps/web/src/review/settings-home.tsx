import {ButtonLink} from "@/components/ui/button";
import {PageHeader} from "@/components/product";
import {type PlainMessage, t} from "@/language/language";
import type {WorkspaceChoices} from "@/api/client";

import {AccountIdentity, currentWorkspaceTitle, useOwnAccount} from "./own-account.tsx";

/** One section of Settings, with its use in one sentence. */
export interface SettingsLink {
  /** Absent on the link to the first page itself. */
  readonly description?: PlainMessage;
  readonly href: string;
  readonly label: string;
}

/** The first page of Settings: the account in use, and each section with its use. */
export function SettingsHome({groups, hasMembers, workspaces}: {
  readonly groups: readonly {readonly links: readonly SettingsLink[]; readonly title: string}[];
  /** Only an installation with other people has accounts. */
  readonly hasMembers: boolean;
  readonly workspaces: WorkspaceChoices | null;
}) {
  const account = useOwnAccount(hasMembers);
  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={t("Settings")} />
      {account === null ? null : (
        <section aria-label={t("Your account")} className="as-settings-account">
          <AccountIdentity account={account} workspace={currentWorkspaceTitle(workspaces)} />
          {workspaces === null ? null : (
            <ButtonLink href={workspaces.accountUrl} size="sm" variant="outline">{t("All workspaces")}</ButtonLink>
          )}
        </section>
      )}
      {groups.map(({links, title}, index) => (
        <section aria-label={title} className="as-settings-sections" key={title}>
          {index === 0 ? null : <h2>{title}</h2>}
          <ul>
            {links.map(({description, href, label}) => description === undefined ? null : (
              <li key={href}>
                <a href={href}>
                  <strong>{label}</strong>
                  <span>{t(description)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
