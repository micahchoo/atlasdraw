// SPDX-License-Identifier: AGPL-3.0-only
//
// The place search box in the collar's head bar: a combobox with its list
// under it. A pick goes to the place and marks it (session/places.ts). The
// words and the list stay for the next pick; Escape empties the box.
//
// The words the user types stay in the page. The last row sends them to the
// outside search service, and says so; Enter does the same, unless the words
// are the whole name of a city in the list.
//
// On a phone the box is short, so while it is in use it covers the head bar.

import { useRef, useState } from "react";

import {
  useGeocoderSearch,
  type PlaceHit,
  type PlaceSources,
} from "../hooks/useGeocoderSearch";
import { CloseIcon, SearchIcon } from "../lib/icons";
import { sameName } from "../services/placeSearch";
import { showPlace } from "../session/places";
import { useSession, useView } from "../session/SessionContext";

import styles from "../styles/GeoSearchControl.module.css";

import { Button } from "./Button";

const LISTBOX_ID = "geo-search-listbox";
const optionId = (index: number) => `geo-search-option-${index}`;

export function GeoSearchControl({ sources }: { sources?: PlaceSources }) {
  const session = useSession();
  const map = useView((s) => s.map);
  const setMarkedPlace = useView((s) => s.setMarkedPlace);
  const {
    query,
    setQuery,
    results,
    status,
    errorMessage,
    searchStreets,
    reset,
    warm,
  } = useGeocoderSearch(map, sources);
  const words = query.trim();

  const [open, setOpen] = useState(false);
  // The row the user moved to, or null: then the row Enter is for.
  const [picked, setPicked] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const streetRow = searchStreets ? results.length : -1;
  const rows = results.length + (searchStreets ? 1 : 0);
  const named = results.findIndex((hit) => sameName(hit.label, words));
  const byDefault =
    named >= 0 || !searchStreets ? Math.max(named, 0) : streetRow;
  const active = rows === 0 ? -1 : Math.min(picked ?? byDefault, rows - 1);

  const close = () => {
    setPicked(null);
    setOpen(false);
    inputRef.current?.blur();
  };

  const leave = () => {
    reset();
    close();
  };

  const choose = (index: number) => {
    if (index === streetRow) {
      setPicked(null);
      searchStreets?.();
      return;
    }
    const hit: PlaceHit | undefined = results[index];
    if (hit) {
      // The words and the list stay: after a wrong pick, the right row is one
      // press away.
      close();
      showPlace(session, { ...hit, name: hit.label });
    }
  };

  // A press that enters the box selects the words in it, so new words take
  // their place. Not on focus or click: with a mouse, Chromium then puts the
  // caret in the words and the selection is gone.
  const onMouseDown = (e: React.MouseEvent) => {
    const input = inputRef.current;
    if (e.button === 0 && input && document.activeElement !== input) {
      e.preventDefault();
      input.focus();
      input.select();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case "Escape":
        leave();
        break;
      case "ArrowDown":
        setPicked(rows ? (active + 1) % rows : null);
        break;
      case "ArrowUp":
        setPicked(rows ? (active - 1 + rows) % rows : null);
        break;
      case "Enter":
        choose(active);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const row = (index: number, name: string, detail: string, testId: string) => (
    <li
      key={index}
      id={optionId(index)}
      role="option"
      aria-selected={index === active}
      className={[styles.row, index === active ? styles.rowActive : ""]
        .filter(Boolean)
        .join(" ")}
      onClick={() => choose(index)}
      onMouseMove={() => setPicked(index)}
      data-testid={testId}
    >
      <span className={styles.name}>{name}</span>
      <span className={styles.detail}>{detail}</span>
    </li>
  );

  const hint =
    status === "loading" && !searchStreets && results.length === 0
      ? "Searching…"
      : status === "empty" && !searchStreets
      ? `Nothing found for “${words}”. Try other words.`
      : null;
  const listOpen = open && (rows > 0 || hint !== null || errorMessage !== null);

  return (
    <div
      className={[styles.search, open ? styles.open : ""]
        .filter(Boolean)
        .join(" ")}
      role="search"
      onFocus={() => {
        setOpen(true);
        warm();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setOpen(false);
        }
      }}
      data-testid="geo-search"
    >
      <label className={styles.field} onMouseDown={onMouseDown}>
        <SearchIcon className={styles.icon} />
        <input
          ref={inputRef}
          className={styles.input}
          type="text"
          enterKeyHint="search"
          value={query}
          onChange={(e) => {
            setPicked(null);
            setMarkedPlace(null);
            setQuery(e.target.value);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search places…"
          aria-label="Search places"
          role="combobox"
          aria-expanded={listOpen && rows > 0}
          aria-controls={LISTBOX_ID}
          aria-autocomplete="list"
          aria-activedescendant={
            listOpen && active >= 0 ? optionId(active) : undefined
          }
          autoComplete="off"
          spellCheck={false}
          data-testid="geo-search-input"
        />
      </label>
      {/* For a finger; Escape does the same. */}
      <Button
        variant="ghost-icon"
        className={styles.close}
        aria-label="Close search"
        onClick={leave}
      >
        <CloseIcon />
      </Button>

      {listOpen && (
        <div
          className={styles.popover}
          // A press on a row must not take the focus, which closes the list.
          onMouseDown={(e) => e.preventDefault()}
          data-testid="geo-search-popover"
        >
          {errorMessage && (
            <div
              className={styles.hint}
              role="alert"
              data-testid="geo-search-error"
            >
              {errorMessage}
            </div>
          )}
          {rows > 0 && (
            <ul
              id={LISTBOX_ID}
              role="listbox"
              aria-label="Places"
              className={styles.list}
              data-testid="geo-search-results"
            >
              {results.map((hit, index) =>
                row(
                  index,
                  hit.label,
                  [hit.kind, hit.area].filter(Boolean).join(" · "),
                  "geo-search-result",
                ),
              )}
              {searchStreets &&
                row(
                  streetRow,
                  `Search all streets and places for “${words}”`,
                  "Sends these words to an outside search service",
                  "geo-search-streets",
                )}
            </ul>
          )}
          {hint && (
            <div className={styles.hint} role="status">
              {hint}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
