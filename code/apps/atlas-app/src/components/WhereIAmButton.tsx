// SPDX-License-Identifier: AGPL-3.0-only
//
// WhereIAmButton — "Show where I am", over the compass, where phone maps
// have it. The editor only: the embed is a page of someone else, and must
// not ask its reader for a position.

import { commandById } from "../commands/commands";
import { WhereIAmIcon } from "../lib/icons";
import { useSession, useView } from "../session/SessionContext";

import styles from "../styles/WhereIAmButton.module.css";

const command = commandById("view.where-i-am")!;

export function WhereIAmButton() {
  const session = useSession();
  const ready = useView((s) => s.map !== null);
  const locating = useView((s) => s.locating);
  return (
    <button
      type="button"
      className={styles.button}
      disabled={!ready}
      aria-busy={locating}
      aria-label={command.label}
      title={command.label}
      onClick={() => command.run(session)}
      data-testid="where-i-am"
    >
      <WhereIAmIcon className={styles.icon} />
    </button>
  );
}
