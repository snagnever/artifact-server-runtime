import {useEffect, useState} from "react";

import {
  api,
  type DeploymentCapabilities,
  type Project,
  type ProjectAccess,
  type ProjectAccessSummary,
  type ProjectGitHistoryEstimate,
  type ProjectGitHistorySetting,
} from "@/api/client";
import {ErrorPanel, PageHeader, StatePanel, StatusBadge} from "@/components/product";
import {Button, ButtonLink} from "@/components/ui/button";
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
import {type PlainMessage, t} from "@/language/language";
import {errorText, formatBytes, formatTimestamp} from "@/lib/presentation";
import {arrangeProjects} from "./project-list.ts";
import {ClosedProjectMark, ProjectAccessChoice} from "./project-access-choice.tsx";
import {projectName} from "./project-name.ts";
import {projectSettingsHref} from "./review-routes.ts";
import {ProjectAccessSection} from "./settings-project-access.tsx";

function projectArtifactsHref(projectId: string): string {
  return `/review?project=${encodeURIComponent(projectId)}`;
}

interface ProjectSettingsSharedProps {
  readonly onProjectsChanged: () => Promise<readonly Project[]>;
  readonly projects: readonly Project[];
}

/**
 * List the projects that the person enters, with the archived ones apart, and
 * provide the canonical project creation surface.
 */
export function SettingsProjects({
  onProjectsChanged,
  projects,
}: ProjectSettingsSharedProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [access, setAccess] = useState<ProjectAccess>("open");
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const {active, archived} = arrangeProjects(projects, search);

  const createProject = async (): Promise<void> => {
    if (pending || name.trim() === "") return;
    setPending(true);
    setError(null);
    try {
      const created = await api.createProject(name.trim(), access);
      await onProjectsChanged();
      // A closed project next needs its people, and an open one its artifacts.
      window.location.assign(created.access === "closed"
        ? projectSettingsHref(created.id)
        : projectArtifactsHref(created.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Project creation failed.")));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        actions={(
          <Dialog
            onOpenChange={(open) => {
              setCreateOpen(open);
              if (!open && !pending) {
                setError(null);
                setName("");
                setAccess("open");
              }
            }}
            open={createOpen}
          >
            <DialogTrigger render={<Button type="button" />}>{t("New project")}</DialogTrigger>
            <DialogContent className="as-management-dialog">
              <DialogHeader>
                <DialogTitle>{t("New project")}</DialogTitle>
                <DialogDescription>
                  {t("Create a place for related artifacts.")}
                </DialogDescription>
              </DialogHeader>
              {error === null ? null : (
                <p className="text-sm text-destructive" role="alert">{errorText(error)}</p>
              )}
              <div className="grid gap-2">
                <Label className="sr-only" htmlFor="settings-project-name">{t("Project name")}</Label>
                <Input
                  autoFocus
                  id="settings-project-name"
                  maxLength={120}
                  onChange={(event) => setName(event.currentTarget.value)}
                  placeholder={t("Project name")}
                  value={name}
                />
              </div>
              <ProjectAccessChoice disabled={pending} onChange={setAccess} value={access} />
              <DialogFooter>
                <Button disabled={pending} onClick={() => setCreateOpen(false)} type="button" variant="outline">
                  {t("Cancel")}
                </Button>
                <Button disabled={pending || name.trim() === ""} onClick={() => void createProject()} type="button">
                  {pending ? t("Creating…") : t("Create project")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
        description={t("A project keeps related artifacts together. It can be an area or one piece of work.")}
        title={t("Projects")}
      />

      {projects.length === 0 ? (
        <StatePanel
          description={t("Create a project to begin organizing artifacts in this installation.")}
          title={t("No projects")}
        />
      ) : (
        <>
          <div className="as-member-search">
            <Input
              aria-label={t("Search projects")}
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder={t("Search by name")}
              type="search"
              value={search}
            />
          </div>
          {active.length === 0 && archived.length === 0 ? (
            <StatePanel
              action={(
                <Button onClick={() => setSearch("")} type="button" variant="outline">{t("Clear search")}</Button>
              )}
              description={t("Try another name.")}
              title={t("No matching projects")}
            />
          ) : null}
          {active.length === 0 ? null : <ProjectTable label={t("Projects")} projects={active} />}
          {archived.length === 0 ? null : (
            <section aria-labelledby="archived-projects-heading" className="grid gap-3">
              <h2 className="font-heading text-lg font-semibold" id="archived-projects-heading">
                {t("Archived projects")}
              </h2>
              <ProjectTable label={t("Archived projects")} projects={archived} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

function ProjectTable({label, projects}: {
  readonly label: string;
  readonly projects: readonly Project[];
}) {
  return (
    <div className="as-settings-table as-projects-table">
      <table aria-label={label} className="w-full text-left text-sm">
        <thead className="border-b bg-muted/50 text-xs tracking-widest text-muted-foreground uppercase">
          <tr>
            <th className="px-4 py-3 font-semibold">{t("Project")}</th>
            <th className="px-4 py-3 font-semibold">{t("Who can enter")}</th>
            <th className="px-4 py-3 font-semibold">{t("Created")}</th>
            <th className="px-4 py-3 text-right font-semibold">{t("Actions")}</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((project) => (
            <tr className="border-b last:border-b-0" key={project.id}>
              <td className="px-4 py-4">
                <a className="font-heading font-semibold hover:underline" href={projectArtifactsHref(project.id)}>
                  {projectName(project)}
                </a>
                <ClosedProjectMark project={project} />
              </td>
              <td className="px-4 py-4">
                {project.access === "open" ? t("Each member") : t("People in its list")}
              </td>
              <td className="px-4 py-4 text-muted-foreground">
                <span className="as-settings-table__label">{t("Created")}{" "}</span>
                {formatTimestamp(project.createdAt)}
              </td>
              <td className="px-4 py-4">
                <div className="flex justify-end gap-2">
                  <ButtonLink href={projectArtifactsHref(project.id)} size="sm" variant="outline">
                    {t("Open artifacts")}
                  </ButtonLink>
                  <ButtonLink href={projectSettingsHref(project.id)} size="sm" variant="ghost">{t("Settings")}</ButtonLink>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const gitHistoryStates = {
  backfilling: "backfilling",
  "budget-limited": "budget limited",
  degraded: "degraded",
  disabled: "disabled",
  ready: "ready",
  waiting: "waiting",
} as const satisfies Record<ProjectGitHistorySetting["state"], PlainMessage>;

const providerNotices = {
  available: "Git history is currently available for this deployment.",
  checking: "Git history is currently checking for this deployment.",
  degraded: "Git history is currently degraded for this deployment.",
  disabled: "Git history is currently disabled for this deployment.",
  "migration-required": "Git history is currently migration required for this deployment.",
  misconfigured: "Git history is currently misconfigured for this deployment.",
} as const satisfies Record<DeploymentCapabilities["gitHistory"]["providerState"], PlainMessage>;

/**
 * Manage one project. Each person in it changes its name and adds people. The
 * server says who also opens, closes, and archives it.
 */
export function SettingsProject({
  canManageGitHistory,
  gitHistory,
  onProjectsChanged,
  projectId,
  projects,
  viewerId,
}: ProjectSettingsSharedProps & {
  readonly canManageGitHistory: boolean;
  readonly gitHistory: DeploymentCapabilities["gitHistory"];
  readonly projectId: string;
  readonly viewerId: string;
}) {
  const project = projects.find((candidate) => candidate.id === projectId) ?? null;
  const shownName = project === null ? "" : projectName(project);
  const [name, setName] = useState(shownName);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [gitSetting, setGitSetting] = useState<ProjectGitHistorySetting | null>(null);
  const [gitEstimate, setGitEstimate] = useState<ProjectGitHistoryEstimate | null>(null);
  const [summary, setSummary] = useState<ProjectAccessSummary | null>(null);
  const found = project !== null;

  useEffect(() => {
    setName(shownName);
  }, [shownName]);

  useEffect(() => {
    if (!found) return undefined;
    let current = true;
    void (async (): Promise<void> => {
      try {
        const loaded = await api.projectAccess(projectId);
        if (current) setSummary(loaded);
      } catch (caught) {
        if (current) {
          setError(caught instanceof Error
            ? caught
            : new Error(t("The access of this project could not be loaded.")));
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [found, projectId]);

  useEffect(() => {
    if (project === null || !canManageGitHistory || gitHistory.provider === null) {
      setGitSetting(null);
      return undefined;
    }
    let current = true;
    void (async (): Promise<void> => {
      try {
        const setting = await api.projectGitHistory(project.id);
        if (current) setGitSetting(setting);
      } catch (caught) {
        if (current) {
          setError(caught instanceof Error
            ? caught
            : new Error(t("Git history status could not be loaded.")));
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [canManageGitHistory, gitHistory.provider, project]);

  if (project === null) {
    return (
      <StatePanel
        action={(
          <ButtonLink href="/review/settings/projects" variant="outline">
            {t("View projects")}
          </ButtonLink>
        )}
        description={t("The project named by this settings URL is unavailable.")}
        title={t("Project not found")}
      />
    );
  }

  const accessChanged = async (): Promise<void> => {
    const remaining = await onProjectsChanged();
    if (!remaining.some(({id}) => id === project.id)) {
      // The person left, and the project does not exist for them any more.
      window.location.assign("/review/settings/projects");
      return;
    }
    setSummary(await api.projectAccess(project.id));
  };
  const rename = async (): Promise<void> => {
    if (pending || name.trim() === "") return;
    setPending(true);
    setError(null);
    try {
      await api.renameProject(project.id, name.trim());
      await onProjectsChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Project rename failed.")));
    } finally {
      setPending(false);
    }
  };
  const changeArchiveState = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      if (project.archivedAt === null) {
        await api.archiveProject(project.id);
      } else {
        await api.unarchiveProject(project.id);
      }
      await onProjectsChanged();
      setArchiveOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Project update failed.")));
    } finally {
      setPending(false);
    }
  };
  const estimateGitHistory = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      setGitEstimate(await api.estimateProjectGitHistory(project.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Git history estimate failed.")));
    } finally {
      setPending(false);
    }
  };
  const changeGitHistory = async (enabled: boolean): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      setGitSetting(await api.setProjectGitHistory(project.id, enabled));
      setGitEstimate(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("Git history update failed.")));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        actions={(
          <ButtonLink
            href={projectArtifactsHref(project.id)}
            variant="outline"
          >
            {t("Open artifacts")}
          </ButtonLink>
        )}
        description={project.archivedAt === null
          ? t("Change the name of this project and who can enter it.")
          : t("This project is archived. Existing artifacts and immutable versions remain readable.")}
        title={shownName}
      />
      {error === null ? null : <ErrorPanel error={error} />}

      <section className="grid gap-5 border p-5 sm:p-6" aria-labelledby="project-identity-heading">
        <div>
          <h2 className="font-heading text-lg font-semibold" id="project-identity-heading">{t("Project identity")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("Renaming changes the label, not the stable project ID.")}</p>
        </div>
        <div className="grid max-w-xl gap-2">
          <Label htmlFor="settings-rename-project">{t("Project name")}</Label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              disabled={pending}
              id="settings-rename-project"
              maxLength={120}
              onChange={(event) => setName(event.currentTarget.value)}
              value={name}
            />
            <Button
              disabled={pending || name.trim() === "" || name.trim() === shownName}
              onClick={() => void rename()}
              type="button"
            >
              {pending ? t("Saving…") : t("Save name")}
            </Button>
          </div>
        </div>
        <dl className="grid gap-1 text-sm sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
          <dt className="text-muted-foreground">{t("Project ID")}</dt>
          <dd><code className="break-all font-mono text-xs">{project.id}</code></dd>
          <dt className="text-muted-foreground">{t("Created")}</dt>
          <dd>{formatTimestamp(project.createdAt)}</dd>
        </dl>
      </section>

      {summary === null ? null : (
        <ProjectAccessSection
          deletesGitCopies={gitHistory.provider !== null}
          onChanged={accessChanged}
          project={project}
          summary={summary}
          viewerId={viewerId}
        />
      )}

      {gitHistory.provider === null || !canManageGitHistory ? null : (
        <section className="grid gap-5 border p-5 sm:p-6" aria-labelledby="project-git-heading">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-heading text-lg font-semibold" id="project-git-heading">{t("Git history")}</h2>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
                {t("Cloudflare Artifacts keeps a derived Git repository for each artifact. Artifact Lib remains the source of truth.")}
              </p>
            </div>
            <StatusBadge tone={gitSetting?.enabled === true ? "primary" : "neutral"}>
              {gitSetting === null ? t("Loading") : t(gitHistoryStates[gitSetting.state])}
            </StatusBadge>
          </div>
          <div>
            <Button
              disabled={pending
                || gitSetting === null
                || project.access === "closed"
                || (!gitSetting.enabled && gitHistory.providerState !== "available")}
              onClick={() => void (gitSetting?.enabled === true
                ? changeGitHistory(false)
                : estimateGitHistory())}
              type="button"
              variant="outline"
            >
              {pending
                ? t("Working…")
                : gitSetting?.enabled === true ? t("Disable Git history") : t("Enable Git history")}
            </Button>
            {project.access === "open" ? null : (
              <p className="mt-2 text-sm text-muted-foreground">{t("Git history is off in a closed project.")}</p>
            )}
            {gitHistory.providerState === "available" ? null : (
              <p className="mt-2 text-sm text-muted-foreground">
                {t(providerNotices[gitHistory.providerState])}
              </p>
            )}
          </div>
        </section>
      )}

      {summary?.manages === true ? (
        <section className="grid gap-5 border border-destructive/40 p-5 sm:p-6" aria-labelledby="project-lifecycle-heading">
          <div>
            <h2 className="font-heading text-lg font-semibold" id="project-lifecycle-heading">{t("Project lifecycle")}</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
              {project.archivedAt === null
                ? t("Archiving stops new artifacts and versions. Existing reads, links, and immutable history remain.")
                : t("Unarchive this project to accept new artifacts and versions again.")}
            </p>
          </div>
          <Dialog onOpenChange={setArchiveOpen} open={archiveOpen}>
            <DialogTrigger
              render={(
                <Button
                  className="justify-self-start"
                  type="button"
                  variant={project.archivedAt === null ? "destructive" : "outline"}
                />
              )}
            >
              {project.archivedAt === null ? t("Archive project") : t("Unarchive project")}
            </DialogTrigger>
            <DialogContent className="as-management-dialog">
              <DialogHeader>
                <DialogTitle>{project.archivedAt === null ? t("Archive project?") : t("Unarchive project?")}</DialogTitle>
                <DialogDescription>
                  {project.archivedAt === null
                    ? t("New publication stops. Saved artifacts, links, and immutable versions remain readable.")
                    : t("This project will accept new artifacts and versions again.")}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button disabled={pending} onClick={() => void changeArchiveState()} type="button" variant={project.archivedAt === null ? "destructive" : "default"}>
                  {pending ? t("Working…") : project.archivedAt === null ? t("Archive project") : t("Unarchive project")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </section>
      ) : null}

      <Dialog onOpenChange={(open) => { if (!open) setGitEstimate(null); }} open={gitEstimate !== null}>
        <DialogContent className="as-management-dialog">
          <DialogHeader>
            <DialogTitle>{t("Enable Git history?")}</DialogTitle>
            <DialogDescription>
              {t("Existing and future versions will be copied to derived Cloudflare Artifacts repositories.")}
            </DialogDescription>
          </DialogHeader>
          {gitEstimate === null ? null : (
            <dl className="grid grid-cols-2 gap-3 border-y py-4 text-sm">
              <dt className="text-muted-foreground">{t("Repositories")}</dt>
              <dd>{gitEstimate.repositories}</dd>
              <dt className="text-muted-foreground">{t("Versions")}</dt>
              <dd>{gitEstimate.versions}</dd>
              <dt className="text-muted-foreground">{t("Estimated copy")}</dt>
              <dd>{formatBytes(gitEstimate.estimatedCopiedBytes)}</dd>
            </dl>
          )}
          <DialogFooter>
            <Button disabled={pending} onClick={() => setGitEstimate(null)} type="button" variant="outline">{t("Cancel")}</Button>
            <Button disabled={pending} onClick={() => void changeGitHistory(true)} type="button">
              {pending ? t("Enabling…") : t("Enable Git history")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
