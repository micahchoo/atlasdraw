// SPDX-License-Identifier: AGPL-3.0-only
//
// Code of the app as the text of an inline script, for index.html. It runs
// before the entry script is here, and every visitor downloads it with the
// page: keep what it imports small.
//
// Runs in Node, at build time.

import path from "node:path";

import { build } from "esbuild";

export interface InlineScriptOptions {
  /** The path the build serves under. */
  base: string;
  /** The browsers of the build, as Vite resolves `build.target`. */
  target?: string | string[];
}

/** `contents` with its imports, which are relative to this folder. */
export async function inlineScript(
  contents: string,
  { base, target }: InlineScriptOptions,
): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: __dirname },
    // For appBase() in routes.ts.
    define: { "import.meta.env.BASE_URL": JSON.stringify(base) },
    // For one file of it by its path, as in vite.config.ts.
    alias: {
      "@atlasdraw/element": path.resolve(
        __dirname,
        "../../../../packages/element/src",
      ),
    },
    bundle: true,
    format: "iife",
    minify: true,
    target,
    write: false,
  });
  return outputFiles[0].text.trim();
}
