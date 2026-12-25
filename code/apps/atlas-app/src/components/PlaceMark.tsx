// SPDX-License-Identifier: AGPL-3.0-only
//
// PlaceMark — the mark on the place the user asked for (session/places.ts):
// a ring, the name, and one button that puts a pin there.
//
// It is a layer of the page over the map, never an element or a map layer,
// so no save, link or export can hold it. It goes on Escape, on its close
// button, when the pin is put, and when the next search starts.

import { useEffect, useMemo, useRef, useState } from "react";

import { isToolKey, isTypingTarget } from "../commands/keys";
import {
  useKeyScope,
  useKeyScopes,
  type KeyScope,
} from "../commands/keyScopes";
import { CloseIcon } from "../lib/icons";
import { putPinAtMark } from "../session/places";
import { usePersistence, useSession, useView } from "../session/SessionContext";

import styles from "../styles/PlaceMark.module.css";

import { Button } from "./Button";

import type { MarkedPlace } from "../session/view";
import type * as maplibregl from "maplibre-gl";

interface PlaceMarkProps {
  /** Give the keys back to the drawing when the mark goes. */
  onLeave: () => void;
}

export function PlaceMark(props: PlaceMarkProps) {
  const map = useView((s) => s.map);
  const place = useView((s) => s.markedPlace);
  return map && place ? <Mark {...props} map={map} place={place} /> : null;
}

/** Where the place is on the plate, while the camera moves. */
function useScreenPoint(map: maplibregl.Map, { lng, lat }: MarkedPlace) {
  const [point, setPoint] = useState(() => map.project([lng, lat]));
  useEffect(() => {
    const follow = () => setPoint(map.project([lng, lat]));
    follow();
    map.on("move", follow);
    map.on("resize", follow);
    return () => {
      map.off("move", follow);
      map.off("resize", follow);
    };
  }, [map, lng, lat]);
  return point;
}

function Mark({
  map,
  place,
  onLeave,
}: PlaceMarkProps & { map: maplibregl.Map; place: MarkedPlace }) {
  const session = useSession();
  const readOnly = usePersistence((s) => s.readOnly);
  const { x, y } = useScreenPoint(map, place);
  const cardRef = useRef<HTMLDivElement>(null);

  const leave = useRef(() => {});
  leave.current = () => {
    session.view.getState().setMarkedPlace(null);
    onLeave();
  };

  // The next key is for the mark: Enter puts the pin. preventScroll, because
  // the card is off the plate until the camera arrives.
  useEffect(() => {
    if (!isTypingTarget(document.activeElement)) {
      cardRef.current?.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [place]);

  const keyScope = useMemo<KeyScope>(
    () => ({
      name: "the marked place",
      layer: "tool",
      onKey: (e) => {
        if (e.key !== "Escape" || !isToolKey(e)) {
          return false;
        }
        leave.current();
        return true;
      },
    }),
    [],
  );
  useKeyScope(useKeyScopes(), keyScope);

  return (
    <div className={styles.layer}>
      <div
        className={styles.mark}
        style={{ left: x, top: y }}
        role="group"
        aria-label={`Marked place: ${place.name}`}
        data-testid="place-mark"
      >
        <span className={styles.ring} aria-hidden="true" />
        <div className={styles.card} ref={cardRef}>
          <span className={styles.name}>{place.name}</span>
          {place.note && <span className={styles.note}>{place.note}</span>}
          {!readOnly && (
            <Button
              variant="primary"
              className={styles.pin}
              onClick={() => {
                putPinAtMark(session);
                onLeave();
              }}
            >
              Put a pin here
            </Button>
          )}
          <Button
            variant="ghost-icon"
            className={styles.close}
            aria-label="Remove this mark"
            onClick={() => leave.current()}
          >
            <CloseIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}
