import {build} from "esbuild";
import type {Plugin} from "vite";

/** The server reads this file for `/.artifactserver/runtime.js`. */
const pageRuntimeFile = "page-runtime.js";

/**
 * Published pages load the page script from their content host. It is a classic
 * script with a fixed name, because a page names it in its own HTML, and it
 * shares no chunk with Review, because it runs in the untrusted page.
 */
export function pageRuntimePlugin(): Plugin {
  return {
    apply: "build",
    async generateBundle() {
      const result = await build({
        bundle: true,
        entryPoints: [
          new URL("./src/page-runtime/page-runtime.ts", import.meta.url).pathname,
        ],
        format: "iife",
        legalComments: "none",
        minify: true,
        platform: "browser",
        target: "es2022",
        write: false,
      });
      const [script] = result.outputFiles;
      if (script === undefined) throw new Error("The page script produced no file.");
      this.emitFile({fileName: pageRuntimeFile, source: script.text, type: "asset"});
    },
    name: "page-runtime",
  };
}
