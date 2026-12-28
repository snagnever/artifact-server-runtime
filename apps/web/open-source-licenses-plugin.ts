import {readdir, readFile} from "node:fs/promises";
import path from "node:path";

import type {Metafile} from "esbuild";
import type {Plugin} from "vite";
import {z} from "zod";

import type {
  OpenSourceLicenses,
  OpenSourcePackage,
} from "./src/review/open-source-licenses.ts";

/** The first line of each script, because the minified code has no notices. */
export const licenseBanner = "/*! Open source licenses: /licenses.txt */";

const webRoot = import.meta.dirname;
const repositoryRoot = path.resolve(webRoot, "../..");

interface LicenseFromElsewhere {
  /** The text, when the package has no license file. */
  readonly file?: string;
  /** The name, when `package.json` has none. */
  readonly license?: string;
}

const plannotatorLicense: LicenseFromElsewhere = {
  file: path.join(webRoot, "licenses/plannotator.txt"),
  license: "MIT",
};

/**
 * What some packages do not say. `licenses/README.md` has the source of each
 * text. The build stops for a package that is not here.
 */
const licensesFromElsewhere = new Map<string, LicenseFromElsewhere>([
  ["@hugeicons/core-free-icons", {
    file: path.join(webRoot, "node_modules/@hugeicons/react/LICENSE.md"),
  }],
  ["@plannotator/core", plannotatorLicense],
  ["@plannotator/ui", plannotatorLicense],
  ["khroma", {license: "MIT"}],
]);

const packageMetadataSchema = z.object({
  license: z.string().optional(),
  name: z.string(),
  version: z.string(),
});

/**
 * The files that a separate esbuild build put in the output. Vite does not see
 * the packages of these builds, so each plugin records them here.
 */
export class BundledFiles {
  readonly #files = new Set<string>();

  addFromEsbuild({outputs}: Metafile): void {
    for (const {inputs} of Object.values(outputs)) {
      for (const [file, {bytesInOutput}] of Object.entries(inputs)) {
        if (bytesInOutput > 0) this.#files.add(path.resolve(file));
      }
    }
  }

  addPackage(name: string): void {
    this.#files.add(path.join(webRoot, "node_modules", name, "package.json"));
  }

  [Symbol.iterator](): Iterator<string> {
    return this.#files.values();
  }
}

/** The directory of the installed package that has a file, or null for our own files. */
function packageDirectory(file: string): string | null {
  return /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/u.exec(file.replaceAll("\\", "/"))?.[0] ?? null;
}

/**
 * The packages that our stylesheets import. Tailwind replaces these imports
 * before Vite can see them.
 */
async function stylesheetPackages(stylesheet: string): Promise<readonly string[]> {
  const css = await readFile(stylesheet, "utf8");
  const imports = [...css.matchAll(/^@import "([^"]+)"/gmu)].map(([, target = ""]) => target);
  const nested = await Promise.all(imports.map(async (target) => {
    if (target.startsWith(".")) {
      return stylesheetPackages(path.resolve(path.dirname(stylesheet), target));
    }
    const name = /^(?:@[^/]+\/)?[^/]+/u.exec(target)?.[0] ?? target;
    return [path.join(webRoot, "node_modules", name, "package.json")];
  }));
  return nested.flat();
}

/** Read the name, the version, and the complete license of one installed package. */
async function readPackage(directory: string): Promise<OpenSourcePackage> {
  const metadata = packageMetadataSchema.parse(
    JSON.parse(await readFile(path.join(directory, "package.json"), "utf8")),
  );
  const files = (await readdir(directory))
    .filter((file) => /^(?:licen[cs]e|copying|notice)(?:[.-]|$)/iu.test(file))
    .toSorted((left, right) => left.localeCompare(right));
  const elsewhere = licensesFromElsewhere.get(metadata.name);
  const sources = files.map((file) => path.join(directory, file));
  if (sources.length === 0 && elsewhere?.file !== undefined) sources.push(elsewhere.file);
  const license = metadata.license ?? elsewhere?.license;
  if (license === undefined || sources.length === 0) {
    throw new Error(
      `${metadata.name} ${metadata.version} has no license ${license === undefined ? "name" : "file"}. Read apps/web/licenses/README.md.`,
    );
  }
  const texts = await Promise.all(sources.map((source) => readFile(source, "utf8")));
  return {
    license: license.replace(/^\((.*)\)$/u, "$1"),
    name: metadata.name,
    text: joinTexts(texts),
    version: metadata.version,
  };
}

const separator = "-".repeat(72);

function joinTexts(texts: readonly string[]): string {
  return texts.map((text) => text.replaceAll("\r\n", "\n").trim()).join(`\n\n${separator}\n\n`);
}

/** Read each package one time, in the order of the names. */
async function readPackages(files: Iterable<string>): Promise<readonly OpenSourcePackage[]> {
  const directories = new Set([...files].flatMap((file) => packageDirectory(file) ?? []));
  const packages = new Map<string, OpenSourcePackage>();
  for (const item of await Promise.all([...directories].map(readPackage))) {
    packages.set(`${item.name}@${item.version}`, item);
  }
  return [...packages.values()].toSorted((left, right) =>
    left.name.localeCompare(right.name, "en") || left.version.localeCompare(right.version, "en"));
}

function plainText({original, packages}: OpenSourceLicenses): string {
  const sections = [
    `Artifact Lib is based on Artifact Server\nhttps://github.com/plannotator/artifact-server\n\n${original}`,
    ...packages.map(({license, name, text, version}) => `${name} ${version} (${license})\n\n${text}`),
  ];
  return `${sections.join(`\n\n${"=".repeat(72)}\n\n`)}\n`;
}

/**
 * Put the licenses of all the packages that a browser receives in the build:
 * `licenses.json` for the screen in Help, and `licenses.txt` for a person who
 * reads the files.
 */
export function openSourceLicensesPlugin(bundledFiles: BundledFiles): Plugin {
  return {
    apply: "build",
    generateBundle: {
      async handler(_options, bundle) {
        const files = new Set(bundledFiles);
        for (const output of Object.values(bundle)) {
          if (output.type === "asset") {
            for (const file of output.originalFileNames) files.add(path.resolve(webRoot, file));
            continue;
          }
          for (const file of Object.keys(output.modules)) files.add(file);
        }
        const stylesheets = [...this.getModuleIds()].filter((file) =>
          file.endsWith(".css") && packageDirectory(file) === null);
        for (const file of (await Promise.all(stylesheets.map(stylesheetPackages))).flat()) {
          files.add(file);
        }
        const licenses: OpenSourceLicenses = {
          original: joinTexts(await Promise.all(["LICENSE-MIT", "LICENSE-APACHE"].map((file) =>
            readFile(path.join(repositoryRoot, file), "utf8")))),
          packages: await readPackages(files),
        };
        this.emitFile({fileName: "licenses.json", source: JSON.stringify(licenses), type: "asset"});
        this.emitFile({fileName: "licenses.txt", source: plainText(licenses), type: "asset"});
      },
      order: "post",
    },
    name: "open-source-licenses",
  };
}
