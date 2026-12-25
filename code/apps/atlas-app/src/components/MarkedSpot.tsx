// SPDX-License-Identifier: AGPL-3.0-only
//
// MarkedSpot — a ring on a place, its name and a button that removes it. It
// follows the map. The editor adds what it does with the place as children
// (PlaceMark); the shared view only shows it (ViewerTools).

import { useEffect, useRef, useState, type ReactNode } from "react";

import { isTypingTarget } from "../commands/keys";
import { CloseIcon } from "../lib/icons";

import styles from "../styles/PlaceMark.module.css";

import { Button } from "./Button";

import type { MarkedPlace } from "../session/view";
import type * as maplibregl from "maplibre-gl";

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

export function MarkedSpot({
  map,
  place,
  onRemove,
  children,
}: {
  map: maplibregl.Map;
  place: MarkedPlace;
  onRemove: () => void;
  children?: ReactNode;
}) {
  const { x, y } = useScreenPoint(map, place);
  const cardRef = useRef<HTMLDivElement>(null);

  // The next key is for the mark: Enter puts the pin. preventScroll, because
  // the card is off the plate until the camera arrives.
  useEffect(() => {
    if (!isTypingTarget(document.activeElement)) {
      cardRef.current?.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [place]);

  return (
    <div className={styles.layer}>
      <div
        className={styles.mark}
        style={{ left: x, top: y }}
        role="group"
        aria-label={`Marked place: ${place.name}`}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onRemove();
          }
        }}
        data-testid="place-mark"
      >
        <span className={styles.ring} aria-hidden="true" />
        <div className={styles.card} ref={cardRef}>
          <span className={styles.name}>{place.name}</span>
          {place.note && <span className={styles.note}>{place.note}</span>}
          {children}
          <Button
            variant="ghost-icon"
            className={styles.close}
            aria-label="Remove this mark"
            onClick={onRemove}
          >
            <CloseIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}
