// SPDX-License-Identifier: AGPL-3.0-only
//
// zod makes its object checks faster with `new Function`. The page's content
// security policy forbids that, and each try is a reported violation. Import
// this module before any module that makes a schema: zod reads the setting at
// that moment.

import { config } from "zod";

config({ jitless: true });
