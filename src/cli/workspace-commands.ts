import type {Command} from "commander";
import {z} from "zod";

import {
  browserLoginKinds,
  privateTeamBrowserAccess,
} from "../core/browser-access.js";
import {
  type Workspace,
  workspaceOrigin,
  type WorkspaceStatus,
  workspaceStatuses,
} from "../core/workspace.js";
import {
  createWorkspaceService,
  type WorkspaceServiceConfig,
} from "../external-storage/workspace-service.js";
import {WorkspaceDeletion, workspacesRemovedBefore} from
  "../external-storage/workspace-deletion.js";
import {PublicPageControl} from "../external-storage/public-page-control.js";
import {serveHttp} from "../external-storage/serve-http.js";
import {createWorkOsHostedAuthentication} from
  "../identity/workos-hosted-authentication.js";
import {
  parseWorkspaceServiceConfiguration,
  type WorkspaceServiceConfiguration,
} from "../lifecycle/runtime-configuration.js";
import {createRuntimeLifecycle} from "../lifecycle/runtime-readiness.js";
import {PostgresDatabase} from "../storage/postgres-database.js";
import {PostgresPersonDeletion} from "../storage/postgres-person-deletion.js";
import {grantServiceRole} from "../storage/postgres-row-security.js";
import {PostgresWorkspaceCatalog} from "../storage/postgres-workspace-catalog.js";
import {
  hostOption,
  missingPrivateTeamIdentityProvider,
  oidcAuthenticationOrBrowserOnly,
  portOption,
} from "./lifecycle-commands.js";
import {
  assertAtMostOneBrowserLoginProvider,
  loadOidcConfiguration,
} from "./oidc-configuration.js";
import {runCliEffect} from "./run-cli-effect.js";
import {waitForProcessSignal} from "./wait-for-process-signal.js";
import {loadWorkOsConfiguration} from "./workos-configuration.js";

interface WorkspaceWithOrigin extends Workspace {
  readonly origin: string;
}

interface StartWorkspacesOptions {
  readonly host: string;
  readonly port: string;
}

/** Register the commands of the service that serves many workspaces. */
export function configureWorkspaceCommands(
  program: Command,
  productVersion: string,
): void {
  program
    .command("start-workspaces")
    .description("Start one process that serves many workspaces from Postgres and object storage.")
    .addOption(hostOption())
    .addOption(portOption())
    .action((options: StartWorkspacesOptions) =>
      startWorkspaces(options, productVersion));
  const workspace = program
    .command("workspace")
    .description("Manage the workspaces of the workspace service.");
  workspace
    .command("create <name>")
    .description("Create one workspace. Its address is the name below the origin of the service.")
    .requiredOption("--owner-email <email>", "address of the first owner")
    .option("--title <title>", "name that people read; the default is the address name")
    .action(async (name: string, options: {
      readonly ownerEmail: string;
      readonly title?: string;
    }) => {
      const ownerEmail = z.email().parse(options.ownerEmail);
      await withCatalog(async (catalog, withOrigin) =>
        withOrigin(await catalog.create({
          name,
          now: new Date(),
          ownerEmail,
          title: options.title ?? name,
        })));
    });
  workspace
    .command("list")
    .description("List each workspace and its address.")
    .action(() => withCatalog(async (catalog, withOrigin) =>
      (await catalog.list()).map(withOrigin)));
  workspace
    .command("remove <name>")
    .description("Close the address and the pages of a workspace. The service deletes its data after the retention time.")
    .action((name: string) => changeStatus(name, workspaceStatuses.removed));
  workspace
    .command("restore <name>")
    .description("Open the address and the pages of a removed workspace again.")
    .action((name: string) => changeStatus(name, workspaceStatuses.active));
  workspace
    .command("delete <name>")
    .description("Delete the data and the files of a removed workspace now. Nobody can undo this.")
    .requiredOption("--confirm <name>", "the same name again")
    .action((name: string, options: {readonly confirm: string}) =>
      withDatabase(async (database, configuration) => {
        requireConfirmation(name, options.confirm);
        const catalog = new PostgresWorkspaceCatalog(database);
        const found = (await catalog.list()).find((known) => known.name === name);
        if (found === undefined) throw new Error(`No workspace has the name ${name}.`);
        const deletion = new WorkspaceDeletion({
          database,
          objectStorage: configuration.objectStorage,
        });
        if (!await deletion.delete(found, workspacesRemovedBefore(new Date()))) {
          throw new Error(
            `Remove the workspace ${name} first, and wait 10 minutes. Then no process uses it.`,
          );
        }
        return {deleted: true, name};
      }));
  workspace
    .command("delete-account <email>")
    .description("Delete a person from the accounts and from each workspace. Nobody can undo this.")
    .requiredOption("--confirm <email>", "the same address again")
    .action((address: string, options: {readonly confirm: string}) =>
      withDatabase(async (database) => {
        requireConfirmation(address, options.confirm);
        const email = z.email().parse(address.trim().toLowerCase());
        const deletion = await new PostgresPersonDeletion(database)
          .delete({email, now: new Date()});
        if (deletion.kind === "unknown") {
          throw new Error(`The service has no data of ${email}.`);
        }
        if (deletion.kind === "only_owner") {
          const names = deletion.workspaces.map(({name}) => name).join(", ");
          throw new Error(
            `This person is the only owner of ${names}. Remove the workspace, or give it another owner.`,
          );
        }
        return {deleted: true, email, workspaces: deletion.workspaces};
      }));
  workspace
    .command("reports")
    .description("List the reports about pages that are public now, also the ones that an admin dismissed.")
    .action(() => withPageControl((control) => control.listReports()));
  workspace
    .command("block-link <address>")
    .description("Close the public link of one page. Its workspace cannot open it again.")
    .action((address: string) => withPageControl((control) => control.block(address)));
  workspace
    .command("unblock-link <address>")
    .description("End the block of the operator. The public link stays closed.")
    .action((address: string) => withPageControl((control) => control.unblock(address)));
  workspace
    .command("grant-role <role>")
    .description("Let one database role serve the workspaces. Run it with the owner of the tables after each migration.")
    .action((role: string) => withDatabase(async (database) => {
      await database.run(grantServiceRole(role));
      return {granted: true, role};
    }));
}

function requireConfirmation(value: string, confirmation: string): void {
  if (value !== confirmation) {
    throw new Error("The value of --confirm must be the same as the argument.");
  }
}

function changeStatus(
  name: string,
  status: Exclude<WorkspaceStatus, typeof workspaceStatuses.deleting>,
): Promise<void> {
  return withCatalog(async (catalog, withOrigin) =>
    withOrigin(await catalog.changeStatus(name, status, new Date())));
}

async function startWorkspaces(
  options: StartWorkspacesOptions,
  serviceVersion: string,
): Promise<void> {
  const parsed = await parseConfiguration(options.host, options.port);
  const {browserAccess, createAuthentication} = await workspaceLogin(parsed);
  const lifecycle = createRuntimeLifecycle();
  const service = await createWorkspaceService({
    browserAccess,
    completedRequestLogSampleRate: parsed.completedRequestLogSampleRate,
    contentDomain: parsed.contentDomain,
    createAuthentication,
    defaultAppearance: parsed.defaultAppearance,
    databaseAuthentication: parsed.databaseAuthentication,
    databaseUrl: parsed.databaseUrl,
    documentLimits: parsed.documentLimits,
    limits: parsed.limits,
    objectStorage: parsed.objectStorage,
    origin: parsed.workspacesOrigin,
    postgresMaxConnections: parsed.postgresMaxConnections,
    runtimeLifecycle: lifecycle,
    serviceVersion,
    sessionLifetimeMilliseconds: parsed.sessionLifetimeMilliseconds,
    signUp: parsed.signUp,
    stagingCleanupPolicy: parsed.stagingCleanupPolicy,
  });
  const server = await serveHttp({...parsed, proxyCount: parsed.limits.proxyCount}, {
    close: () => service.close(),
    fetch: service.fetch,
    lifecycle,
  });
  console.log(JSON.stringify({
    deploymentMode: "workspaces",
    hostname: server.hostname,
    port: server.port,
    signUp: parsed.signUp ? "open" : "closed",
    status: "ready",
    workspacesOrigin: parsed.workspacesOrigin,
  }));
  await waitForProcessSignal(() => server.close());
}

/**
 * Read the login settings once, so that an incomplete setting stops the start.
 * The same client then serves the login of the accounts and MCP in each workspace.
 */
async function workspaceLogin(
  configuration: WorkspaceServiceConfiguration,
): Promise<Pick<WorkspaceServiceConfig, "browserAccess" | "createAuthentication">> {
  assertAtMostOneBrowserLoginProvider(process.env);
  // The catalog has the owner of each workspace, so this address is only a
  // value for the check of the settings.
  const settings = {
    ...process.env,
    ARTIFACT_SERVER_BOOTSTRAP_ADMIN_EMAIL: "owner@example.com",
    ARTIFACT_SERVER_ORIGIN: configuration.workspacesOrigin,
  };
  const workOs = await loadWorkOsConfiguration(settings);
  if (workOs !== null) {
    return {
      browserAccess: privateTeamBrowserAccess(browserLoginKinds.workOs),
      createAuthentication: ({applicationOrigin}) =>
        createWorkOsHostedAuthentication({...workOs, applicationOrigin}),
    };
  }
  const oidc = await loadOidcConfiguration(settings);
  if (oidc === null) return missingPrivateTeamIdentityProvider();
  return {
    browserAccess: privateTeamBrowserAccess(browserLoginKinds.oidc),
    createAuthentication: ({applicationOrigin}) =>
      oidcAuthenticationOrBrowserOnly({...oidc, applicationOrigin}),
  };
}

/** Use the catalog, and print the result with the address of each workspace. */
function withCatalog<Result>(
  use: (
    catalog: PostgresWorkspaceCatalog,
    withOrigin: (workspace: Workspace) => WorkspaceWithOrigin,
  ) => Promise<Result>,
): Promise<void> {
  return withDatabase((database, {workspacesOrigin}) => use(
    new PostgresWorkspaceCatalog(database),
    (workspace) => ({
      ...workspace,
      origin: workspaceOrigin(workspacesOrigin, workspace.name),
    }),
  ));
}

/** Use the reports and the public links of each workspace, and print the result. */
function withPageControl<Result>(
  use: (control: PublicPageControl) => Promise<Result>,
): Promise<void> {
  return withDatabase((database, {contentDomain, workspacesOrigin}) =>
    use(new PublicPageControl({contentDomain, database, serviceOrigin: workspacesOrigin})));
}

/** Use the database of the service, and print the result. */
async function withDatabase<Result>(
  use: (
    database: PostgresDatabase,
    configuration: WorkspaceServiceConfiguration,
  ) => Promise<Result>,
): Promise<void> {
  const configuration = await parseConfiguration("127.0.0.1", "8787");
  const database = await PostgresDatabase.open({
    applicationName: "artifact-server-workspace-catalog",
    authentication: configuration.databaseAuthentication,
    maxConnections: 1,
    url: configuration.databaseUrl,
  }, "validate");
  try {
    const result = await use(database, configuration);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await database.close();
  }
}

function parseConfiguration(
  hostname: string,
  port: string,
): Promise<WorkspaceServiceConfiguration> {
  return runCliEffect(parseWorkspaceServiceConfiguration({
    environment: process.env,
    hostname,
    port,
  }));
}
