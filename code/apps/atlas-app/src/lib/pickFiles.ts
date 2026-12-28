// SPDX-License-Identifier: AGPL-3.0-only
//
// Ask the user for files with the browser's file picker.

/**
 * Show the file picker for the types in `accept`. Resolves with the picked
 * files, none when the user cancels. The input is removed either way.
 *
 * A type missing from `accept` is hidden in the picker, even when a drop of
 * that file would work.
 */
export function pickFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = accept;
    input.style.display = "none";
    const settle = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () =>
      settle(Array.from(input.files ?? [])),
    );
    input.addEventListener("cancel", () => settle([]));
    document.body.appendChild(input);
    input.click();
  });
}
