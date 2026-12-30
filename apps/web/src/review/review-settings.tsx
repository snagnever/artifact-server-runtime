import {ChevronLeftIcon} from "lucide-react";
import {Icon} from "@/components/icon";

import type {Project, Session, WorkspaceChoices} from "@/api/client";
import {StatePanel} from "@/components/product";
import {Button, ButtonLink} from "@/components/ui/button";
import {NativeSelect, NativeSelectOptGroup, NativeSelectOption} from "@/components/ui/native-select";
import {t} from "@/language/language";

import {
  isDirectAdministrator,
  isDirectHuman,
  mayCreateProject,
  mayManageProjects,
} from "./artifact-ownership.ts";
import {AppMark} from "./app-mark.tsx";
import {parseSettingsRoute, reviewDestination, type SettingsRoute} from "./review-routes.ts";
import {LanguageMenu} from "./review-language-choice.tsx";
import {ThemeMenu} from "./review-theme-choice.tsx";
import {useWorkspaceChoices} from "./review-workspace-menu.tsx";
import {AdministratorsScreen} from "./settings-administrators.tsx";
import {AppearanceScreen} from "./settings-appearance.tsx";
import {ApiKeysScreen} from "./settings-api-keys.tsx";
import {ConnectScreen} from "./settings-connect.tsx";
import {HelpScreen} from "./settings-help.tsx";
import {type SettingsLink, SettingsHome} from "./settings-home.tsx";
import {LicensesScreen} from "./settings-licenses.tsx";
import {MembersScreen} from "./settings-members.tsx";
import {SettingsProject, SettingsProjects} from "./settings-projects.tsx";
import {PublicLinksScreen} from "./settings-public-links.tsx";
import {StatisticsScreen} from "./settings-statistics.tsx";
import {WebmcpScreen} from "./settings-webmcp.tsx";
import {useSignOut} from "./use-sign-out.ts";
import "./review-settings.css";
import "./review-public-links.css";

interface ReviewSettingsProps {
  /** Whether other people use this installation, so that each one has an account. */
  readonly hasMembers: boolean;
  readonly onProjectsChanged: () => Promise<readonly Project[]>;
  readonly projects: readonly Project[];
  readonly session: Session;
}

/** Render project and installation administration inside the canonical application. */
export function ReviewSettings({
  hasMembers,
  onProjectsChanged,
  projects,
  session,
}: ReviewSettingsProps) {
  const route = parseSettingsRoute(window.location.pathname);
  const principal = session.principal;
  const canCreateProjects = mayCreateProject(principal);
  const canManageProjects = mayManageProjects(principal);
  const administrator = isDirectAdministrator(principal);
  // Members rotate their own keys only from a browser session; the server
  // refuses the same request from any API key or bearer token.
  const ownApiKeys = isDirectHuman(principal)
    && !administrator
    && session.authenticationMethod === "session";
  const {href, context} = reviewDestination(principal.id, projects);
  const {failed, leaving, signOut} = useSignOut();
  const workspaces = useWorkspaceChoices(session.capabilities.workspaces);
  const groups = settingsGroups({
    administrator,
    canCreateProjects,
    invites: session.capabilities.workspaces,
    ownApiKeys,
    person: isDirectHuman(principal),
  });

  return (
    <div className="as-settings">
      <header className="as-settings__header">
        <div className="as-settings__header-inner">
          <a aria-label="Artifact Lib" className="as-settings__brand" href={href}>
            <span className="as-settings__brand-mark">
              <AppMark className="as-settings__mark" />
            </span>
            <span className="as-settings__brand-label">{t("Settings")}</span>
          </a>
          <ButtonLink
            aria-describedby={context === null ? undefined : "review-context"}
            className="as-settings__return"
            href={href}
            size="sm"
            variant="outline"
          >
            <Icon data-icon="inline-start" icon={ChevronLeftIcon} />
            {t("Back to artifacts")}
          </ButtonLink>
          {context === null ? null : (
            <span className="as-visually-hidden" id="review-context">{context}</span>
          )}
          <div className="as-settings__header-actions">
            <LanguageMenu />
            <ThemeMenu />
            <Button aria-busy={leaving} disabled={leaving} onClick={() => void signOut()} size="sm" variant="ghost">
              {leaving ? t("Leaving…") : t("Sign out")}
            </Button>
          </div>
        </div>
        {failed ? (
          <p className="as-settings__sign-out-error" role="alert">{t("Couldn’t confirm sign out. Try again.")}</p>
        ) : null}
      </header>
      <div className="as-settings__layout">
        <SettingsNavigation groups={groups} route={route} />
        <main className="as-settings__content" id="main-content">
          <SettingsContent
            administrator={administrator}
            canCreateProjects={canCreateProjects}
            canManageProjects={canManageProjects}
            groups={groups}
            hasMembers={hasMembers}
            onProjectsChanged={onProjectsChanged}
            ownApiKeys={ownApiKeys}
            projects={projects}
            route={route}
            session={session}
            viewerId={principal.id}
            workspaces={workspaces}
          />
        </main>
      </div>
    </div>
  );
}

function SettingsContent({
  administrator,
  canCreateProjects,
  canManageProjects,
  groups,
  hasMembers,
  onProjectsChanged,
  ownApiKeys,
  projects,
  route,
  session,
  viewerId,
  workspaces,
}: {
  readonly administrator: boolean;
  readonly canCreateProjects: boolean;
  readonly canManageProjects: boolean;
  readonly groups: readonly SettingsGroup[];
  readonly hasMembers: boolean;
  readonly onProjectsChanged: () => Promise<readonly Project[]>;
  readonly ownApiKeys: boolean;
  readonly projects: readonly Project[];
  readonly route: SettingsRoute;
  readonly session: Session;
  readonly viewerId: string;
  readonly workspaces: WorkspaceChoices | null;
}) {
  if (route.kind === "notFound") {
    return (
      <StatePanel
        action={(
          <ButtonLink href="/review/settings" variant="outline">
            {t("View settings")}
          </ButtonLink>
        )}
        description={t("This Artifact Lib settings route does not exist.")}
        title={t("Page not found")}
      />
    );
  }
  if (route.kind === "projects" || route.kind === "project") {
    if (!canCreateProjects) return <ProjectPermissionRequired />;
    if (route.kind === "projects") {
      return (
        <SettingsProjects
          onProjectsChanged={onProjectsChanged}
          projects={projects}
        />
      );
    }
    return (
      <SettingsProject
        canManageGitHistory={canManageProjects}
        gitHistory={session.capabilities.gitHistory}
        onProjectsChanged={onProjectsChanged}
        projectId={route.projectId}
        projects={projects}
        viewerId={viewerId}
      />
    );
  }
  if (route.kind === "home") {
    return <SettingsHome groups={groups} hasMembers={hasMembers} workspaces={workspaces} />;
  }
  if (route.kind === "mcp") return <ConnectScreen administrator={administrator} />;
  if (route.kind === "help") return <HelpScreen />;
  if (route.kind === "licenses") return <LicensesScreen />;
  if (route.kind === "webmcp") return <WebmcpScreen />;
  if (route.kind === "apiKeys" && ownApiKeys) {
    return <ApiKeysScreen administrator={false} />;
  }
  if (route.kind === "members" && !administrator && isDirectHuman(session.principal)) {
    return <AdministratorsScreen invites={session.capabilities.workspaces} />;
  }
  if (!administrator) return <AdministratorPermissionRequired />;
  switch (route.kind) {
    case "members":
      return <MembersScreen invites={session.capabilities.workspaces} viewerId={viewerId} />;
    case "apiKeys":
      return <ApiKeysScreen administrator />;
    case "publicLinks":
      return <PublicLinksScreen reports={session.capabilities.workspaces} />;
    case "statistics":
      return <StatisticsScreen />;
    case "appearance":
      return <AppearanceScreen />;
  }
  return <AdministratorPermissionRequired />;
}

interface SettingsGroup {
  readonly title: string;
  readonly links: readonly (SettingsLink & {readonly route: SettingsRoute["kind"]})[];
}

/** The sections that the person can use, in the order of the navigation. */
function settingsGroups({
  administrator, canCreateProjects, invites, ownApiKeys, person,
}: {
  readonly administrator: boolean;
  readonly canCreateProjects: boolean;
  /** If a new person gets an invitation in place of an admission. */
  readonly invites: boolean;
  readonly ownApiKeys: boolean;
  /** A person with a login, and not a key. */
  readonly person: boolean;
}): readonly SettingsGroup[] {
  const people = {href: "/review/settings/members", label: t("People"), route: "members"} as const;
  const peopleUse = invites ? "Invite people and choose their roles." : "Add people and choose their roles.";
  return [
    {
      title: t("Settings"),
      links: [
        {href: "/review/settings", label: t("Overview"), route: "home"},
        {
          description: "Let Claude, Codex, or another app create pages here.",
          href: "/review/settings/mcp",
          label: t("Connect your AI"),
          route: "mcp",
        },
        ...(administrator ? [
          {...people, description: peopleUse},
          {
            description: "See the public links, and close them.",
            href: "/review/settings/public-links",
            label: t("Shared links"),
            route: "publicLinks",
          },
          {
            description: "Choose the theme, the color, and the logo for everyone.",
            href: "/review/settings/appearance",
            label: t("Appearance"),
            route: "appearance",
          },
          {
            description: "See how many people open each artifact.",
            href: "/review/settings/statistics",
            label: t("Statistics"),
            route: "statistics",
          },
        ] as const : person ? [
          {...people, description: "See who the owners and admins are."},
        ] as const : []),
        ...(canCreateProjects ? [{
          description: "Create a project, and choose who can enter it.",
          href: "/review/settings/projects",
          label: t("Projects"),
          route: "projects",
        }] as const : []),
        {
          description: "Read the guides and the keyboard shortcuts.",
          href: "/review/settings/help",
          label: t("Help"),
          route: "help",
        },
      ],
    },
    {
      title: t("Advanced"),
      links: [
        ...(administrator || ownApiKeys ? [{
          description: administrator ? "Create keys for agents and scripts." : "See and replace your keys.",
          href: "/review/settings/api-keys",
          label: t("API keys"),
          route: "apiKeys",
        }] as const : []),
        {
          description: "Let an agent in this browser use the open page.",
          href: "/review/settings/webmcp",
          label: "WebMCP",
          route: "webmcp",
        },
      ],
    },
  ];
}

/** The section that a page is in. */
function parentSection({kind}: SettingsRoute): SettingsRoute["kind"] {
  if (kind === "project") return "projects";
  return kind === "licenses" ? "help" : kind;
}

function innerPageTitle({kind}: SettingsRoute): string {
  return kind === "licenses" ? t("Open source licenses") : t("Project settings");
}

function SettingsNavigation({groups, route}: {
  readonly groups: readonly SettingsGroup[];
  readonly route: SettingsRoute;
}) {
  const selected = parentSection(route);
  const links = groups.flatMap((group) => group.links);
  const active = links.find((link) => link.route === selected);
  // The picker shows the name of a page inside a section, so that a person can
  // select the section to return to it.
  const innerPage = selected === route.kind ? null : innerPageTitle(route);
  return (
    <nav aria-label={t("Settings")} className="as-settings__nav">
      <NativeSelect
        aria-label={t("Settings section")}
        className="as-settings__picker"
        onChange={(event) => {
          const next = links.find((link) => link.href === event.currentTarget.value);
          if (next !== undefined) window.location.assign(next.href);
        }}
        value={innerPage === null ? active?.href ?? "" : ""}
      >
        {active === undefined || innerPage !== null ? (
          <NativeSelectOption disabled value="">
            {innerPage ?? t("Choose a section")}
          </NativeSelectOption>
        ) : null}
        {groups.map(({title, links: items}) => (
          <NativeSelectOptGroup key={title} label={title}>
            {items.map((item) => <NativeSelectOption key={item.href} value={item.href}>{item.label}</NativeSelectOption>)}
          </NativeSelectOptGroup>
        ))}
      </NativeSelect>
      {groups.map(({title, links: items}) => (
        <div className="as-settings__group" key={title}>
          <h2>{title}</h2>
          {items.map((item) => (
            <a aria-current={item === active ? "page" : undefined} href={item.href} key={item.href}>
              {item.label}
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}

function ProjectPermissionRequired() {
  return (
    <StatePanel
      description={t("This account cannot manage projects.")}
      title={t("Project permission required")}
    />
  );
}

function AdministratorPermissionRequired() {
  return (
    <StatePanel
      description={t("Only an installation administrator can open this section.")}
      title={t("Administrator permission required")}
    />
  );
}
