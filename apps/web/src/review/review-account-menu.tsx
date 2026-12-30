import {LayoutGridIcon, LogOutIcon} from "lucide-react";

import type {WorkspaceChoices} from "@/api/client";
import {Icon} from "@/components/icon";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {Separator} from "@/components/ui/separator";
import {t} from "@/language/language";

import {AccountIdentity, currentWorkspaceTitle, Initials, useOwnAccount} from "./own-account.tsx";
import {useSignOut} from "./use-sign-out.ts";

/** The initials of the person, with the account in use and the way out of it. */
export function ReviewAccountMenu({workspaces}: {
  /** The workspaces of the person, or null in a standalone installation. */
  readonly workspaces: WorkspaceChoices | null;
}) {
  const account = useOwnAccount(true);
  const {failed, leaving, signOut} = useSignOut();
  if (account === null) return null;
  const label = t("Your account: {name}", {name: account.displayName});
  return (
    <Popover>
      <PopoverTrigger aria-label={label} className="as-icon-button as-account-trigger" title={label}>
        <Initials name={account.displayName} />
      </PopoverTrigger>
      <PopoverContent align="end" className="as-project-popover" sideOffset={7}>
        <PopoverTitle className="sr-only">{t("Your account")}</PopoverTitle>
        <AccountIdentity account={account} workspace={currentWorkspaceTitle(workspaces)} />
        <Separator />
        <div className="as-project-actions">
          {workspaces === null ? null : (
            <a className="as-project-action" href={workspaces.accountUrl}>
              <Icon icon={LayoutGridIcon} />
              <span>{t("All workspaces")}</span>
            </a>
          )}
          <button
            aria-busy={leaving}
            className="as-project-action"
            disabled={leaving}
            onClick={() => void signOut()}
            type="button"
          >
            <Icon icon={LogOutIcon} />
            <span>{leaving ? t("Leaving…") : t("Sign out")}</span>
          </button>
        </div>
        {failed ? <p className="as-account__error" role="alert">{t("Couldn’t confirm sign out. Try again.")}</p> : null}
      </PopoverContent>
    </Popover>
  );
}
