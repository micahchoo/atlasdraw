// SPDX-License-Identifier: AGPL-3.0-only
//
// WhereIAmButton — "Show where I am", over the compass, where phone maps
// have it. The editor's; the shared view has its own in ViewerTools.

import { commandById } from "../commands/commands";
import { WhereIAmIcon } from "../lib/icons";
import { useSession, useView } from "../session/SessionContext";

import styles from "../styles/WhereIAmButton.module.css";

import { RoundMapButton } from "./RoundMapButton";

const command = commandById("view.where-i-am")!;

export function WhereIAmButton() {
  const session = useSession();
  const ready = useView((s) => s.map !== null);
  const locating = useView((s) => s.locating);
  return (
    <RoundMapButton
      className={styles.place}
      label={command.label}
      icon={WhereIAmIcon}
      disabled={!ready}
      aria-busy={locating}
      onClick={() => command.run(session)}
      data-testid="where-i-am"
    />
  );
}
