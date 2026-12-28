// SPDX-License-Identifier: AGPL-3.0-only
//
// An import stays with the map it was started in. The session, the document,
// the drawing and the import pipeline are real; only the address search
// service is faked, because its slow answers give the user the time to open
// another map. jsdom has no Worker, so the pipeline runs on this thread.
//
// Per .claude/rules/test-fixtures.md: this file owns its own mocks.

import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { ToastProvider } from "../components/ToastProvider";
import { testSession } from "../session/__tests__/sessionFixture";
import { answerConflict } from "../session/mapOwnership";
import {
  makeFakeExcalidraw,
  savedDocument,
} from "../state/__tests__/fixtures/documentWorld";
import {
  createDocument,
  currentDocument,
  openDocument,
} from "../state/document";
import { toFile } from "../state/documentIO";
import * as persistenceModule from "../state/persistence";
import { sceneOf } from "../state/scene";

import { usePersistenceWiring } from "./usePersistenceWiring";
import { useSessionImport } from "./useSessionImport";

import type { AtlasdrawDocument } from "@atlasdraw/data";
import type { EditorSession } from "../session/EditorSession";

/** The search service: each address waits until the test answers it. */
let answers: Array<() => void>;
const answerAll = async () => {
  answers.forEach((answer) => answer());
  await new Promise((r) => setTimeout(r, 20));
};

let session: EditorSession;

function Editor() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  useSessionImport(session, rootRef, null, false, false);
  return <div ref={rootRef} data-testid="root" />;
}

function csv(name: string): File {
  const text = "name,address\nAna,1 First St\nBo,2 Second St\n";
  return Object.assign(new File([text], name), {
    text: () => Promise.resolve(text),
  });
}

function drop(...files: File[]) {
  fireEvent.drop(screen.getByTestId("root"), { dataTransfer: { files } });
}

const labels = () =>
  currentDocument()
    .snapshot()
    .overlays.map((o) => o.label);

const fx = makeFakeExcalidraw();

beforeEach(() => {
  answers = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise((resolve) => {
          answers.push(() =>
            resolve(
              new Response(
                JSON.stringify({
                  type: "FeatureCollection",
                  features: [
                    {
                      type: "Feature",
                      properties: {},
                      geometry: { type: "Point", coordinates: [10, 20] },
                    },
                  ],
                }),
              ),
            ),
          );
        }),
    ),
  );
  session = testSession();
  session.view.getState().setApi(fx.api);
  session.view.setState({ ask: vi.fn(async () => true) });
  openDocument(createDocument({ title: "Clients" }, sceneOf(fx.api)));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const renderEditor = () =>
  render(
    <ToastProvider>
      <Editor />
    </ToastProvider>,
  );

describe("an import that is still running when another map opens", () => {
  it("adds nothing to the other map, and says so", async () => {
    renderEditor();
    drop(csv("clients.csv"));
    await waitFor(() => expect(answers).toHaveLength(2));

    openDocument(createDocument({ title: "Picnic" }));

    await screen.findByText(
      "clients.csv was not imported: you opened another map",
    );
    await answerAll();
    expect(labels()).toEqual([]);
    expect(screen.queryByText(/places imported/)).toBeNull();
  });

  it("starts none of the files that wait their turn", async () => {
    renderEditor();
    drop(csv("clients.csv"), csv("staff.csv"));
    await waitFor(() => expect(answers).toHaveLength(2));

    openDocument(createDocument({ title: "Picnic" }));

    await screen.findByText(
      "2 files were not imported: you opened another map",
    );
    expect(session.view.getState().ask).toHaveBeenCalledTimes(1);
  });

  it("sends no address when the map changed before the user said yes", async () => {
    let yes: () => void = () => {};
    const ask = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          yes = () => resolve(true);
        }),
    );
    session.view.setState({ ask });
    renderEditor();
    drop(csv("clients.csv"));
    await waitFor(() => expect(ask).toHaveBeenCalled());

    openDocument(createDocument({ title: "Picnic" }));
    yes();

    await screen.findByText(
      "clients.csv was not imported: you opened another map",
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("an import goes on when the user did not leave the map", () => {
  const finish = async () => {
    await answerAll();
    await screen.findByText("clients.csv: 2 places imported");
  };

  it("'Keep both' gives the open map a new id: the import goes into it", async () => {
    renderEditor();
    drop(csv("clients.csv"));
    await waitFor(() => expect(answers).toHaveLength(2));

    const before = currentDocument();
    session.view.setState({ ask: vi.fn(async () => false) });
    await answerConflict(
      session,
      { save: vi.fn(), claim: vi.fn() } as never,
      {
        kind: "conflict",
        stored: { revision: 4, updatedAt: "2026-06-01T00:00:00.000Z" },
      },
      toFile(before),
    );
    expect(currentDocument().id).not.toBe(before.id);

    await finish();
    expect(labels()).toEqual(["clients.csv"]);
  });

  it("the saved map opens after the editor starts: the import goes into it", async () => {
    let load: (doc: AtlasdrawDocument) => void = () => {};
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue({
      load: () =>
        new Promise((resolve) => {
          load = resolve;
        }),
      claim: () => new Promise(() => {}),
      save: async () => ({ kind: "saved", revision: 1 }),
      close: async () => {},
    } as never);
    const notify = { error: vi.fn() };
    function Booting() {
      usePersistenceWiring(session, fx.api, notify);
      return <Editor />;
    }
    render(
      <ToastProvider>
        <Booting />
      </ToastProvider>,
    );
    drop(csv("clients.csv"));
    await waitFor(() => expect(answers).toHaveLength(2));

    const saved = savedDocument();
    load(saved);
    await waitFor(() => expect(currentDocument().id).toBe(saved.manifest.id));

    await finish();
    expect(labels()).toContain("clients.csv");
  });
});

describe("an import in a read-only tab", () => {
  it("adds nothing, and says why", async () => {
    session.persistence.getState().setReadOnly(true);
    renderEditor();
    drop(csv("clients.csv"));

    await screen.findByText(
      "clients.csv was not imported. This tab is read-only. Reload it to edit here.",
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(labels()).toEqual([]);
  });

  it("adds nothing when another tab took the map while it ran", async () => {
    renderEditor();
    drop(csv("clients.csv"));
    await waitFor(() => expect(answers).toHaveLength(2));

    session.persistence.getState().setReadOnly(true);
    await answerAll();

    await screen.findByText(
      "clients.csv was not imported. This tab is read-only. Reload it to edit here.",
    );
    expect(labels()).toEqual([]);
  });
});
