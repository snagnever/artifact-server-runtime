import {z} from "zod";

import type {ArtifactVersion, Project, ReviewMode} from "@/api/client";

import {projectName} from "./project-name.ts";

/** One canonical settings destination inside the Artifact Server application. */
export type SettingsRoute =
  | {readonly kind: "home"}
  | {readonly kind: "projects"}
  | {readonly kind: "project"; readonly projectId: string}
  | {readonly kind: "mcp"}
  | {readonly kind: "help"}
  | {readonly kind: "licenses"}
  | {readonly kind: "webmcp"}
  | {readonly kind: "members"}
  | {readonly kind: "apiKeys"}
  | {readonly kind: "publicLinks"}
  | {readonly kind: "statistics"}
  | {readonly kind: "appearance"}
  | {readonly kind: "notFound"};

/** Return whether the current document path belongs to the settings mode. */
export function isSettingsPath(pathname: string): boolean {
  return pathname === "/review/settings"
    || pathname.startsWith("/review/settings/");
}

/** The first steps of a person: connect an AI, or see an example. */
export const startAddress = "/review/start";

/** Return whether the current document path is the page with the first steps. */
export function isStartPath(pathname: string): boolean {
  return pathname === startAddress || pathname === `${startAddress}/`;
}

/** Parse one refresh-safe settings URL without guessing a missing identity. */
export function parseSettingsRoute(pathname: string): SettingsRoute {
  if (pathname === "/review/settings" || pathname === "/review/settings/") {
    return {kind: "home"};
  }
  const segments = pathname.split("/").filter((segment) => segment !== "");
  if (segments[0] !== "review" || segments[1] !== "settings") {
    return {kind: "notFound"};
  }
  if (segments.length === 3) {
    switch (segments[2]) {
      case "projects":
        return {kind: "projects"};
      case "mcp":
        return {kind: "mcp"};
      case "help":
        return {kind: "help"};
      case "licenses":
        return {kind: "licenses"};
      case "webmcp":
        return {kind: "webmcp"};
      case "members":
        return {kind: "members"};
      case "api-keys":
        return {kind: "apiKeys"};
      case "public-links":
        return {kind: "publicLinks"};
      case "statistics":
        return {kind: "statistics"};
      case "appearance":
        return {kind: "appearance"};
      default:
        return {kind: "notFound"};
    }
  }
  if (segments.length === 4 && segments[2] === "projects") {
    const projectId = parsePathSegment(segments[3]);
    return projectId === null
      ? {kind: "notFound"}
      : {kind: "project", projectId};
  }
  return {kind: "notFound"};
}

/** The library of one project. */
export function projectAddress(projectId: string): string {
  return `/review?${new URLSearchParams({project: projectId}).toString()}`;
}

/** Build the canonical settings URL for one project. */
export function projectSettingsHref(projectId: string): string {
  return `/review/settings/projects/${encodeURIComponent(projectId)}`;
}

function parsePathSegment(segment: string | undefined): string | null {
  if (segment === undefined || segment === "") return null;
  try {
    const decoded = decodeURIComponent(segment);
    return decoded === "" || decoded.includes("/") ? null : decoded;
  } catch {
    return null;
  }
}

interface ReviewLocation {
  readonly artifactId: string | null;
  readonly mode: ReviewMode | null;
  readonly path: string | null;
  readonly projectId: string | null;
  readonly versionId: string | null;
  readonly view: "focus" | null;
}

export function readReviewLocation(query = window.location.search): ReviewLocation {
  const search = new URLSearchParams(query);
  const mode = search.get("mode");
  return {
    artifactId: search.get("artifact"),
    mode: mode === "annotate" || mode === "interact" ? mode : null,
    path: search.get("path"),
    projectId: search.get("project"),
    versionId: search.get("version"),
    view: search.get("view") === "focus" ? "focus" : null,
  };
}

/** Build one Review address, with the `#name` of the page if it has one. */
export function reviewHref(location: ReviewLocation, fragment = ""): string {
  const search = new URLSearchParams();
  if (location.projectId !== null && location.projectId !== "") {
    search.set("project", location.projectId);
  }
  if (location.artifactId !== null) search.set("artifact", location.artifactId);
  if (location.mode !== null) search.set("mode", location.mode);
  if (location.versionId !== null) search.set("version", location.versionId);
  if (location.path !== null) search.set("path", location.path);
  if (location.view !== null) search.set("view", location.view);
  return `${search.size === 0 ? "/review" : `/review?${search}`}${fragment}`;
}

interface SharedLinkOptions {
  /** The `#name` of the open page, or an empty text. */
  readonly fragment: string;
  readonly mode: ReviewMode | null;
  /** A file other than the entry file, or null. */
  readonly path: string | null;
}

/** The one address of an artifact with the options of the person who shares it. */
export function artifactLink(link: string, {fragment, mode, path}: SharedLinkOptions): string {
  const address = new URL(link);
  if (mode !== null) address.searchParams.set("mode", mode);
  if (path !== null) address.searchParams.set("path", path);
  address.hash = fragment;
  return address.toString();
}

/** The address of one version, which never shows another one. */
export function exactReviewLink(
  {version}: Pick<ArtifactVersion, "version">,
  {fragment, mode, path}: SharedLinkOptions,
): string {
  return new URL(reviewHref({
    artifactId: version.artifactId,
    mode,
    path,
    projectId: version.projectId,
    versionId: version.id,
    view: "focus",
  }, fragment), window.location.origin).toString();
}

/** Read the artifact of an installed window, or null for each other address. */
export function readApplicationArtifactId(pathname = window.location.pathname): string | null {
  const [, area, artifactId, ...rest] = pathname.split("/");
  return area === "app" && rest.length === 0 ? parsePathSegment(artifactId) : null;
}

/** The address of the window that a person installs for one artifact. */
export function applicationHref(projectId: string, artifactId: string): string {
  return `/app/${encodeURIComponent(artifactId)}?${new URLSearchParams({project: projectId})}`;
}

const returnKey = "artifact-review-return-url";
const reviewReturn = z.object({
  href: z.string(),
  principalId: z.string(),
  file: z.string().nullable(),
  number: z.number().int().positive().nullable(),
});

/** Keep one checked Review destination per tab. Never store arbitrary query parameters. */
export function rememberReview(destination: z.infer<typeof reviewReturn>): void {
  try {
    window.sessionStorage.setItem(returnKey, JSON.stringify(destination));
  } catch {
    // The address bar still tracks Review when site storage is disabled.
  }
}

export function forgetReview(): void {
  try {
    window.sessionStorage.removeItem(returnKey);
  } catch {
    // A sign-out must still complete when site storage is disabled.
  }
}

export function reviewDestination(principalId: string, projects: readonly Project[]) {
  const home = {href: "/review", context: null};
  try {
    const stored = window.sessionStorage.getItem(returnKey);
    if (stored === null) return home;
    const saved = reviewReturn.parse(JSON.parse(stored));
    if (saved.principalId !== principalId) return home;
    const {hash, search} = new URL(saved.href, window.location.origin);
    const location = readReviewLocation(search);
    const project = projects.find(({id}) => id === location.projectId);
    // Accept only exact URLs Review itself can construct.
    const href = reviewHref(location, hash);
    if (project === undefined || href !== saved.href) return home;
    const context = saved.number === null || saved.file === null
      ? projectName(project)
      : `v${saved.number} · ${saved.file}`;
    return {href, context};
  } catch {
    return home;
  }
}
