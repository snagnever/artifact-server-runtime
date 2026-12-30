import {randomUUID} from "node:crypto";

import {normalizeMemberEmail} from "../application/installation-access.js";
import type {WorkspaceReportAccess} from "../application/workspace-access.js";
import {AuthorizationDenied, IdentityNotFound} from "../core/errors.js";
import {
  isHumanAdministrator,
  isInteractiveSessionPrincipal,
  type Principal,
} from "../core/identity.js";
import {
  maximumReportDetailsLength,
  type PageAddress,
  type PublicLinkReport,
  type PublicLinkReportReason,
  readPageAddress,
} from "../core/public-link-report.js";
import type {Workspace} from "../core/workspace.js";
import type {
  AddressedPage,
  PostgresPublicLinkReportRepository,
} from "../storage/postgres-public-link-report-repository.js";
import type {PostgresWorkspaceCatalog} from "../storage/postgres-workspace-catalog.js";

const maximumListedReports = 100;

/** What a visitor writes in the form. */
export interface ReportForm {
  readonly details: string;
  readonly email: string;
  readonly page: string;
  readonly reason: PublicLinkReportReason;
}

/** Why the form comes back to the visitor. */
export type ReportRefusal = "details" | "email" | "page";

export interface PublicPageFinder {
  readonly catalog: Pick<PostgresWorkspaceCatalog, "findByContentToken" | "findByName">;
  readonly domains: {readonly content: string; readonly workspaces: string};
  readonly reports: PostgresPublicLinkReportRepository;
}

/** Find the workspace and the live artifact of an address. */
export async function findAddressedPage(
  {catalog, domains, reports}: PublicPageFinder,
  value: string,
): Promise<(AddressedPage & {readonly workspace: Workspace}) | null> {
  const address = readPageAddress(value, domains);
  const workspace = address === null ? null : await workspaceOf(catalog, address);
  if (address === null || workspace === null) return null;
  const page = await reports.findPage(workspace.installationId, address);
  return page === null ? null : {...page, workspace};
}

function workspaceOf(
  catalog: PublicPageFinder["catalog"],
  address: PageAddress,
): Promise<Workspace | null> {
  return address.kind === "artifact"
    ? catalog.findByName(address.workspace)
    : catalog.findByContentToken(address.contentToken);
}

/**
 * Keep the report of a visitor, who needs no account. The answer for a private
 * page is the answer for an unknown one.
 */
export async function submitReport(
  finder: PublicPageFinder,
  now: Date,
  form: ReportForm,
): Promise<"received" | ReportRefusal> {
  // A form sends each new line as two characters.
  const details = form.details.replaceAll("\r\n", "\n").trim();
  if (details === "" || details.length > maximumReportDetailsLength) return "details";
  const email = form.email.trim();
  const reporterEmail = email === "" ? null : normalizeMemberEmail(email);
  if (email !== "" && reporterEmail === null) return "email";
  const page = await findAddressedPage(finder, form.page);
  if (page === null || !page.opensPublicly) return "page";
  await finder.reports.create({
    artifactId: page.artifactId,
    details,
    id: `report_${randomUUID()}`,
    installationId: page.workspace.installationId,
    now,
    reason: form.reason,
    reporterEmail,
  });
  return "received";
}

/** The reports that the admins of one workspace read and dismiss. */
export class WorkspaceReports implements WorkspaceReportAccess {
  readonly #clock: {readonly now: () => Date};
  readonly #installationId: string;
  readonly #reports: PostgresPublicLinkReportRepository;

  constructor(
    reports: PostgresPublicLinkReportRepository,
    installationId: string,
    clock: {readonly now: () => Date},
  ) {
    this.#clock = clock;
    this.#installationId = installationId;
    this.#reports = reports;
  }

  async list(principal: Principal): Promise<readonly PublicLinkReport[]> {
    this.#requireAdministrator(principal);
    const reports = await this.#reports.list(this.#installationId, {
      dismissed: false,
      limit: maximumListedReports,
    });
    // Only the operator reads the email of the visitor.
    return reports.map(({dismissedAt: _dismissedAt, reporterEmail: _email, ...report}) =>
      report);
  }

  async dismiss(principal: Principal, reportId: string): Promise<void> {
    this.#requireAdministrator(principal);
    const dismissed = await this.#reports.dismiss({
      id: reportId,
      installationId: this.#installationId,
      now: this.#clock.now(),
      principalId: principal.id,
    });
    if (!dismissed) {
      throw new IdentityNotFound({message: "This report does not exist any more."});
    }
  }

  /** Only a person with a login reads the reports. A key of an agent does not. */
  #requireAdministrator(principal: Principal): void {
    if (
      principal.installationId !== this.#installationId ||
      !isInteractiveSessionPrincipal(principal) ||
      !isHumanAdministrator(principal)
    ) {
      throw new AuthorizationDenied({
        message: "Only an admin or an owner with a login reads the reports.",
      });
    }
  }
}
