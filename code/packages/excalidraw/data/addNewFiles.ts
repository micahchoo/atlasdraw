import { MIME_TYPES } from "@atlasdraw/common";
import { normalizeSVG } from "@atlasdraw/element";

// Not from ./blob: that reaches the export code, and the read-only scene, which
// has no use for it, would download it.
import { base64ToString, stringToBase64, toByteString } from "./encode";

import type { BinaryFileData, BinaryFiles, DataURL } from "../types";

/** The SVG's data URL with the size and namespace a browser needs to draw it. */
const normalizeSVGDataURL = (dataURL: DataURL): DataURL => {
  const svg = base64ToString(dataURL.slice(dataURL.indexOf(",") + 1));
  return `data:${MIME_TYPES.svg};base64,${stringToBase64(
    toByteString(normalizeSVG(svg)),
    true,
  )}` as DataURL;
};

/**
 * The files of `current` and those of `files` that it does not have. A file
 * it already has is not updated. An SVG is made drawable.
 */
export const addNewFiles = (
  current: BinaryFiles,
  files: BinaryFiles | BinaryFileData[],
): { files: BinaryFiles; addedFiles: BinaryFiles } => {
  const nextFiles = { ...current };
  const addedFiles: BinaryFiles = {};

  const _files = Array.isArray(files) ? files : Object.values(files);

  for (const fileData of _files) {
    if (nextFiles[fileData.id]) {
      continue;
    }

    addedFiles[fileData.id] = fileData;
    nextFiles[fileData.id] = fileData;

    if (fileData.mimeType === MIME_TYPES.svg) {
      try {
        const restoredDataURL = normalizeSVGDataURL(fileData.dataURL);
        if (fileData.dataURL !== restoredDataURL) {
          // bump version so persistence layer can update the store
          fileData.version = (fileData.version ?? 1) + 1;
          fileData.dataURL = restoredDataURL;
        }
      } catch (error) {
        console.error(error);
      }
    }
  }

  return { files: nextFiles, addedFiles };
};
