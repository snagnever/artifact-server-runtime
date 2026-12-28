import {useEffect, useRef, useState} from "react";

import {api, type InstallationMember} from "@/api/client";
import {ErrorPanel, PageHeader, StatePanel, StatusBadge} from "@/components/product";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {NativeSelect, NativeSelectOption} from "@/components/ui/native-select";
import {formatNumber, plural, t} from "@/language/language";
import {Text} from "@/language/text";
import {formatTimestamp} from "@/lib/presentation";
import {MemberDialog, type MemberAction} from "./settings-member-dialog.tsx";

type Roster = Awaited<ReturnType<typeof api.members>>;
type OpenDialog = (action: MemberAction, origin: HTMLElement) => void;

function changedMember(action: MemberAction, member: InstallationMember) {
  const name = <bdi>{member.displayName}</bdi>;
  switch (action.kind) {
    case "admit":
      return member.role === "administrator"
        ? <Text message="Admitted {name} as an administrator." values={{name}} />
        : <Text message="Admitted {name} as a member." values={{name}} />;
    case "activate":
      return <Text message="{person} can sign in again." values={{person: name}} />;
    case "deactivate":
      return <Text message="{name} was deactivated." values={{name}} />;
    case "rename":
      return <Text message="Changed the display name to {name}." values={{name}} />;
  }
  return action.role === "administrator"
    ? <Text message="{name} is now an administrator." values={{name}} />
    : <Text message="{name} is now a member." values={{name}} />;
}

/** Render admission controls only after the server identifies who manages membership. */
export function MembersScreen({viewerId}: {viewerId: string}) {
  const [roster, setRoster] = useState<Roster | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [filter, setFilter] = useState("");
  const nextDialogId = useRef(0);
  const [dialog, setDialog] = useState<{action: MemberAction; origin: HTMLElement; id: number} | null>(null);
  const [notice, setNotice] = useState<{id: string; text: React.ReactNode} | null>(null);
  const load = async () => {
    setError(null);
    try {
      setRoster(await api.members());
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Member list failed.")));
    }
  };
  useEffect(() => { void load(); }, []);

  const groupsDecide = roster?.membershipSource === "issuer-groups";
  const members = roster?.members ?? [];
  const administrators = members.filter((member) => member.status === "active" && member.role === "administrator");
  const term = filter.trim().toLowerCase();
  const matches = (member: InstallationMember) => member.displayName.toLowerCase().includes(term)
    || member.email.toLowerCase().includes(term);
  const visible = members.filter(matches);
  const open: OpenDialog = (action, origin) => {
    setNotice(null);
    // A new action can start while the previous dialog is still animating out.
    nextDialogId.current += 1;
    setDialog({action, origin, id: nextDialogId.current});
  };
  const saved = (member: InstallationMember) => {
    if (roster === null || dialog === null) return;
    // Use the confirmed server record. A second list request could fail after a successful mutation.
    const exists = members.some(({id}) => id === member.id);
    setRoster({
      ...roster,
      members: exists ? members.map((entry) => entry.id === member.id ? member : entry) : [member, ...members],
    });
    if (!matches(member)) setFilter("");
    setNotice({id: member.id, text: changedMember(dialog.action, member)});
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        actions={roster === null || groupsDecide ? undefined : (
          <Button onClick={(event) => open({kind: "admit"}, event.currentTarget)} type="button">
            {t("Admit member")}
          </Button>
        )}
        description={groupsDecide
          ? t("Your identity provider's groups decide who is a member and each member's role. Group changes apply at the next sign-in.")
          : t("Membership applies to every project on this installation.")}
        title={t("People")}
      />
      {error !== null ? <ErrorPanel error={error} onRetry={() => void load()} /> : null}
      {error === null && roster === null ? <p role="status">{t("Loading members…")}</p> : null}
      {roster === null ? null : (
        <>
          <div className="as-member-search">
            <Input
              aria-label={t("Search members")}
              onChange={(event) => {
                setNotice(null);
                setFilter(event.currentTarget.value);
              }}
              placeholder={t("Search by name or email")}
              type="search"
              value={filter}
            />
            <span role="status">
              {term === ""
                ? plural(members.length, "{count} member", "{count} members")
                : plural(members.length, "{shown} of {count} member", "{shown} of {count} members", {
                  shown: formatNumber(visible.length),
                })}
            </span>
          </div>
          {visible.length === 0 ? (
            <StatePanel
              action={term === "" ? undefined : (
                <Button onClick={() => setFilter("")} type="button" variant="outline">{t("Clear search")}</Button>
              )}
              description={term === "" ? t("Admit a member to give them access.") : t("Try another name or email.")}
              title={term === "" ? t("No members") : t("No matching members")}
            />
          ) : (
            <div className="as-settings-table as-members-table">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th>{t("Member")}</th>
                    <th>{t("Role")}</th>
                    <th>{t("Status")}</th>
                    <th>{t("Admitted")}</th>
                    <th className="text-right">{t("Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((member) => (
                    <MemberRow
                      groupsDecide={groupsDecide}
                      isLastAdministrator={administrators.length === 1 && administrators[0]?.id === member.id}
                      isSelf={member.id === viewerId}
                      key={member.id}
                      member={member}
                      notice={notice?.id === member.id ? notice.text : null}
                      open={open}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {dialog === null ? null : (
        <MemberDialog
          action={dialog.action}
          groupsDecide={groupsDecide}
          key={dialog.id}
          onClose={() => setDialog((current) => current === dialog ? null : current)}
          onSaved={saved}
          origin={dialog.origin}
        />
      )}
    </div>
  );
}

function MemberRow({groupsDecide, isLastAdministrator, isSelf, member, notice, open}: {
  readonly groupsDecide: boolean;
  readonly isLastAdministrator: boolean;
  readonly isSelf: boolean;
  readonly member: InstallationMember;
  readonly notice: React.ReactNode;
  readonly open: OpenDialog;
}) {
  const active = member.status === "active";
  const fixed = isSelf || isLastAdministrator;
  const role = active && !fixed && !groupsDecide ? (
    <NativeSelect
      aria-label={t("Role for {name} ({email})", {email: member.email, name: member.displayName})}
      className="w-40"
      onChange={(event) => open({
        kind: "role", member, role: event.currentTarget.value === "administrator" ? "administrator" : "member",
      }, event.currentTarget)}
      value={member.role}
    >
      <NativeSelectOption value="member">{t("Member")}</NativeSelectOption>
      <NativeSelectOption value="administrator">{t("Administrator")}</NativeSelectOption>
    </NativeSelect>
  ) : <span>{member.role === "administrator" ? t("Administrator") : t("Member")}</span>;
  return (
    <tr
      className="border-b last:border-b-0"
      data-changed={notice !== null}
      id={`member-${member.id}`}
      tabIndex={-1}
    >
      <td>
        <strong><bdi>{member.displayName}</bdi></strong>
        {isSelf ? <span className="ml-2 text-muted-foreground">{t("You")}</span> : null}
        <div className="text-muted-foreground"><bdi>{member.email}</bdi></div>
        {notice === null ? null : <p className="as-member-notice" role="status">{notice}</p>}
      </td>
      <td>
        <span className="as-settings-table__label">{t("Role")}{" "}</span>{role}
        {isLastAdministrator && !isSelf ? <p>{t("At least one administrator must stay active.")}</p> : null}
      </td>
      <td>
        <StatusBadge tone={active ? "primary" : "neutral"}>{active ? t("active##a member") : t("inactive##a member")}</StatusBadge>
      </td>
      <td className="text-muted-foreground">
        <span className="as-settings-table__label">{t("Admitted")}{" "}</span>
        <time dateTime={member.createdAt}>{formatTimestamp(member.createdAt)}</time>
      </td>
      <td>
        <div className="flex justify-end gap-1">
          {active ? (
            <Button onClick={(event) => open({kind: "rename", member}, event.currentTarget)} type="button" variant="ghost">
              {t("Rename")}
            </Button>
          ) : null}
          {active && !fixed ? (
            <Button onClick={(event) => open({kind: "deactivate", member}, event.currentTarget)} type="button" variant="ghost">
              {t("Deactivate")}
            </Button>
          ) : null}
          {active || groupsDecide ? null : (
            <Button onClick={(event) => open({kind: "activate", member}, event.currentTarget)} type="button" variant="outline">
              {t("Activate")}
            </Button>
          )}
          {!active && groupsDecide ? (
            <span className="text-xs text-muted-foreground">{t("Returns at sign-in if their groups admit them")}</span>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
