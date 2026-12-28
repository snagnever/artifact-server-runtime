import {readFile} from "node:fs/promises";

import type {Plugin} from "vite";

import type {BundledFiles} from "./open-source-licenses-plugin.ts";

/** The directory of the build that the server reads for `/.artifactserver/fonts/`. */
const outputDirectory = "page-fonts";

/** Each family with the stylesheets of its package. */
const families = [
  {name: "@fontsource-variable/archivo", stylesheets: ["wght.css"]},
  {name: "@fontsource/barlow-condensed", stylesheets: ["400.css", "600.css", "700.css"]},
  {name: "@fontsource/courier-prime", stylesheets: ["400.css", "700.css"]},
  {name: "@fontsource-variable/fraunces", stylesheets: ["wght.css"]},
  {name: "@fontsource/ibm-plex-mono", stylesheets: ["400.css", "500.css", "600.css"]},
  {name: "@fontsource-variable/ibm-plex-sans", stylesheets: ["wght.css"]},
  {name: "@fontsource-variable/nunito-sans", stylesheets: ["wght.css"]},
  {name: "@fontsource-variable/source-serif-4", stylesheets: ["wght.css"]},
] as const;

/** One rule of a package for the Latin letters, with its comment. */
const latinRule = /\/\* (\S+-latin(?:-ext)?-(?:wght|\d+)-normal) \*\/\s*(@font-face \{[^}]+\})/gu;

const packageFile = (name: string, path: string): URL =>
  new URL(`./node_modules/${name}/${path}`, import.meta.url);

interface FontFile {
  readonly fileName: string;
  readonly source: Uint8Array;
}

interface PageFonts {
  readonly files: readonly FontFile[];
  readonly rules: readonly string[];
}

/**
 * The rules of one stylesheet, with the family name that Google Fonts uses, so
 * that a page can change between the two sources without another change.
 */
async function readStylesheet(name: string, stylesheet: string): Promise<PageFonts> {
  const css = await readFile(packageFile(name, stylesheet), "utf8");
  const matches = [...css.matchAll(latinRule)];
  if (matches.length !== 2) {
    throw new Error(`${name}/${stylesheet} must have one Latin and one extended Latin rule.`);
  }
  return {
    files: await Promise.all(matches.map(async ([, font = ""]) => ({
      fileName: `${font}.woff2`,
      source: await readFile(packageFile(name, `files/${font}.woff2`)),
    }))),
    rules: matches.map(([, font = "", rule = ""]) =>
      rule
        .replace(/src: [^;]+;/u, `src: url(${font}.woff2) format("woff2");`)
        .replace(/(font-family: '[^']+?) Variable'/u, "$1'")),
  };
}

/** The license of each family, which must stay with the font files. */
async function readLicenses(): Promise<string> {
  const licenses = await Promise.all(families.map(async ({name}) =>
    `${name}\n\n${await readFile(packageFile(name, "LICENSE"), "utf8")}`));
  return licenses.join(`\n\n${"-".repeat(72)}\n\n`);
}

/** Put the fonts that each page can use, and one stylesheet for them, in the build. */
export function pageFontsPlugin(bundledFiles: BundledFiles): Plugin {
  return {
    async generateBundle() {
      for (const {name} of families) bundledFiles.addPackage(name);
      const fonts = await Promise.all(families.flatMap(({name, stylesheets}) =>
        stylesheets.map((stylesheet) => readStylesheet(name, stylesheet))));
      const files = [
        ...fonts.flatMap((font) => font.files),
        {fileName: "fonts.css", source: `${fonts.flatMap(({rules}) => rules).join("\n")}\n`},
        {fileName: "licenses.txt", source: await readLicenses()},
      ];
      for (const {fileName, source} of files) {
        this.emitFile({fileName: `${outputDirectory}/${fileName}`, source, type: "asset"});
      }
    },
    name: "page-fonts",
  };
}
