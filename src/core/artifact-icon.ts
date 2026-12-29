/**
 * The icons that a page can choose for its row in a list. Each name is a name
 * of Lucide, and an agent selects one from the subject of the page.
 */
export const artifactIcons = [
  "book-open", "briefcase", "bug", "building", "calculator", "calendar", "camera", "car",
  "chart-column", "clock", "cloud", "code", "cpu", "database", "dumbbell", "file-text",
  "film", "flask-conical", "gamepad-2", "gift", "globe", "graduation-cap", "handshake",
  "heart-pulse", "house", "leaf", "lightbulb", "list-checks", "mail", "map", "megaphone",
  "message-circle", "music", "newspaper", "package", "palette", "paw-print", "plane",
  "presentation", "receipt", "rocket", "scale", "server", "shield", "shopping-cart",
  "target", "terminal", "trophy", "truck", "users", "utensils", "vote", "wallet", "wrench",
] as const;

/** The name of one icon of the list. */
export type ArtifactIcon = (typeof artifactIcons)[number];

/** Find the icon with this name, without regard to case. Returns null for another name. */
export function artifactIconNamed(name: string): ArtifactIcon | null {
  const wanted = name.trim().toLowerCase();
  return artifactIcons.find((icon) => icon === wanted) ?? null;
}
