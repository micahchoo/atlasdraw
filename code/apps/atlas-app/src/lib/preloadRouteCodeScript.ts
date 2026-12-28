// SPDX-License-Identifier: AGPL-3.0-only
//
// preloadRouteCode.ts as the text of an inline script. vite.config.ts puts it
// in index.html.
//
// Runs in Node, at build time.

import { loadAppConfig } from "../config/app-config";

import { inlineScript } from "./inlineScript";

import type { InlineScriptOptions } from "./inlineScript";
import type { RouteCode } from "./preloadRouteCode";

export interface PreloadRouteCodeInputs extends InlineScriptOptions {
  /** The VITE_* variables of the build. */
  env: Readonly<Record<string, string | undefined>>;
  code: RouteCode;
}

export function preloadRouteCodeScript({
  env,
  code,
  ...options
}: PreloadRouteCodeInputs): Promise<string> {
  const { embedEnabled } = loadAppConfig(env);
  return inlineScript(
    `import { preloadRouteCode } from "./preloadRouteCode";` +
      `preloadRouteCode(${JSON.stringify({ embedEnabled, ...code })});`,
    options,
  );
}
