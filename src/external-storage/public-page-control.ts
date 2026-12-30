import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import {
  type ChangePublicLinkBlock,
  type PublicLinkBlockRepository,
  publicLinkBlockSources,
} from "../core/public-link-block.js";
import type {OperatorPublicLinkReport} from "../core/public-link-report.js";
import {type Workspace, workspaceOrigin} from "../core/workspace.js";
import type {PostgresDatabase} from "../storage/postgres-database.js";
import {PostgresPublicLinkReportRepository} from
  "../storage/postgres-public-link-report-repository.js";
import {enterInstallation} from "../storage/postgres-row-security.js";
import {runStatements} from "../storage/postgres-statement.js";
import {PostgresWorkspaceCatalog} from "../storage/postgres-workspace-catalog.js";
import {createPublicLinkBlockRepository} from
  "../storage/public-link-block-statements.js";
import {findAddressedPage} from "./public-link-reports.js";

const maximumReportsOfOneWorkspace = 1_000;

export interface PublicPageControlDependencies {
  readonly contentDomain: string;
  readonly database: PostgresDatabase;
  readonly now?: () => Date;
  readonly serviceOrigin: string;
}

/** One report, with the addresses that the operator needs. */
export interface OperatorReport extends OperatorPublicLinkReport {
  readonly page: string;
  readonly workspace: string;
}

/** The public link of one page after a command of the operator. */
export interface ControlledPage {
  readonly artifactId: string;
  readonly blocked: boolean;
  readonly workspace: string;
}

/** What the operator does with the public pages of all workspaces. */
export class PublicPageControl {
  readonly #catalog: PostgresWorkspaceCatalog;
  readonly #dependencies: PublicPageControlDependencies;
  readonly #reports: PostgresPublicLinkReportRepository;

  constructor(dependencies: PublicPageControlDependencies) {
    this.#catalog = new PostgresWorkspaceCatalog(dependencies.database);
    this.#dependencies = dependencies;
    this.#reports = new PostgresPublicLinkReportRepository(dependencies.database);
  }

  /** Read the reports of each workspace, the newest one first. */
  async listReports(): Promise<readonly OperatorReport[]> {
    const {serviceOrigin} = this.#dependencies;
    const found = await Effect.runPromise(Effect.forEach(
      await this.#catalog.list(),
      ({installationId, name}) => Effect.promise(async () =>
        (await this.#reports.list(installationId, {
          dismissed: true,
          limit: maximumReportsOfOneWorkspace,
        })).map((report) => Object.assign(report, {
          page: `${workspaceOrigin(serviceOrigin, name)}/artifacts/${report.artifactId}`,
          workspace: name,
        }))),
    ));
    return found.flat().toSorted((one, other) =>
      other.createdAt.localeCompare(one.createdAt));
  }

  /** Close and block the public link. An admin of the workspace cannot end it. */
  async block(address: string): Promise<ControlledPage> {
    const {blocks, change, page} = await this.#find(address);
    if (!await blocks.block(change)) throw unknownPage(address);
    return {...page, blocked: true};
  }

  /** End the block of the operator. A block of an admin stays. */
  async unblock(address: string): Promise<ControlledPage> {
    const {blocks, change, page} = await this.#find(address);
    const result = await blocks.unblock(change);
    if (result === "not_blocked") {
      throw new Error("The operator did not block this page.");
    }
    return {...page, blocked: result === "other_source"};
  }

  async #find(address: string): Promise<{
    readonly blocks: PublicLinkBlockRepository;
    readonly change: ChangePublicLinkBlock;
    readonly page: Omit<ControlledPage, "blocked">;
  }> {
    const {contentDomain, now = () => new Date(), serviceOrigin} = this.#dependencies;
    const found = await findAddressedPage({
      catalog: this.#catalog,
      domains: {content: contentDomain, workspaces: new URL(serviceOrigin).hostname},
      reports: this.#reports,
    }, address);
    if (found === null) throw unknownPage(address);
    const {artifactId, projectId, workspace} = found;
    return {
      blocks: this.#blocksOf(workspace),
      change: {
        artifactId,
        changedAt: now().toISOString(),
        principalId: null,
        projectId,
        source: publicLinkBlockSources.service,
      },
      page: {artifactId, workspace: workspace.name},
    };
  }

  #blocksOf({installationId}: Workspace): PublicLinkBlockRepository {
    return createPublicLinkBlockRepository(
      (statements) => this.#dependencies.database.run(Effect.gen(function*() {
        const sql = yield* SqlClient;
        return yield* sql.withTransaction(Effect.andThen(
          enterInstallation(installationId),
          runStatements(statements),
        ));
      })),
      installationId,
    );
  }
}

function unknownPage(address: string): Error {
  return new Error(`No active workspace has the page ${address}.`);
}
