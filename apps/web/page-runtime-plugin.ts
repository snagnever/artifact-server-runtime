import {build} from "esbuild";
import type {Plugin} from "vite";

const sourceFile = (path: string): string =>
  new URL(`./src/${path}`, import.meta.url).pathname;

/** The scripts of a page, with the file name that the server reads. */
const pageScripts = [
  // `/.artifactserver/runtime.js` on each content host.
  {
    entryPoints: [sourceFile("page-runtime/page-runtime.ts")],
    fileName: "page-runtime.js",
  },
  // `/page-test.js` on the application origin. It contains rules of the server,
  // so it needs a replacement for two functions of Node.js.
  {
    alias: {"node:crypto": sourceFile("page-test/node-crypto.ts")},
    entryPoints: [sourceFile("page-test/page-test.ts")],
    fileName: "page-test.js",
    inject: [sourceFile("page-test/node-buffer.ts")],
  },
];

/**
 * A page names its script in its own HTML, so each one is a classic script with
 * a fixed name. It shares no chunk with Review, because it runs in the
 * untrusted page.
 */
export function pageRuntimePlugin(): Plugin {
  return {
    apply: "build",
    async generateBundle() {
      const scripts = await Promise.all(
        pageScripts.map(async ({fileName, ...options}) => {
          const {outputFiles} = await build({
            ...options,
            bundle: true,
            format: "iife",
            legalComments: "none",
            minify: true,
            platform: "browser",
            target: "es2022",
            write: false,
          });
          const [script] = outputFiles;
          if (script === undefined) throw new Error(`The build produced no ${fileName}.`);
          return {fileName, source: script.text};
        }),
      );
      for (const script of scripts) this.emitFile({...script, type: "asset"});
    },
    name: "page-runtime",
  };
}
