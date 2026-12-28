import {build, type BuildOptions} from "esbuild";
import type {Plugin} from "vite";

import {type BundledFiles, licenseBanner} from "./open-source-licenses-plugin.ts";

const virtualModule = "virtual:page-runtime";
const resolvedModule = "\0" + virtualModule;

const sourceFile = (path: string): string =>
  new URL(`./src/${path}`, import.meta.url).pathname;

/** `/.artifactserver/runtime.js` on each content host. */
const pageRuntime = {
  entryPoints: [sourceFile("page-runtime/page-runtime.ts")],
  fileName: "page-runtime.js",
};

/**
 * `/page-test.js` on the application origin. It contains rules of the server,
 * so it needs a replacement for two functions of Node.js.
 */
const pageTest = {
  alias: {"node:crypto": sourceFile("page-test/node-crypto.ts")},
  banner: {js: licenseBanner},
  entryPoints: [sourceFile("page-test/page-test.ts")],
  fileName: "page-test.js",
  inject: [sourceFile("page-test/node-buffer.ts")],
};

/** A script of a page, with the file name that the server reads. */
interface PageScript extends BuildOptions {
  readonly fileName: string;
}

async function compile(
  {fileName, ...options}: PageScript,
  bundledFiles: BundledFiles,
): Promise<string> {
  const {metafile, outputFiles} = await build({
    ...options,
    bundle: true,
    format: "iife",
    legalComments: "none",
    metafile: true,
    minify: true,
    platform: "browser",
    target: "es2022",
    write: false,
  });
  bundledFiles.addFromEsbuild(metafile);
  const [script] = outputFiles;
  if (script === undefined) throw new Error(`The build produced no ${fileName}.`);
  return script.text;
}

/**
 * A page names its script in its own HTML, so each one is a classic script with
 * a fixed name. It shares no chunk with Review, because it runs in the
 * untrusted page.
 *
 * The review frame also imports the text of the page runtime from
 * `virtual:page-runtime`, to put it in the page that it mounts.
 */
export function pageRuntimePlugin(bundledFiles: BundledFiles): Plugin {
  return {
    async generateBundle() {
      const scripts = await Promise.all([pageRuntime, pageTest].map(async (script) => ({
        fileName: script.fileName,
        source: await compile(script, bundledFiles),
      })));
      for (const script of scripts) this.emitFile({...script, type: "asset"});
    },
    async load(id) {
      if (id !== resolvedModule) return null;
      return `export default ${JSON.stringify(await compile(pageRuntime, bundledFiles))};`;
    },
    name: "page-runtime",
    resolveId(id) {
      return id === virtualModule ? resolvedModule : null;
    },
  };
}
