// SPDX-License-Identifier: AGPL-3.0-only
//
// warmBasemap.ts as the text of an inline script. vite.config.ts puts it in
// index.html, so a shared map asks for its streets, and shows its title in the
// boot shell, as soon as the page is here, not after the entry script. A build
// with remote basemaps off has no script, and so no early title.
//
// Runs in Node, at build time.

import { build } from "esbuild";

import { loadAppConfig } from "../config/app-config";

export interface EarlyBasemapInputs {
  /** The VITE_* variables of the build. */
  env: Readonly<Record<string, string | undefined>>;
  /** The path the build serves under. */
  base: string;
  /** The browsers of the build, as Vite resolves `build.target`. */
  target?: string | string[];
  /** See warmBasemap. */
  lastCode?: string;
}

/** The script, or null when the build allows no remote basemap. */
export async function earlyBasemapScript({
  env,
  base,
  target,
  lastCode,
}: EarlyBasemapInputs): Promise<string | null> {
  const { allowRemoteBasemaps, embedEnabled } = loadAppConfig(env);
  if (!allowRemoteBasemaps) {
    return null;
  }
  const { outputFiles } = await build({
    stdin: {
      contents:
        `import { warmBasemap } from "./warmBasemap";` +
        `void warmBasemap(${JSON.stringify({ embedEnabled, lastCode })});`,
      resolveDir: __dirname,
    },
    // For appBase() in routes.ts.
    define: { "import.meta.env.BASE_URL": JSON.stringify(base) },
    bundle: true,
    format: "iife",
    minify: true,
    target,
    write: false,
  });
  return outputFiles[0].text.trim();
}
