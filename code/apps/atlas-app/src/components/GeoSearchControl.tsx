// SPDX-License-Identifier: AGPL-3.0-only
//
// Geo-search affordance that lives ON the drawing-tools toolbar (injected into
// Excalidraw's shapes Island via the `renderToolbarExtras` prop — see
// packages/excalidraw LayerUI). A magnifying-glass toggle button opens a small
// popover: type a place, pick a candidate, the map flies there.
//
// Styling note (atlasdraw-ui-conventions): the BUTTON renders inside the
// `.excalidraw` scope, so it uses Excalidraw CSS vars to match the native tool
// buttons. The POPOVER is portaled to document.body (to escape the toolbar's
// clipping/stacking), so it lives OUTSIDE that scope and uses the --ad-*
// tokens. z-index is --ad-z-popover (tokens.css).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { useGeocoderSearch, type PlaceHit } from "../hooks/useGeocoderSearch";
import { SearchIcon } from "../lib/icons";

import styles from "../styles/GeoSearchControl.module.css";

import type * as maplibregl from "maplibre-gl";

const POPOVER_WIDTH = 300;
const LISTBOX_ID = "geo-search-listbox";
const optionId = (index: number) => `geo-search-option-${index}`;

interface GeoSearchControlProps {
  map: maplibregl.Map | null;
  /**
   * "toolbar" (default) — icon-only button matching Excalidraw tool buttons
   * (renders inside the `.excalidraw` scope via renderToolbarExtras).
   * "collar" — search-field-shaped affordance for the Collar head bar
   * (outside the Excalidraw scope; --ad-* tokens).
   */
  variant?: "toolbar" | "collar";
}

interface PopoverPos {
  top: number;
  left: number;
}

export function GeoSearchControl({
  map,
  variant = "toolbar",
}: GeoSearchControlProps) {
  const {
    query,
    setQuery,
    results,
    status,
    errorMessage,
    searchStreets,
    streetHost,
    flyTo,
    reset,
  } = useGeocoderSearch(map);

  // The street search is the last row of the list, and the only one when no
  // city has the name: then Enter runs it.
  const settled = status === "success" || status === "empty";
  const streetRow = searchStreets && settled ? results.length : -1;
  const rows = results.length + (streetRow >= 0 ? 1 : 0);

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [pos, setPos] = useState<PopoverPos>({ top: 0, left: 0 });

  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setActiveIndex(-1);
    reset();
  }, [reset]);

  const select = useCallback(
    (hit: PlaceHit | undefined) => {
      if (!hit) {
        return;
      }
      flyTo(hit);
      close();
    },
    [flyTo, close],
  );

  // Position the popover under the button; recompute while open on
  // resize/scroll so it tracks the (fixed) toolbar.
  const reposition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const maxLeft = window.innerWidth - POPOVER_WIDTH - 8;
    setPos({
      top: rect.bottom + 6,
      left: Math.max(8, Math.min(rect.left, maxLeft)),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    reposition();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, reposition]);

  // Focus the input when the popover opens.
  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  // Keep the active option in range as results change (highlight first match).
  useEffect(() => {
    setActiveIndex(rows > 0 ? 0 : -1);
  }, [results, rows]);

  // Dismiss on outside pointerdown.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current?.contains(target) ||
        buttonRef.current?.contains(target)
      ) {
        return;
      }
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, close]);

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      buttonRef.current?.focus();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (rows ? (i + 1) % rows : -1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (rows ? (i - 1 + rows) % rows : -1));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const index = Math.max(activeIndex, 0);
      if (index === streetRow) {
        searchStreets?.();
      } else {
        select(results[index]);
      }
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={
          variant === "collar"
            ? [styles.collarButton, open ? styles.collarButtonActive : ""]
                .filter(Boolean)
                .join(" ")
            : [styles.button, open ? styles.buttonActive : ""]
                .filter(Boolean)
                .join(" ")
        }
        onClick={() => setOpen((v) => !v)}
        aria-label="Search places"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Search places"
        data-testid="geo-search-button"
      >
        <SearchIcon className={styles.icon} />
        {variant === "collar" && (
          <span className={styles.collarLabel} aria-hidden="true">
            Search places…
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className={styles.popover}
            style={{ top: pos.top, left: pos.left, width: POPOVER_WIDTH }}
            role="dialog"
            aria-label="Search places"
            data-testid="geo-search-popover"
          >
            <input
              ref={inputRef}
              className={styles.input}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onInputKeyDown}
              placeholder="Search for a place…"
              aria-label="Place name or address"
              role="combobox"
              aria-expanded={rows > 0}
              aria-controls={LISTBOX_ID}
              aria-autocomplete="list"
              aria-activedescendant={
                activeIndex >= 0 ? optionId(activeIndex) : undefined
              }
              autoComplete="off"
              spellCheck={false}
              data-testid="geo-search-input"
            />

            {rows > 0 && (
              <ul
                id={LISTBOX_ID}
                role="listbox"
                className={styles.list}
                data-testid="geo-search-results"
              >
                {results.map((hit, index) => (
                  <li
                    key={`${hit.lng},${hit.lat},${index}`}
                    role="presentation"
                  >
                    <button
                      type="button"
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === activeIndex}
                      className={[
                        styles.result,
                        index === activeIndex ? styles.resultActive : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => select(hit)}
                      onMouseEnter={() => setActiveIndex(index)}
                      data-testid="geo-search-result"
                    >
                      <span className={styles.resultName}>
                        {hit.label || `${hit.lat}, ${hit.lng}`}
                      </span>
                      {hit.kind && (
                        <span className={styles.resultKind}>{hit.kind}</span>
                      )}
                    </button>
                  </li>
                ))}
                {searchStreets && streetRow >= 0 && (
                  <li role="presentation">
                    <button
                      type="button"
                      id={optionId(streetRow)}
                      role="option"
                      aria-selected={streetRow === activeIndex}
                      className={[
                        styles.result,
                        streetRow === activeIndex ? styles.resultActive : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={searchStreets}
                      onMouseEnter={() => setActiveIndex(streetRow)}
                      title={`Sends these words and the area of your map to ${streetHost}`}
                      data-testid="geo-search-streets"
                    >
                      <span className={styles.resultName}>
                        Search streets for “{query.trim()}”
                      </span>
                      <span className={styles.resultKind}>{streetHost}</span>
                    </button>
                  </li>
                )}
              </ul>
            )}

            {status === "loading" && (
              <div className={styles.hint} data-testid="geo-search-loading">
                Searching…
              </div>
            )}
            {status === "empty" && rows === 0 && (
              <div className={styles.hint} data-testid="geo-search-empty">
                No matches for “{query.trim()}”.
              </div>
            )}
            {status === "error" && (
              <div
                className={styles.hint}
                role="alert"
                data-testid="geo-search-error"
              >
                {errorMessage}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
