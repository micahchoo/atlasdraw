// SPDX-License-Identifier: AGPL-3.0-only
//
// PinDetailsDialog — the title, description, link and photo of one pin.
//
// Surface decision (atlasdraw-ui-conventions, Rule 0): four fields and a
// file picker are a form, not a menu item, so it is a Modal like
// ShareDialog. It opens when a pin is dropped, from the Edit button of the
// pin's popup (FeaturePopup), and from the command "Edit pin details…"
// (commands.ts#tools.pin-details), which shows only while one pin is
// selected. The viewer and the embed show the details; they do not edit them.
//
// Cancel, Escape and a press beside the dialog change nothing; for a pin that
// was just dropped, that means no pin.
//
// Save writes all fields as one step of the drawing's history
// (state/pinDetails.ts#setPinDetails), so Ctrl+Z takes the edit back.
// A link must be http or https; the dialog refuses another and says why.
// A photo is an image file under Excalidraw's file cap. It becomes a file of
// the drawing, so it travels with the map and loads from no other host.

import { useId, useRef, useState } from "react";

import { LIMITS } from "@atlasdraw/data";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw/types";

import {
  PIN_LIMITS,
  discardPin,
  keepPin,
  photoUrlOf,
  readPinDetails,
  safeLink,
  setPinDetails,
  type PinPhoto,
} from "../state/pinDetails";

import styles from "../styles/PinDetailsDialog.module.css";

import { Button } from "./Button";
import { Modal } from "./Modal";

export interface PinDetailsDialogProps {
  api: ExcalidrawImperativeAPI;
  pinId: string;
  /** The pin was just placed: Cancel takes it away, Save keeps it. */
  dropped?: boolean;
  onClose: () => void;
}

/** A picked file as a data URL, or the reason it is refused. */
function readPhoto(file: File): Promise<PinPhoto | string> {
  if (!file.type.startsWith("image/")) {
    return Promise.resolve("Pick an image file (PNG, JPEG, WebP or GIF).");
  }
  if (file.size > LIMITS.image) {
    return Promise.resolve("The photo is too large. The limit is 4 MB.");
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({ mimeType: file.type, dataURL: String(reader.result) });
    reader.onerror = () => resolve("The photo could not be read.");
    reader.readAsDataURL(file);
  });
}

export function PinDetailsDialog({
  api,
  pinId,
  dropped = false,
  onClose,
}: PinDetailsDialogProps) {
  const id = useId();
  const pin = api.getSceneElements().find((e) => e.id === pinId);
  const initial = readPinDetails(pin?.customData);
  const [title, setTitle] = useState(initial.title ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [link, setLink] = useState(initial.link ?? "");
  const [keepPhoto, setKeepPhoto] = useState(Boolean(initial.photo));
  const [photo, setPhoto] = useState<PinPhoto | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const shownPhoto =
    photo?.dataURL ?? (keepPhoto ? photoUrlOf(initial, api.getFiles()) : null);

  const changed =
    title !== (initial.title ?? "") ||
    description !== (initial.description ?? "") ||
    link !== (initial.link ?? "") ||
    photo !== null;

  const cancel = () => {
    if (dropped) {
      discardPin(api, pinId);
    }
    onClose();
  };

  const save = () => {
    const href = link.trim() === "" ? undefined : safeLink(link);
    if (href === null) {
      setError("The link must be a web address that starts with https://.");
      return;
    }
    if (dropped) {
      keepPin(api, pinId);
    }
    setPinDetails(
      api,
      pinId,
      {
        title: title.trim(),
        description,
        link: href,
        photo: keepPhoto && !photo ? initial.photo : undefined,
      },
      photo ?? undefined,
    );
    onClose();
  };

  return (
    <Modal
      labelledBy={`${id}-heading`}
      onClose={cancel}
      // A press beside the dialog says "done", so it must not lose words.
      onPressBeside={changed ? save : cancel}
      scrimClassName={styles.scrim}
      scrimTestId="pin-details-dialog"
      className={styles.dialog}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        noValidate
        className={styles.form}
      >
        <h2 id={`${id}-heading`} className={styles.heading}>
          Pin details
        </h2>

        <label className={styles.label} htmlFor={`${id}-title`}>
          Title
        </label>
        <input
          id={`${id}-title`}
          className={styles.input}
          type="text"
          maxLength={PIN_LIMITS.title}
          value={title}
          data-testid="pin-details-title"
          onChange={(e) => setTitle(e.target.value)}
          autoFocus
        />

        <label className={styles.label} htmlFor={`${id}-description`}>
          Description
        </label>
        <textarea
          id={`${id}-description`}
          className={styles.input}
          rows={3}
          maxLength={PIN_LIMITS.description}
          value={description}
          data-testid="pin-details-description"
          onChange={(e) => setDescription(e.target.value)}
        />

        <label className={styles.label} htmlFor={`${id}-link`}>
          Link
        </label>
        <input
          id={`${id}-link`}
          className={styles.input}
          type="url"
          inputMode="url"
          spellCheck={false}
          placeholder="https://…"
          maxLength={PIN_LIMITS.link}
          value={link}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          data-testid="pin-details-link"
          onChange={(e) => {
            setLink(e.target.value);
            setError(null);
          }}
        />

        <span className={styles.label}>Photo</span>
        {shownPhoto && (
          <img
            className={styles.photo}
            src={shownPhoto}
            alt={title.trim() || "Pin"}
            data-testid="pin-details-photo"
          />
        )}
        <div className={styles.photoActions}>
          <Button
            data-testid="pin-details-photo-pick"
            onClick={() => photoInput.current?.click()}
          >
            {shownPhoto ? "Replace photo…" : "Add photo…"}
          </Button>
          <input
            ref={photoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            data-testid="pin-details-photo-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) {
                return;
              }
              void readPhoto(file).then((result) => {
                if (typeof result === "string") {
                  setError(result);
                } else {
                  setPhoto(result);
                  setError(null);
                }
              });
            }}
          />
          {shownPhoto && (
            <Button
              data-testid="pin-details-photo-remove"
              onClick={() => {
                setPhoto(null);
                setKeepPhoto(false);
              }}
            >
              Remove photo
            </Button>
          )}
        </div>

        {error && (
          <p
            id={`${id}-error`}
            role="alert"
            className={styles.error}
            data-testid="pin-details-error"
          >
            {error}
          </p>
        )}

        <div className={styles.actions}>
          <Button data-testid="pin-details-cancel" onClick={cancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            data-testid="pin-details-save"
          >
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
