import {useState} from "react";
import {ChevronLeftIcon} from "lucide-react";
import {Icon} from "@/components/icon";

import {api, type Project, type Session} from "@/api/client";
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
import {forgetReview, parseSettingsRoute, reviewDestination, type SettingsRoute} from "./review-routes.ts";
import {LanguageMenu} from "./review-language-choice.tsx";
import {ThemeMenu} from "./review-theme-choice.tsx";
import {AppearanceScreen} from "./settings-appearance.tsx";
import {ApiKeysScreen} from "./settings-api-keys.tsx";
import {ConnectScreen} from "./settings-connect.tsx";
import {HelpScreen} from "./settings-help.tsx";
import {LicensesScreen} from "./settings-licenses.tsx";
import {MembersScreen} from "./settings-members.tsx";
import {SettingsProject, SettingsProjects} from "./settings-projects.tsx";
import {PublicLinksScreen} from "./settings-public-links.tsx";
import {StatisticsScreen} from "./settings-statistics.tsx";
import {WebmcpScreen} from "./settings-webmcp.tsx";
import "./review-settings.css";
import "./review-public-links.css";

interface ReviewSettingsProps {
  readonly onProjectsChanged: () => Promise<readonly Project[]>;
  readonly projects: readonly Project[];
  readonly session: Session;
}

/** Render project and installation administration inside the canonical application. */
export function ReviewSettings({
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
  const [leaving, setLeaving] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const signOut = async () => {
    if (leaving) return;
    setLeaving(true);
    setSignOutError(false);
    try {
      await api.logout();
      forgetReview();
      window.location.assign("/review");
    } catch {
      setSignOutError(true);
      setLeaving(false);
    }
  };
  const groups = settingsGroups({administrator, canCreateProjects, ownApiKeys});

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
            {t("Back to review")}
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
        {signOutError ? (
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
            onProjectsChanged={onProjectsChanged}
            ownApiKeys={ownApiKeys}
            projects={projects}
            route={route}
            session={session}
            viewerId={principal.id}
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
  onProjectsChanged,
  ownApiKeys,
  projects,
  route,
  session,
  viewerId,
}: {
  readonly administrator: boolean;
  readonly canCreateProjects: boolean;
  readonly canManageProjects: boolean;
  readonly onProjectsChanged: () => Promise<readonly Project[]>;
  readonly ownApiKeys: boolean;
  readonly projects: readonly Project[];
  readonly route: SettingsRoute;
  readonly session: Session;
  readonly viewerId: string;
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
  if (route.kind === "mcp") return <ConnectScreen administrator={administrator} />;
  if (route.kind === "help") return <HelpScreen />;
  if (route.kind === "licenses") return <LicensesScreen />;
  if (route.kind === "webmcp") return <WebmcpScreen />;
  if (route.kind === "apiKeys" && ownApiKeys) {
    return <ApiKeysScreen administrator={false} />;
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
  readonly links: readonly {
    readonly href: string;
    readonly label: string;
    readonly route: SettingsRoute["kind"];
  }[];
}

function settingsGroups({
  administrator, canCreateProjects, ownApiKeys,
}: {
  readonly administrator: boolean;
  readonly canCreateProjects: boolean;
  readonly ownApiKeys: boolean;
}): readonly SettingsGroup[] {
  const keys = {label: t("API keys"), href: "/review/settings/api-keys", route: "apiKeys"} as const;
  return [
    {
      title: t("Settings"),
      links: [
        {label: t("Connect your AI"), href: "/review/settings/mcp", route: "mcp"},
        ...(administrator ? [
          {label: t("People"), href: "/review/settings/members", route: "members"},
          {label: t("Shared links"), href: "/review/settings/public-links", route: "publicLinks"},
          {label: t("Appearance"), href: "/review/settings/appearance", route: "appearance"},
          {label: t("Statistics"), href: "/review/settings/statistics", route: "statistics"},
        ] as const : []),
        ...(canCreateProjects
          ? [{label: t("Projects"), href: "/review/settings/projects", route: "projects"}] as const
          : []),
        {label: t("Help"), href: "/review/settings/help", route: "help"},
      ],
    },
    {
      title: t("Advanced"),
      links: [
        ...(administrator || ownApiKeys ? [keys] : []),
        {label: "WebMCP", href: "/review/settings/webmcp", route: "webmcp"},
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
