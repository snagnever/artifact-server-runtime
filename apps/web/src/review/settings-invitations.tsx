import {useEffect, useRef, useState} from "react";

import {api, type AssignedRole, type IssuedInvitation, type WorkspaceInvitation} from "@/api/client";
import {ErrorPanel} from "@/components/product";
import {Button} from "@/components/ui/button";
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {t} from "@/language/language";
import {Text} from "@/language/text";
import {errorMessage, formatTimestamp} from "@/lib/presentation";
import {memberRoleLabels} from "./member-roles.ts";
import {AssignedRoleField} from "./settings-member-dialog.tsx";

/** Read the invitations that wait for an answer. A standalone installation has none. */
export function useInvitations(enabled: boolean) {
  const [invitations, setInvitations] = useState<readonly WorkspaceInvitation[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const load = async () => {
    setError(null);
    try {
      setInvitations(await api.invitations());
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("The invitations did not load.")));
    }
  };
  useEffect(() => { if (enabled) void load(); }, [enabled]);
  return {
    /** Put a new invitation first, in place of the last one of its address. */
    add: (added: WorkspaceInvitation) => setInvitations((current) =>
      [added, ...current.filter(({email}) => email !== added.email)]),
    error,
    invitations,
    load,
    remove: (id: string) => setInvitations((current) =>
      current.filter((invitation) => invitation.id !== id)),
  };
}

/** The people who can join the workspace and did not answer yet. */
export function InvitationList({error, invitations, load, remove}: Omit<ReturnType<typeof useInvitations>, "add">) {
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [canceled, setCanceled] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  if (error !== null) return <ErrorPanel error={error} onRetry={() => void load()} />;
  if (invitations.length === 0 && canceled === null) return null;
  const cancel = async (invitation: WorkspaceInvitation) => {
    setPending(invitation.id);
    setFailure(null);
    setCanceled(null);
    try {
      await api.cancelInvitation(invitation.id);
      setCanceled(invitation.email);
      remove(invitation.id);
      // The button of the row is gone, so the focus goes to the list.
      title.current?.focus();
    } catch (caught) {
      setFailure(caught instanceof Error ? errorMessage(caught) : t("The invitation was not canceled."));
    } finally {
      setPending(null);
    }
  };
  return (
    <section aria-labelledby="invitations-title" className="flex flex-col gap-3">
      <h2 className="text-base font-semibold" id="invitations-title" ref={title} tabIndex={-1}>{t("Invitations")}</h2>
      {failure === null ? null : <p className="text-sm text-destructive" role="alert">{failure}</p>}
      <p className="text-sm empty:hidden" role="status">
        {canceled === null ? null : (
          <Text message="The invitation of {email} is canceled." values={{email: <bdi>{canceled}</bdi>}} />
        )}
      </p>
      {invitations.length === 0 ? null : (
        <ul className="as-invitations">
          {invitations.map((invitation) => (
            <li key={invitation.id}>
              <div>
                <strong><bdi>{invitation.email}</bdi></strong>
                <p className="text-muted-foreground">
                  {t(memberRoleLabels[invitation.role])}{" · "}
                  <Text message="Invited by {name}" values={{name: <bdi>{invitation.invitedBy}</bdi>}} />{" · "}
                  <Text
                    message="Valid until {date}"
                    values={{date: <time dateTime={invitation.expiresAt}>{formatTimestamp(invitation.expiresAt)}</time>}}
                  />
                </p>
              </div>
              <Button
                aria-label={t("Cancel the invitation of {email}", {email: invitation.email})}
                disabled={pending !== null}
                onClick={() => void cancel(invitation)}
                type="button"
                variant="ghost"
              >
                {pending === invitation.id ? t("Canceling…") : t("Cancel")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Ask for one address and a role, and then show the link that the person opens. */
export function InviteDialog({onClose, onInvited, origin}: {
  readonly onClose: () => void;
  readonly onInvited: (invitation: WorkspaceInvitation) => void;
  readonly origin: HTMLElement;
}) {
  const [open, setOpen] = useState(true);
  const [issued, setIssued] = useState<IssuedInvitation | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      onOpenChange={(next) => { if (!pending) setOpen(next); }}
      onOpenChangeComplete={(visible) => { if (!visible) onClose(); }}
      open={open}
    >
      <DialogContent
        className="as-management-dialog"
        finalFocus={() => origin}
        showCloseButton={!pending}
      >
        {issued === null ? (
          <InviteForm
            onCancel={() => setOpen(false)}
            onIssued={(next) => {
              setIssued(next);
              onInvited(next.invitation);
            }}
            pending={pending}
            setPending={setPending}
          />
        ) : <InvitationLink issued={issued} onClose={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function InviteForm({onCancel, onIssued, pending, setPending}: {
  readonly onCancel: () => void;
  readonly onIssued: (issued: IssuedInvitation) => void;
  readonly pending: boolean;
  readonly setPending: (pending: boolean) => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AssignedRole>("member");
  const [error, setError] = useState<string | null>(null);
  const problem = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error !== null) problem.current?.focus();
  }, [error]);
  const disabled = pending || email.trim() === "";
  const submit = async () => {
    if (disabled) return;
    setPending(true);
    setError(null);
    try {
      onIssued(await api.invite(email.trim(), role));
    } catch (caught) {
      setError(caught instanceof Error ? errorMessage(caught) : t("The invitation was not created."));
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Invite person")}</DialogTitle>
        <DialogDescription>{t("You get a link to send to this person. The link works only for this email address.")}</DialogDescription>
      </DialogHeader>
      <form
        aria-busy={pending}
        className="grid min-w-0 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="invitation-email">{t("Email")}</Label>
          <Input
            autoComplete="off"
            disabled={pending}
            id="invitation-email"
            maxLength={320}
            onChange={(event) => setEmail(event.currentTarget.value)}
            required
            type="email"
            value={email}
          />
        </div>
        <AssignedRoleField disabled={pending} onChange={setRole} role={role} />
        {error === null ? null : <p className="text-sm text-destructive" ref={problem} role="alert" tabIndex={-1}>{error}</p>}
        <DialogFooter>
          <Button disabled={pending} onClick={onCancel} type="button" variant="outline">{t("Cancel")}</Button>
          <Button disabled={disabled} type="submit">{pending ? t("Saving…") : t("Create invitation")}</Button>
        </DialogFooter>
      </form>
    </>
  );
}

/** Only this answer has the link, because the server keeps no secret. */
function InvitationLink({issued: {invitation, url}, onClose}: {
  readonly issued: IssuedInvitation;
  readonly onClose: () => void;
}) {
  const [copyState, setCopyState] = useState<"copied" | "manual" | "ready">("ready");
  const link = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
      link.current?.select();
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle ref={title} tabIndex={-1}>{t("Send this link")}</DialogTitle>
        <DialogDescription>
          <Text
            message="Send it to {email}. It works once, until {date}. You see the link only here. If you lose it, invite the person again."
            values={{
              date: formatTimestamp(invitation.expiresAt),
              email: <strong><bdi>{invitation.email}</bdi></strong>,
            }}
          />
        </DialogDescription>
      </DialogHeader>
      <Input
        aria-label={t("Invitation link")}
        dir="ltr"
        onFocus={(event) => event.currentTarget.select()}
        readOnly
        ref={link}
        value={url}
      />
      <p className="text-sm empty:hidden" role="status">
        {copyState === "copied" ? t("Link copied.") : null}
        {copyState === "manual" ? t("The browser did not copy the link. Copy the selected text.") : null}
      </p>
      <DialogFooter>
        <Button onClick={onClose} type="button" variant="outline">{t("Close")}</Button>
        <Button onClick={() => void copy()} type="button">{t("Copy link")}</Button>
      </DialogFooter>
    </>
  );
}
