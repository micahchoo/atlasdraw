// SPDX-License-Identifier: AGPL-3.0-only
// The autosave's state for the editor's views: one store per session.

import { beforeEach, describe, expect, it } from "vitest";

import { createPersistenceState } from "./persistenceState";

let persistence = createPersistenceState();

describe("persistence state", () => {
  beforeEach(() => {
    persistence = createPersistenceState();
  });

  it("two sessions never share their save state", () => {
    const other = createPersistenceState();
    persistence.getState().setLastSavedAt(1);
    persistence.getState().setReadOnly(true);
    expect(other.getState().lastSavedAt).toBe(null);
    expect(other.getState().readOnly).toBe(false);
  });
});
