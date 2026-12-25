// SPDX-License-Identifier: AGPL-3.0-only
//
// FeaturePopup — the attributes of the feature a click opened, next to the
// click (gap 3 in research-08: "click a feature → see its attributes").
//
// Surface decision (atlasdraw-ui-conventions, Rule 0): the attributes belong
// to one place on the map, so they show at that place. The layer panel's
// attribute preview is the other surface, and it describes a layer, not a
// feature. The popup is a transient pop-over in the z-10 band (popups and
// banners); it holds no state of its own except "show all".
//
// It also shows a pin's details (title, description, link, photo): the same
// place-bound popup. In the editor it has an Edit button, because a phone has
// no right-click menu; the viewer and the embed pass no `onEditPin`.
//
// Keys, values and a pin's fields are text nodes, never HTML: they come from
// files the user did not write. A pin's link is shown only when it is http
// or https, and opens in a new tab with no opener and no referrer. Its photo
// is shown only from the drawing's own file (a data: URL), never from
// another host.
//
// Keyboard: the popup takes the focus when it opens, Tab reaches its
// buttons, and Escape closes it and gives the focus back to where it was. A
// press anywhere outside it closes it. A pin selected in the drawing keeps
// the focus there (`takesFocus`), so Delete still removes it.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { attributeRows, type FeatureHit } from "../lib/featureHit";
import { useCopy } from "../hooks/useCopy";
import { CloseIcon } from "../lib/icons";
import {
  POPUP_ROWS,
  type OpenPopup,
  type PinHit,
} from "../hooks/useFeaturePopup";
import { safeLink } from "../state/pinDetails";

import styles from "../styles/FeaturePopup.module.css";

import { Button } from "./Button";

/** Pixels between the popup and its point, and the plate's edge. */
const GAP = 8;
/** The corner of a phone's map that the menu button is in, in pixels. */
const MENU_CORNER = 52;

export interface FeaturePopupProps {
  popup: OpenPopup | null;
  onClose: () => void;
  /** Edit a pin's details. Absent where the map is only read. */
  onEditPin?: (pinId: string) => void;
}

export function FeaturePopup({ popup, onClose, onEditPin }: FeaturePopupProps) {
  if (!popup) {
    return null;
  }
  // A new feature is a new popup: "show all" and the focus start again.
  return (
    <OpenFeaturePopup
      key={`${hitId(popup.hit)} ${popup.lngLat.lng} ${popup.lngLat.lat}`}
      popup={popup}
      onClose={onClose}
      onEditPin={onEditPin}
    />
  );
}

function hitId(hit: FeatureHit | PinHit): string {
  return "kind" in hit ? hit.id : hit.overlayId;
}

function OpenFeaturePopup({
  popup,
  onClose,
  onEditPin,
}: FeaturePopupProps & { popup: OpenPopup }) {
  const ref = useRef<HTMLDivElement>(null);
  const [showAll, setShowAll] = useState(false);
  const [shift, setShift] = useState({ x: GAP, y: GAP });
  const hit = popup.hit;
  const rows = "kind" in hit ? [] : attributeRows(hit.properties);
  const shown = showAll ? rows : rows.slice(0, POPUP_ROWS);
  const titleId = `feature-popup-title-${hitId(hit)}`;
  const title = "kind" in hit ? hit.details.title ?? "Pin" : hit.label;

  // Focus moves in on open. On close it goes back, unless something else has
  // it by then: one of the popup's buttons had it, and is gone.
  const { takesFocus } = popup;
  useEffect(() => {
    const before =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (takesFocus) {
      ref.current?.focus();
    }
    return () => {
      const free = document.activeElement === document.body;
      if (free && before?.isConnected) {
        before.focus();
      }
    };
  }, [takesFocus]);

  // Escape, and a press outside, close it.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onClose]);

  // Below the point, or above it when there is no room below. A phone's plate
  // is often too narrow for either side, so left to right it is kept inside.
  // A point that left the plate takes the popup with it: at the edge it would
  // point at nothing.
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent) {
      return;
    }
    // `parent` ends over a phone's bars. The plate, around it, goes on under
    // them, and a point there is still in view.
    const plate = parent.offsetParent ?? parent;
    if (
      popup.x < 0 ||
      popup.y < 0 ||
      popup.x > parent.clientWidth ||
      popup.y > plate.clientHeight
    ) {
      setShift({ x: GAP, y: GAP });
      return;
    }
    const inside = (v: number, max: number) => Math.max(GAP, Math.min(v, max));
    const below = popup.y + GAP;
    const lowest = parent.clientHeight - el.offsetHeight - GAP;
    const above = popup.y - el.offsetHeight - GAP;
    const rightmost = parent.clientWidth - el.offsetWidth - GAP;
    const left = inside(popup.x + GAP, rightmost);
    const top = inside(below > lowest ? above : below, lowest);
    // Only the editor on a phone has bars, and with them the menu button.
    const underMenu =
      plate.clientHeight > parent.clientHeight && left < MENU_CORNER;
    setShift({
      x: left - popup.x,
      y: (underMenu ? Math.max(top, MENU_CORNER) : top) - popup.y,
    });
  }, [popup.x, popup.y, showAll]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={styles.popup}
      style={{
        left: popup.x,
        top: popup.y,
        transform: `translate(${shift.x}px, ${shift.y}px)`,
      }}
      data-testid="feature-popup"
    >
      <div className={styles.header}>
        <span id={titleId} className={styles.title}>
          {title}
        </span>
        {"kind" in hit && onEditPin && (
          <Button
            data-testid="feature-popup-edit"
            onClick={() => {
              onClose();
              onEditPin(hit.id);
            }}
          >
            Edit
          </Button>
        )}
        <Button
          variant="ghost-icon"
          aria-label="Close"
          data-testid="feature-popup-close"
          onClick={onClose}
        >
          <CloseIcon className={styles.icon} />
        </Button>
      </div>
      {"kind" in hit ? (
        <>
          <PinBody pin={hit} />
          <CopyPosition place={hit.place} />
        </>
      ) : rows.length === 0 ? (
        <p className={styles.empty}>Nothing more is known about this place.</p>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>
              {`Details of a place in ${title}`}
            </caption>
            <tbody>
              {shown.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.key}</th>
                  <td>{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!showAll && rows.length > POPUP_ROWS && (
        <Button
          size="sm"
          className={styles.showAll}
          data-testid="feature-popup-show-all"
          onClick={() => setShowAll(true)}
        >
          {`Show all ${rows.length}`}
        </Button>
      )}
    </div>
  );
}

/**
 * A pin's position as any map app reads it: "47.2692, 11.4041". A receiver
 * pastes it there to get directions. When the browser does not let the page
 * copy, the numbers are shown, to copy by hand.
 */
function CopyPosition({ place }: { place: PinHit["place"] }) {
  const [copied, copy] = useCopy();
  const [refused, setRefused] = useState(false);
  const text = `${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}`;
  if (refused) {
    return <p className={styles.position}>{text}</p>;
  }
  return (
    <Button
      className={styles.copy}
      onClick={() => void copy(text).then((ok) => setRefused(!ok))}
    >
      {copied ? "Copied" : "Copy position"}
    </Button>
  );
}

/** A pin's description, link and photo, below its title. */
function PinBody({ pin }: { pin: PinHit }) {
  const { description, link, title } = pin.details;
  const href = link ? safeLink(link) : null;
  const photo = pin.photoUrl?.startsWith("data:image/") ? pin.photoUrl : null;
  if (!description && !href && !photo) {
    return title ? null : (
      <p className={styles.empty}>This pin has no details.</p>
    );
  }
  return (
    <div className={[styles.scroll, styles.pin].join(" ")}>
      {photo && (
        <img
          className={styles.photo}
          src={photo}
          alt={title ?? "Pin"}
          data-testid="pin-popup-photo"
        />
      )}
      {description && <p className={styles.description}>{description}</p>}
      {href && (
        <a
          className={styles.link}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="pin-popup-link"
        >
          {href}
        </a>
      )}
    </div>
  );
}
