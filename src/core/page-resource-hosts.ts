/*
 * The public hosts that a page can load code, styles, and fonts from. No
 * directive for connections, images, media, or frames uses this list.
 */

const libraryHosts = [
  "https://cdnjs.cloudflare.com",
  "https://cdn.jsdelivr.net/npm/",
  "https://unpkg.com",
] as const;

export const pageScriptHosts = [
  ...libraryHosts,
  "https://cdn.jsdelivr.net/pyodide/",
  "https://cdn.jsdelivr.net/gh/python-visualization/",
  "https://cdn.tailwindcss.com",
  "https://code.jquery.com",
  "https://cdn.plot.ly",
] as const;

export const pageStyleHosts = [...libraryHosts, "https://fonts.googleapis.com"] as const;

export const pageFontHosts = [...libraryHosts, "https://fonts.gstatic.com"] as const;
