import {useCallback, useEffect, useState} from "react";

import {api} from "@/api/client";
import type {ListedAdministrator} from "@/api/membership";
import {ErrorPanel, PageHeader} from "@/components/product";
import {t} from "@/language/language";

import {Initials} from "./own-account.tsx";
import {memberRoleLabels} from "./member-roles.ts";

/** Tell a member who manages the people, because a member cannot do it. */
export function AdministratorsScreen({invites}: {
  /** If a new person gets an invitation in place of an admission. */
  readonly invites: boolean;
}) {
  const [administrators, setAdministrators] = useState<readonly ListedAdministrator[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      setAdministrators(await api.administrators());
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Member list failed.")));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description={invites
          ? t("Only owners and admins invite people and change roles. Ask one of them.")
          : t("Only owners and admins add people and change roles. Ask one of them.")}
        title={t("People")}
      />
      {error === null ? null : <ErrorPanel error={error} onRetry={() => void load()} />}
      {administrators === null ? (
        error === null ? <p role="status">{t("Loading people…")}</p> : null
      ) : (
        <ul aria-label={t("Owners and admins")} className="as-administrators">
          {administrators.map(({displayName, email, id, role}) => (
            <li className="as-account" key={id}>
              <Initials name={displayName} />
              <div>
                <strong><bdi>{displayName}</bdi></strong>
                <span>{t(memberRoleLabels[role])}</span>
                <a href={`mailto:${encodeURIComponent(email).replace("%40", "@")}`}><bdi>{email}</bdi></a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
