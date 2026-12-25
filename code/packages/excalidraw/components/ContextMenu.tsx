import clsx from "clsx";
import React from "react";

import { getShortcutFromShortcutName } from "../actions/shortcuts";
import { t } from "../i18n";

import { useExcalidrawAppState, useExcalidrawElements } from "./App";

import { Popover } from "./Popover";

import "./ContextMenu.scss";

import type { ActionManager } from "../actions/manager";
import type { ShortcutName } from "../actions/shortcuts";
import type { Action } from "../actions/types";

import type { TranslationKeys } from "../i18n";

export type ContextMenuItem = typeof CONTEXT_MENU_SEPARATOR | Action;

export type ContextMenuItems = (ContextMenuItem | false | null | undefined)[];

type ContextMenuProps = {
  actionManager: ActionManager;
  items: ContextMenuItems;
  top: number;
  left: number;
  onClose: (callback?: () => void) => void;
};

export const CONTEXT_MENU_SEPARATOR = "separator";

export const ContextMenu = React.memo(
  ({ actionManager, items, top, left, onClose }: ContextMenuProps) => {
    const appState = useExcalidrawAppState();
    const elements = useExcalidrawElements();
    // Atlasdraw: a long press opens this menu under the finger, and lifting
    // the finger clicks the item there (it cut the pin). A click counts only
    // after a press that began in the menu; detail 0 is the keyboard's.
    const pressed = React.useRef(false);

    const filteredItems = items.reduce((acc: ContextMenuItem[], item) => {
      if (
        item &&
        (item === CONTEXT_MENU_SEPARATOR ||
          !item.predicate ||
          item.predicate(
            elements,
            appState,
            actionManager.app.props,
            actionManager.app,
          ))
      ) {
        acc.push(item);
      }
      return acc;
    }, []);

    // Atlasdraw: upstream closes the menu only on a pointer press outside it.
    // Escape closes it too, and so does focus leaving it, which is what a
    // dialog opened on top (from the command palette) does. React events
    // bubble through this wrapper; `display: contents` keeps it out of layout.
    return (
      <div
        style={{ display: "contents" }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && !event.currentTarget.contains(next)) {
            onClose();
          }
        }}
      >
        <Popover
          onCloseRequest={() => {
            onClose();
          }}
          top={top}
          left={left}
          fitInViewport={true}
          offsetLeft={appState.offsetLeft}
          offsetTop={appState.offsetTop}
          viewportWidth={appState.width}
          viewportHeight={appState.height}
          className="context-menu-popover"
        >
          <ul
            className="context-menu"
            onContextMenu={(event) => event.preventDefault()}
            onPointerDownCapture={() => {
              pressed.current = true;
            }}
          >
            {filteredItems.map((item, idx) => {
              if (item === CONTEXT_MENU_SEPARATOR) {
                // Atlasdraw: no separator at either end. The host's items
                // follow one, and the predicates may hide every one of them.
                if (
                  !filteredItems[idx - 1] ||
                  filteredItems[idx - 1] === CONTEXT_MENU_SEPARATOR ||
                  filteredItems
                    .slice(idx + 1)
                    .every((next) => next === CONTEXT_MENU_SEPARATOR)
                ) {
                  return null;
                }
                return <hr key={idx} className="context-menu-item-separator" />;
              }

              const actionName = item.name;
              let label = "";
              if (item.label) {
                label = menuItemLabel(
                  typeof item.label === "function"
                    ? item.label(elements, appState, actionManager.app)
                    : item.label,
                );
              }

              return (
                <li
                  key={idx}
                  data-testid={actionName}
                  onClick={(event) => {
                    if (event.detail !== 0 && !pressed.current) {
                      return;
                    }
                    // we need update state before executing the action in case
                    // the action uses the appState it's being passed (that still
                    // contains a defined contextMenu) to return the next state.
                    onClose(() => {
                      actionManager.executeAction(item, "contextMenu");
                    });
                  }}
                >
                  <button
                    type="button"
                    className={clsx("context-menu-item", {
                      dangerous: actionName === "deleteSelectedElements",
                      checkmark: item.checked?.(appState),
                    })}
                  >
                    <div className="context-menu-item__label">{label}</div>
                    <kbd className="context-menu-item__shortcut">
                      {actionName
                        ? getShortcutFromShortcutName(
                            actionName as ShortcutName,
                          )
                        : ""}
                    </kbd>
                  </button>
                </li>
              );
            })}
          </ul>
        </Popover>
      </div>
    );
  },
);

/**
 * A menu label is either a translation key (upstream actions) or literal text
 * (items a host app registers). Fall back to the text itself: `t()` throws on
 * a missing key only in development, and returns "" in production.
 */
export const menuItemLabel = (raw: string): string =>
  t(raw as unknown as TranslationKeys, null, raw);
