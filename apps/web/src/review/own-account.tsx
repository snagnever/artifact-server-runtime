import {useEffect, useState} from "react";

import {api, type WorkspaceChoices} from "@/api/client";
import type {OwnAccount} from "@/api/membership";
import {t} from "@/language/language";

import {memberRoleLabels} from "./member-roles.ts";

/** Read the account of the person. The answer is null until the server answers. */
export function useOwnAccount(available: boolean): OwnAccount | null {
  const [account, setAccount] = useState<OwnAccount | null>(null);
  useEffect(() => {
    let current = true;
    const read = async (): Promise<void> => {
      try {
        const loaded = await api.ownAccount();
        if (current) setAccount(loaded);
      } catch {
        // The person continues without their name on the screen.
      }
    };
    if (available) void read();
    return () => {
      current = false;
    };
  }, [available]);
  return account;
}

/** The title of the workspace that the person uses, or null in a standalone installation. */
export function currentWorkspaceTitle(workspaces: WorkspaceChoices | null): string | null {
  return workspaces?.workspaces.find(({current}) => current)?.title ?? null;
}

/** The first letters of a name, in a circle. The name is always beside it or in a label. */
export function Initials({name}: {readonly name: string}) {
  const words = name.trim().split(/\s+/u);
  const chosen = words.length > 1 ? [words[0], words.at(-1)] : words;
  return (
    <span aria-hidden="true" className="as-initials">
      {chosen.map((word) => Array.from(word ?? "")[0] ?? "").join("").toUpperCase()}
    </span>
  );
}

/** Who uses this browser, with which role, and in which workspace. */
export function AccountIdentity({account, workspace}: {
  readonly account: OwnAccount;
  /** The title of the workspace, or null in a standalone installation. */
  readonly workspace: string | null;
}) {
  const role = t(memberRoleLabels[account.role]);
  return (
    <div className="as-account">
      <Initials name={account.displayName} />
      <div>
        <strong><bdi>{account.displayName}</bdi></strong>
        <span><bdi>{account.email}</bdi></span>
        <span>{workspace === null ? role : <><bdi>{workspace}</bdi> · {role}</>}</span>
      </div>
    </div>
  );
}
