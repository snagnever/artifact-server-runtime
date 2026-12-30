import {useEffect, useRef, useState} from "react";

import {api, type AssignedRole, type InstallationMember, type MembershipRole} from "@/api/client";
import {Button} from "@/components/ui/button";
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {NativeSelect, NativeSelectOption} from "@/components/ui/native-select";
import {type PlainMessage, t} from "@/language/language";
import {Text} from "@/language/text";
import {errorMessage} from "@/lib/presentation";

/** The name of each role on the screen. */
export const memberRoleLabels = {
  administrator: "Admin",
  member: "Member",
  owner: "Owner",
} as const satisfies Record<MembershipRole, PlainMessage>;

export type MemberAction =
  | {readonly kind: "admit"}
  | {readonly kind: "activate" | "deactivate" | "rename"; readonly member: InstallationMember}
  | {readonly kind: "role"; readonly member: InstallationMember; readonly role: MembershipRole};

const actionLabels = {
  admit: "Admit member",
  activate: "Activate member",
  deactivate: "Deactivate member",
  rename: "Rename member",
  role: "Change role",
} as const satisfies Record<MemberAction["kind"], PlainMessage>;

function accessFor(role: MembershipRole) {
  switch (role) {
    case "owner":
      return t("Owners can do everything that an admin can, and they choose the other owners.");
    case "administrator":
      return t("Admins manage every project, member access, API keys and public links.");
  }
  return t("Members can create projects and work in each project that they can enter.");
}

function describeRole(role: MembershipRole, person: React.ReactNode) {
  switch (role) {
    case "owner":
      return <Text message="{person} will become an owner." values={{person}} />;
    case "administrator":
      return <Text message="{person} will become an admin." values={{person}} />;
  }
  return <Text message="{person} will become a member." values={{person}} />;
}

function describeAction(action: MemberAction, groupsDecide: boolean) {
  if (action.kind === "admit") return t("Use the email this person signs in with. No email will be sent.");
  const identity = <strong><bdi>{action.member.displayName}</bdi> (<bdi>{action.member.email}</bdi>)</strong>;
  switch (action.kind) {
    case "activate":
      return <><Text message="{person} can sign in again." values={{person: identity}} /> {accessFor(action.member.role)}</>;
    case "deactivate":
      return (
        <>
          <Text
            message="{person} will lose access to all projects and the API. Their artifacts, comments and attribution will remain. Their public links will stop working."
            values={{person: identity}}
          />
          {groupsDecide
            ? ` ${t("If their identity provider groups still admit them, their next sign-in restores access. Remove them from those groups to keep them out.")}`
            : null}
        </>
      );
    case "rename":
      return <Text message="Change the display name for {person}." values={{person: identity}} />;
  }
  return (
    <>
      {describeRole(action.role, identity)}{" "}
      {accessFor(action.role)}
    </>
  );
}

function saveMember(action: MemberAction, name: string, email: string, role: AssignedRole) {
  switch (action.kind) {
    case "admit":
      return api.admitMember(name.trim(), email.trim(), role);
    case "rename":
      return api.updateMemberDisplayName(action.member.id, name.trim());
    case "activate":
      return api.activateMember(action.member.id);
    case "deactivate":
      return api.deactivateMember(action.member.id);
  }
  return api.setMemberRole(action.member.id, action.role);
}

/** The role of a new person, with what the role can do. */
export function AssignedRoleField({disabled, onChange, role}: {
  readonly disabled: boolean;
  readonly onChange: (role: AssignedRole) => void;
  readonly role: AssignedRole;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor="member-role">{t("Role")}</Label>
      <NativeSelect
        aria-describedby="member-access"
        className="w-full"
        disabled={disabled}
        id="member-role"
        onChange={(event) => onChange(event.currentTarget.value === "administrator" ? "administrator" : "member")}
        value={role}
      >
        <NativeSelectOption value="member">{t(memberRoleLabels.member)}</NativeSelectOption>
        <NativeSelectOption value="administrator">{t(memberRoleLabels.administrator)}</NativeSelectOption>
      </NativeSelect>
      <p className="text-sm text-muted-foreground" id="member-access">{accessFor(role)}</p>
    </div>
  );
}

export function MemberDialog({action, groupsDecide, onClose, onSaved, origin}: {
  readonly action: MemberAction;
  readonly groupsDecide: boolean;
  readonly onClose: () => void;
  readonly onSaved: (member: InstallationMember) => void;
  readonly origin: HTMLElement;
}) {
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(action.kind === "rename" ? action.member.displayName : "");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AssignedRole>("member");
  const savedId = useRef<string | null>(null);
  const problem = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error !== null) problem.current?.focus();
  }, [error]);
  const needsName = action.kind === "admit" || action.kind === "rename";
  const disabled = pending || (needsName && name.trim() === "")
    || (action.kind === "admit" && email.trim() === "")
    || (action.kind === "rename" && name.trim() === action.member.displayName);
  const submit = async () => {
    if (disabled) return;
    setPending(true);
    setError(null);
    try {
      const saved = await saveMember(action, name, email, role);
      savedId.current = saved.id;
      onSaved(saved);
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? errorMessage(caught) : t("Couldn’t update this member. Try again."));
      setPending(false);
    }
  };

  return (
    <Dialog
      onOpenChange={(next) => { if (!pending) setOpen(next); }}
      onOpenChangeComplete={(visible) => { if (!visible) onClose(); }}
      open={open}
    >
      <DialogContent
        className="as-management-dialog"
        finalFocus={() => savedId.current === null ? origin : document.getElementById(`member-${savedId.current}`)}
        showCloseButton={!pending}
      >
        <DialogHeader>
          <DialogTitle>{t(actionLabels[action.kind])}</DialogTitle>
          <DialogDescription>{describeAction(action, groupsDecide)}</DialogDescription>
        </DialogHeader>
        <form
          aria-busy={pending}
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {needsName ? (
            <div className="grid gap-2">
              <Label htmlFor="member-name">{t("Display name")}</Label>
              <Input
                autoComplete="off"
                disabled={pending}
                id="member-name"
                maxLength={200}
                onChange={(event) => setName(event.currentTarget.value)}
                required
                value={name}
              />
            </div>
          ) : null}
          {action.kind === "admit" ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor="member-email">{t("Email")}</Label>
                <Input
                  autoComplete="off"
                  disabled={pending}
                  id="member-email"
                  maxLength={320}
                  onChange={(event) => setEmail(event.currentTarget.value)}
                  required
                  type="email"
                  value={email}
                />
              </div>
              <AssignedRoleField disabled={pending} onChange={setRole} role={role} />
            </>
          ) : null}
          {error === null ? null : <p className="text-sm text-destructive" ref={problem} role="alert" tabIndex={-1}>{error}</p>}
          <DialogFooter>
            <Button disabled={pending} onClick={() => setOpen(false)} type="button" variant="outline">{t("Cancel")}</Button>
            <Button disabled={disabled} type="submit" variant={action.kind === "deactivate" ? "destructive" : "default"}>
              {pending ? t("Saving…") : t(actionLabels[action.kind])}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
