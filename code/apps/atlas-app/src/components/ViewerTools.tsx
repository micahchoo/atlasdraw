// SPDX-License-Identifier: AGPL-3.0-only
//
// ViewerTools — the round buttons of a shared map's own page: "Show the whole
// map", while the reader is away from what the author drew, and "Show where I
// am". Never in an embed: that is a part of someone else's page, and must not
// ask its reader for a position.

import { useState } from "react";

import { WholeMapIcon, WhereIAmIcon } from "../lib/icons";
import { isShortFlight } from "../lib/shortFlight";
import { askWhereIAm, cameraFor } from "../lib/whereIAm";

import styles from "../styles/EmbedView.module.css";

import { MarkedSpot } from "./MarkedSpot";
import { RoundMapButton } from "./RoundMapButton";
import { useToast } from "./ToastProvider";

import type { UnitSystem } from "@atlasdraw/tools";
import type { WayBack } from "../hooks/useEmbedCamera";
import type { MarkedPlace } from "../session/view";
import type * as maplibregl from "maplibre-gl";

export function ViewerTools({
  map,
  units,
  wayBack,
}: {
  map: maplibregl.Map;
  units: UnitSystem;
  wayBack: WayBack;
}) {
  const toast = useToast();
  const [locating, setLocating] = useState(false);
  const [place, setPlace] = useState<MarkedPlace | null>(null);

  const locate = (press: React.MouseEvent) => {
    if (locating) {
      return;
    }
    setLocating(true);
    askWhereIAm({
      units: () => units,
      found: (here) => {
        setLocating(false);
        // "You", because the author's own pin can say "I am here".
        setPlace({ ...here, name: "You are here" });
        // The reader's own move, as a drag is: the first view must not come
        // back when the phone turns.
        const byReader = { originalEvent: press.nativeEvent };
        const camera = cameraFor(map, here);
        if (isShortFlight(map, camera)) {
          map.flyTo(camera, byReader);
        } else {
          map.jumpTo(camera, byReader);
        }
      },
      failed: (message) => {
        setLocating(false);
        toast.error(message);
      },
      ifUnknown: "Turn on location on this device, then try again.",
    });
  };

  return (
    <>
      {place && (
        <MarkedSpot map={map} place={place} onRemove={() => setPlace(null)} />
      )}
      <div className={styles.tools}>
        {wayBack.away && (
          <RoundMapButton
            label="Show the whole map"
            icon={WholeMapIcon}
            onClick={() => {
              wayBack.back();
              // This button goes; the keys stay with the map.
              map.getCanvas().focus({ preventScroll: true });
            }}
          />
        )}
        <RoundMapButton
          label="Show where I am"
          icon={WhereIAmIcon}
          aria-busy={locating}
          onClick={locate}
        />
      </div>
    </>
  );
}
