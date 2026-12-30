import {type FormEvent, useEffect, useId, useState} from "react";

import {
  api,
  type Project,
  type ProjectAccess,
  type ProjectAccessSummary,
  type ProjectCandidate,
  type ProjectPerson,
} from "@/api/client";
import {Button} from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {plural, t} from "@/language/language";
import {Text} from "@/language/text";
import {errorText} from "@/lib/presentation";
import {searchable} from "@/lib/search";

/** The server answers a search with this many characters or more. */
const minimumSearchLength = 2;
const searchDelayMilliseconds = 250;

/** Who can enter a project: its access, and the list of people while it is closed. */
export function ProjectAccessSection({deletesGitCopies, onChanged, project, summary, viewerId}: {
  /** Whether the provider can have a Git copy of an artifact in this project. */
  readonly deletesGitCopies: boolean;
  /** Read the project again after its access or its list changes. */
  readonly onChanged: () => Promise<void>;
  readonly project: Project;
  readonly summary: ProjectAccessSummary;
  readonly viewerId: string;
}) {
  const closed = project.access === "closed";
  return (
    <section aria-labelledby="project-access-heading" className="grid gap-5 border p-5 sm:p-6">
      <div>
        <h2 className="font-heading text-lg font-semibold" id="project-access-heading">{t("Who can enter")}</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
          {closed
            ? t("This project is closed. Only the people in this list, admins, and owners can enter. Other people do not see its name.")
            : t("This project is open. Each member can enter.")}
          {summary.mayClose ? null : ` ${t("The default project is always open.")}`}
        </p>
      </div>
      {closed ? (
        <ProjectPeople manages={summary.manages} onLeft={onChanged} project={project} viewerId={viewerId} />
      ) : null}
      {summary.manages && (closed || summary.mayClose) ? (
        <ChangeAccessDialog
          deletesGitCopies={deletesGitCopies}
          next={closed ? "open" : "closed"}
          onChanged={onChanged}
          projectId={project.id}
        />
      ) : null}
    </section>
  );
}

function ChangeAccessDialog({deletesGitCopies, next, onChanged, projectId}: {
  readonly deletesGitCopies: boolean;
  readonly next: ProjectAccess;
  readonly onChanged: () => Promise<void>;
  readonly projectId: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [publicLinks, setPublicLinks] = useState<number | null>(null);
  const closing = next === "closed";
  const changeOpen = (opened: boolean): void => {
    if (pending) return;
    setOpen(opened);
    setError(null);
    if (!opened || !closing) return;
    // Another person can publish a link while this page is open.
    setPublicLinks(null);
    void (async () => {
      try {
        setPublicLinks((await api.projectAccess(projectId)).publicLinks);
      } catch (caught) {
        setError(caught instanceof Error ? errorText(caught) : t("Project update failed."));
      }
    })();
  };
  const change = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await api.setProjectAccess(projectId, next);
      await onChanged();
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? errorText(caught) : t("Project update failed."));
    } finally {
      setPending(false);
    }
  };
  const action = closing ? t("Close project") : t("Open to all members");
  return (
    <Dialog onOpenChange={changeOpen} open={open}>
      <DialogTrigger render={<Button className="justify-self-start" type="button" variant="outline" />}>
        {action}
      </DialogTrigger>
      <DialogContent className="as-management-dialog">
        <DialogHeader>
          <DialogTitle>{closing ? t("Close project?") : t("Open to all members?")}</DialogTitle>
          <DialogDescription>
            {closing
              ? t("Only the people in its list, admins, and owners will enter. The list has you, the person who created the project, and the people who were in it before.")
              : t("Each member will enter and see the artifacts of this project. The list of people stays for the next time.")}
          </DialogDescription>
        </DialogHeader>
        {closing ? (
          <p className="text-sm" role="status">
            {publicLinks === null
              ? error === null ? t("Counting the public links…") : null
              : publicLinks === 0
                ? t("This project has no public links.")
                : plural(
                  publicLinks,
                  "{count} public link stays open. Each person with the link can open its artifact.",
                  "{count} public links stay open. Each person with a link can open its artifact.",
                )}
          </p>
        ) : null}
        {closing && deletesGitCopies ? (
          <p className="text-sm">{t("The Git copies of its artifacts are deleted, and they do not come back.")}</p>
        ) : null}
        {error === null ? null : <p className="text-sm text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button disabled={pending} onClick={() => changeOpen(false)} type="button" variant="outline">
            {t("Cancel")}
          </Button>
          <Button
            disabled={pending || (closing && publicLinks === null)}
            onClick={() => void change()}
            type="button"
          >
            {pending ? t("Saving…") : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProjectPeople({manages, onLeft, project, viewerId}: {
  readonly manages: boolean;
  readonly onLeft: () => Promise<void>;
  readonly project: Project;
  readonly viewerId: string;
}) {
  const [people, setPeople] = useState<readonly ProjectPerson[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<React.ReactNode>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const loaded = await api.projectPeople(project.id);
        if (current) setPeople(loaded);
      } catch (caught) {
        if (current) setError(caught instanceof Error ? errorText(caught) : t("Project update failed."));
      }
    })();
    return () => {
      current = false;
    };
  }, [project.id]);

  /** Run one change of the list. False when the server refused it. */
  const change = async (run: () => Promise<React.ReactNode>): Promise<boolean> => {
    if (pending) return false;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await run());
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? errorText(caught) : t("Project update failed."));
      return false;
    } finally {
      setPending(false);
    }
  };
  const add = ({memberId, name}: ProjectCandidate) => change(async () => {
    setPeople(await api.addProjectPerson(project.id, memberId));
    return <Text message="{name} can enter this project now." values={{name: <bdi>{name}</bdi>}} />;
  });
  const remove = ({memberId, name}: ProjectPerson) => change(async () => {
    await api.removeProjectPerson(project.id, memberId);
    setPeople((current) => current?.filter((person) => person.memberId !== memberId) ?? null);
    return <Text message="{name} is not in the list any more." values={{name: <bdi>{name}</bdi>}} />;
  });
  const leave = () => change(async () => {
    await api.removeProjectPerson(project.id, viewerId);
    await onLeft();
    setPeople((current) => current?.filter((person) => person.memberId !== viewerId) ?? null);
    return t("You left this project.");
  });

  return (
    <div className="grid max-w-xl gap-4">
      {people === null ? (error === null ? <p role="status">{t("Loading people…")}</p> : null) : (
        <ul aria-label={t("People in this project")} className="as-project-people">
          {people.map((person) => (
            <li key={person.memberId}>
              <span>
                <strong><bdi>{person.name}</bdi></strong>
                <PersonFacts person={person} project={project} viewerId={viewerId} />
              </span>
              {person.memberId === viewerId ? <LeaveDialog onLeave={leave} pending={pending} /> : manages ? (
                <Button
                  aria-label={t("Remove {name}", {name: person.name})}
                  disabled={pending}
                  onClick={() => void remove(person)}
                  type="button"
                  variant="ghost"
                >
                  {t("Remove")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <AddPerson disabled={pending} listed={people} onAdd={add} projectId={project.id} />
      {error === null ? null : <p className="text-sm text-destructive" role="alert">{error}</p>}
      <p className="text-sm text-muted-foreground" role="status">{notice}</p>
    </div>
  );
}

function PersonFacts({person, project, viewerId}: {
  readonly person: ProjectPerson;
  readonly project: Project;
  readonly viewerId: string;
}) {
  const facts = [
    person.memberId === viewerId ? t("You") : null,
    person.memberId === project.creatorPrincipalId ? t("Created this project") : null,
    person.active ? null : t("Deactivated, and does not enter"),
  ].filter((fact) => fact !== null);
  return facts.length === 0 ? null : <small>{facts.join(" · ")}</small>;
}

function LeaveDialog({onLeave, pending}: {
  readonly onLeave: () => Promise<boolean>;
  readonly pending: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button disabled={pending} type="button" variant="ghost" />}>{t("Leave")}</DialogTrigger>
      <DialogContent className="as-management-dialog">
        <DialogHeader>
          <DialogTitle>{t("Leave this project?")}</DialogTitle>
          <DialogDescription>
            {t("You will not see this project any more. To enter again, a person in the project must add you. An admin or an owner still enters.")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button disabled={pending} onClick={() => setOpen(false)} type="button" variant="outline">{t("Cancel")}</Button>
          <Button
            disabled={pending}
            onClick={() => void onLeave().then(() => setOpen(false))}
            type="button"
            variant="destructive"
          >
            {t("Leave project")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Find a member by a part of a name or an email, and put the member in the list. */
function AddPerson({disabled, listed, onAdd, projectId}: {
  readonly disabled: boolean;
  /** The result leaves out the people in the list, so a change of it needs a new search. */
  readonly listed: readonly ProjectPerson[] | null;
  readonly onAdd: (candidate: ProjectCandidate) => Promise<boolean>;
  readonly projectId: string;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [found, setFound] = useState<readonly ProjectCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const term = searchable(text);
  const searches = Array.from(term).length >= minimumSearchLength;

  useEffect(() => {
    setError(null);
    if (!searches) {
      setFound(null);
      return undefined;
    }
    let current = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const members = await api.findProjectMembers(projectId, term);
          if (current) setFound(members);
        } catch (caught) {
          if (current) setError(caught instanceof Error ? errorText(caught) : t("Project update failed."));
        }
      })();
    }, searchDelayMilliseconds);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [listed, projectId, searches, term]);

  const add = async (candidate: ProjectCandidate): Promise<void> => {
    // A refused change keeps the text, so that the person can try again.
    if (await onAdd(candidate)) setText("");
  };
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const only = found?.length === 1 ? found[0] : undefined;
    if (only !== undefined && !disabled) void add(only);
  };
  return (
    <form className="grid gap-2" onSubmit={submit}>
      <Label htmlFor={id}>{t("Add a person")}</Label>
      <div className="as-member-search">
        <Input
          autoComplete="off"
          id={id}
          maxLength={200}
          onChange={(event) => setText(event.currentTarget.value)}
          placeholder={t("Search by name or email")}
          type="search"
          value={text}
        />
      </div>
      {error === null ? null : <p className="text-sm text-destructive" role="alert">{error}</p>}
      <p className="as-visually-hidden" role="status">
        {found === null || found.length === 0
          ? null
          : plural(found.length, "{count} person found", "{count} people found")}
      </p>
      {found === null ? null : found.length === 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t("No other active member has this name or email.")}
        </p>
      ) : (
        <ul aria-label={t("People you can add")} className="as-project-people">
          {found.map((candidate) => (
            <li key={candidate.memberId}>
              <span>
                <strong><bdi>{candidate.name}</bdi></strong>
                <small><bdi>{candidate.email}</bdi></small>
              </span>
              <Button
                aria-label={t("Add {name}", {name: candidate.name})}
                disabled={disabled}
                onClick={() => void add(candidate)}
                type="button"
                variant="outline"
              >
                {t("Add")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
