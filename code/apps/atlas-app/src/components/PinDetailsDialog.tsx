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
// A photo is shrunk when it is picked (lib/pinPhoto.ts); the map keeps only
// the small copy, under Excalidraw's file cap. It becomes a file of the
// drawing, so it travels with the map and loads from no other host.
// Shrinking takes a moment, so a save waits for the photo.
//
// When the page is hidden or left, the typed words go on the pin at once, so
// they are saved (useCommitOnLeave). The form stays open: a phone hides the
// page while the user picks a photo or copies a link. Cancel then takes the
// words, and a dropped pin, off again.

import { useEffect, useId, useRef, useState } from "react";

import { LIMITS } from "@atlasdraw/data";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw/types";

import { useCommitOnLeave } from "../hooks/useCommitOnLeave";
import { shrinkPhoto } from "../lib/pinPhoto";
import {
  PIN_LIMITS,
  discardPin,
  keepPin,
  photoUrlOf,
  readPinDetails,
  removeKeptPin,
  safeLink,
  setPinDetails,
  type PinPhoto,
} from "../state/pinDetails";
import { READ_ONLY_REASON } from "../state/persistenceState";

import styles from "../styles/PinDetailsDialog.module.css";

import { Button } from "./Button";
import { Modal } from "./Modal";

export interface PinDetailsDialogProps {
  api: ExcalidrawImperativeAPI;
  pinId: string;
  /** The pin was just placed: Cancel takes it away, Save keeps it. */
  dropped?: boolean;
  /** Another tab took the map while the dialog was open: Save is refused. */
  readOnly?: boolean;
  onClose: () => void;
}

const tooLarge = (cap: number) =>
  `The photo is too large. The limit is ${cap / (1 << 20)} MB.`;

/** A picked file as a small photo, or the reason it is refused. */
async function readPhoto(file: File): Promise<PinPhoto | string> {
  if (!file.type.startsWith("image/")) {
    return "Pick an image file (PNG, JPEG, WebP or GIF).";
  }
  if (file.size > LIMITS.import) {
    return tooLarge(LIMITS.import);
  }
  try {
    const small = await shrinkPhoto(file);
    if (small.size > LIMITS.image) {
      return tooLarge(LIMITS.image);
    }
    const dataURL = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(small);
    });
    return {
      id: `pin-photo-${crypto.randomUUID()}`,
      mimeType: small.type,
      dataURL,
    };
  } catch {
    return "The photo could not be read.";
  }
}

export function PinDetailsDialog({
  api,
  pinId,
  dropped = false,
  readOnly = false,
  onClose,
}: PinDetailsDialogProps) {
  const id = useId();
  // As the dialog opened: the pin itself changes when the page is left.
  const [initial] = useState(() =>
    readPinDetails(
      api.getSceneElements().find((e) => e.id === pinId)?.customData,
    ),
  );
  const [title, setTitle] = useState(initial.title ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [link, setLink] = useState(initial.link ?? "");
  const [keepPhoto, setKeepPhoto] = useState(Boolean(initial.photo));
  const [photo, setPhoto] = useState<PinPhoto | null>(null);
  /** The picked file while it is read and shrunk; `photo` is the result. */
  const [picked, setPicked] = useState<File | null>(null);
  /** The user saved while `picked` was read: save when it is done. */
  const [saveWaits, setSaveWaits] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const shownPhoto =
    photo?.dataURL ?? (keepPhoto ? photoUrlOf(initial, api.getFiles()) : null);

  const changed =
    title !== (initial.title ?? "") ||
    description !== (initial.description ?? "") ||
    link !== (initial.link ?? "") ||
    photo !== null ||
    picked !== null;

  // A second pick, Remove or Cancel ends the read before it: its result is
  // for a photo the user no longer wants.
  useEffect(() => {
    if (!picked) {
      return;
    }
    let stale = false;
    void readPhoto(picked).then((result) => {
      if (stale) {
        return;
      }
      setPicked(null);
      if (typeof result === "string") {
        setError(result);
        setSaveWaits(false);
      } else {
        setPhoto(result);
      }
    });
    return () => {
      stale = true;
    };
  }, [picked]);

  /** The page was left, so the words are on the pin already. */
  const written = useRef(false);

  const write = (href: string | undefined) => {
    if (dropped && !written.current) {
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
  };

  useCommitOnLeave(() => {
    if (!readOnly && (changed || written.current)) {
      // A link that Save would refuse, or a photo that is still read, must
      // not take the words with it.
      write(link.trim() === "" ? undefined : safeLink(link) ?? initial.link);
      written.current = true;
    }
  });

  const cancel = () => {
    if (readOnly && written.current) {
      // The words are saved, and this tab can no longer take them back.
    } else if (!dropped) {
      if (written.current) {
        setPinDetails(api, pinId, initial);
      }
    } else if (written.current) {
      removeKeptPin(api, pinId);
    } else {
      discardPin(api, pinId);
    }
    onClose();
  };

  const save = () => {
    if (readOnly) {
      // The form stays, so the words can be copied.
      setError(`Not saved. ${READ_ONLY_REASON}`);
      setSaveWaits(false);
      return;
    }
    const href = link.trim() === "" ? undefined : safeLink(link);
    if (href === null) {
      setError("The link must be a web address that starts with https://.");
      setSaveWaits(false);
      return;
    }
    if (picked) {
      setSaveWaits(true);
      return;
    }
    write(href);
    onClose();
  };

  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => {
    if (saveWaits && !picked) {
      saveNow.current();
    }
  }, [saveWaits, picked]);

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
              if (file) {
                setPicked(file);
                setError(null);
              }
            }}
          />
          {shownPhoto && (
            <Button
              data-testid="pin-details-photo-remove"
              onClick={() => {
                setPicked(null);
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
            {saveWaits ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
