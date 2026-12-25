// SPDX-License-Identifier: AGPL-3.0-only
//
// PlaceMark — the mark on the place the user asked for (session/places.ts):
// MarkedSpot, with one button that puts a pin there.
//
// It is a layer of the page over the map, never an element or a map layer,
// so no save, link or export can hold it. It goes on Escape, on its close
// button, when the pin is put, and when the next search starts.

import { useMemo, useRef } from "react";

import { isToolKey } from "../commands/keys";
import {
  useKeyScope,
  useKeyScopes,
  type KeyScope,
} from "../commands/keyScopes";
import { putPinAtMark } from "../session/places";
import { usePersistence, useSession, useView } from "../session/SessionContext";

import styles from "../styles/PlaceMark.module.css";

import { Button } from "./Button";
import { MarkedSpot } from "./MarkedSpot";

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

function Mark({
  map,
  place,
  onLeave,
}: PlaceMarkProps & { map: maplibregl.Map; place: MarkedPlace }) {
  const session = useSession();
  const readOnly = usePersistence((s) => s.readOnly);

  const leave = useRef(() => {});
  leave.current = () => {
    session.view.getState().setMarkedPlace(null);
    onLeave();
  };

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
    <MarkedSpot map={map} place={place} onRemove={() => leave.current()}>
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
    </MarkedSpot>
  );
}
