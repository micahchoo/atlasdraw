// SPDX-License-Identifier: AGPL-3.0-only
// StylePanel.
//
// How a data layer looks: its color (one color, by category or by number),
// outline, opacity, point size, labels and filter. Every control applies
// when it changes, through a `restyle` command, and the history joins a run
// of one control into one undo step. The panel shows the document's style and
// keeps no copy of it, so an undo shows here too. The one exception is a
// filter that is not finished (`FilterSection`).
//
// It is the style section of LayerPanel's expanded layer card, in normal
// flow. Do not make it a positioned dialog again: inside the ~294px
// `overflow:hidden` sidebar body, under a stacking context above itself, a
// floating box is clipped and occluded at once.
//
// So it has no dialog chrome: no Modal, no Escape-to-close, no × button,
// no `role="dialog"`, and no "Layer not found" branch — the card only renders
// inside a row whose entry it just read, so `layerId` cannot dangle.
//
// Conventions: .claude/skills/atlasdraw-ui-conventions/SKILL.md

import { useMemo, useState } from "react";

import {
  LABEL_SIZE_MAX,
  LABEL_SIZE_MIN,
  POINT_RADIUS_MAX,
  POINT_RADIUS_MIN,
} from "@atlasdraw/basemap";

import type {
  FilterOp,
  FilterStyle,
  PointDisplay,
  StyleExpression,
} from "@atlasdraw/basemap";

import { dispatch, useDocument } from "../state/document";
import { useOverlayReport } from "../hooks/useMapOverlays";
import {
  RAMPS,
  byCategory,
  byNumber,
  categoryColumn,
  columnsOf,
  isOther,
  pickEvenly,
  valuesOf,
} from "../lib/colorBy";
import { EyeClosedIcon, EyeIcon } from "../lib/icons";

import styles from "../styles/StylePanel.module.css";

import { Button } from "./Button";
import { ColorRampPicker } from "./ColorRampPicker";

import type { Feature } from "geojson";
import type { ReactNode } from "react";
import type { DataLayerEntry, LayerStyle } from "../state/document";

export type StylePanelProps = {
  layerId: string;
};

/** Change some style fields; false when the document refused them. */
type Restyle = (patch: Partial<LayerStyle>) => boolean;

interface SectionProps {
  entry: DataLayerEntry;
  features: readonly Feature[];
  columns: ReturnType<typeof columnsOf>;
  restyle: Restyle;
}

const NO_FEATURES: readonly Feature[] = [];

export function StylePanel({ layerId }: StylePanelProps) {
  const entry = useDocument((s) =>
    s.overlays.find(
      (e): e is DataLayerEntry => e.kind === "data" && e.id === layerId,
    ),
  );
  const features = useDocument(
    (s) => s.featureCollections[layerId]?.features ?? NO_FEATURES,
  );
  const columns = useMemo(() => columnsOf(features), [features]);
  // Why the document refused the last change. It keeps the style that the
  // map draws, and the user sees the reason.
  const [refusal, setRefusal] = useState<string | null>(null);
  const restyle: Restyle = (patch) => {
    const fields = Object.keys(patch) as Array<keyof LayerStyle>;
    if (fields.every((field) => patch[field] === entry?.style[field])) {
      setRefusal(null);
      return true; // Nothing to change, so no undo step.
    }
    const result = dispatch({ type: "restyle", id: layerId, patch });
    setRefusal(result.ok ? null : result.reason);
    return result.ok;
  };

  // A layer card only renders StylePanel for an entry it has in hand, so a
  // missing entry means the store changed between the card's render and this
  // one. Render nothing rather than a "not found" placeholder inside a card
  // that is about to unmount anyway.
  if (!entry) {
    return null;
  }
  const section = { entry, features, columns, restyle };
  return (
    <div className={styles.panel} data-testid="style-panel">
      <ColorSection {...section} />
      <LineSection {...section} />
      {entry.geometryKind === "circle" && <PointsSection {...section} />}
      <LabelSection {...section} />
      <FilterSection {...section} />
      {refusal && (
        <p role="alert" className={styles.error} data-testid="style-rejected">
          {`Not applied: ${refusal}`}
        </p>
      )}
    </div>
  );
}

// ---- fields -----------------------------------------------------------------

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={styles.field}>
      <span className={styles.fieldLabel}>{label}</span>
      {children}
    </label>
  );
}

/** Choose a column or a value from a list, or `none` where that is a choice. */
function ChoiceField({
  label,
  choices,
  value,
  none,
  testId,
  onChange,
}: {
  label: string;
  choices: readonly string[];
  value: string;
  none?: string;
  testId: string;
  onChange: (choice: string) => void;
}) {
  return (
    <Field label={label}>
      <select
        value={value}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
      >
        {none && <option value="">{none}</option>}
        {/* A saved style can name a column or value the data does not have. */}
        {(value === "" || choices.includes(value)
          ? choices
          : [value, ...choices]
        ).map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** A slider and its number: it cannot hold a value the map refuses. */
function SliderField({
  label,
  min,
  max,
  value,
  testId,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  testId: string;
  onChange: (value: number) => void;
}) {
  return (
    <Field label={label}>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        data-testid={testId}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className={styles.fieldValue}>{value}</span>
    </Field>
  );
}

// ---- color ------------------------------------------------------------------

type ColorMode = "single" | StyleExpression["kind"];

/** The one place that sets the layer's color. */
function ColorSection(props: SectionProps) {
  const { entry, features, columns, restyle } = props;
  const { expression } = entry.style;
  const modes: ReadonlyArray<{
    mode: ColorMode;
    label: string;
    /** Why the layer cannot be colored so. */
    missing?: string | false;
    choose: () => StyleExpression | undefined;
  }> = [
    { mode: "single", label: "One color", choose: () => undefined },
    {
      mode: "categorical",
      label: "By category",
      missing: columns.all.length === 0 && "This layer has no columns",
      choose: () => byCategory(features, categoryColumn(features, columns.all)),
    },
    {
      mode: "graduated",
      label: "By number",
      missing: columns.numeric.length === 0 && "This layer has no numbers",
      choose: () =>
        byNumber(features, columns.numeric[0], "linear", RAMPS.OrRd),
    },
  ];
  const active = expression?.kind ?? "single";
  return (
    <>
      <div role="group" aria-label="Color by" className={styles.modes}>
        {modes.map(({ mode, label, missing, choose }) => (
          <button
            key={mode}
            type="button"
            aria-pressed={mode === active}
            disabled={Boolean(missing)}
            title={missing || undefined}
            data-testid={`style-tab-${mode}`}
            className={styles.mode}
            onClick={() => {
              if (mode !== active) {
                restyle({ expression: choose() });
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={styles.fields}>
        {!expression ? (
          <OneColor {...props} />
        ) : expression.kind === "categorical" ? (
          <CategoryColors {...props} expression={expression} />
        ) : (
          <NumberColors {...props} expression={expression} />
        )}
        {expression &&
          features.some((f) => isOther(expression, f.properties)) && (
            <Field label="Other">
              <input
                type="color"
                value={expression.fallback}
                data-testid={
                  expression.kind === "categorical"
                    ? "cat-fallback"
                    : "grad-fallback"
                }
                onChange={(e) =>
                  restyle({
                    expression: { ...expression, fallback: e.target.value },
                  })
                }
              />
            </Field>
          )}
      </div>
    </>
  );
}

function OneColor({ entry, restyle }: SectionProps) {
  // A line has no fill: its color is the stroke.
  const field = entry.geometryKind === "line" ? "strokeColor" : "fillColor";
  return (
    <Field label="Color">
      <input
        type="color"
        value={entry.style[field] ?? "#00aaaa"}
        data-testid="style-single-color"
        onChange={(e) => restyle({ [field]: e.target.value })}
      />
    </Field>
  );
}

function CategoryColors({
  expression,
  features,
  columns,
  restyle,
}: SectionProps & {
  expression: Extract<StyleExpression, { kind: "categorical" }>;
}) {
  type Stop = (typeof expression.stops)[number];
  const change = (at: number, patch: Partial<Stop>) =>
    restyle({
      expression: {
        ...expression,
        stops: expression.stops.map((s, i) =>
          i === at ? { ...s, ...patch } : s,
        ),
      },
    });
  return (
    <>
      <ChoiceField
        label="Column"
        choices={columns.all}
        value={expression.property}
        testId="cat-property"
        onChange={(column) =>
          restyle({ expression: byCategory(features, column) })
        }
      />
      <div className={styles.stopList} data-testid="cat-stop-list">
        {expression.stops.map((stop, i) => (
          <div key={i} className={styles.classRow}>
            <Button
              variant="ghost-icon"
              aria-label={`${stop.hidden ? "Show" : "Hide"} ${stop.value}`}
              pressed={!stop.hidden}
              data-testid={`cat-stop-shown-${i}`}
              onClick={() => change(i, { hidden: !stop.hidden })}
            >
              {stop.hidden ? <EyeClosedIcon /> : <EyeIcon />}
            </Button>
            <Field label={String(stop.value)}>
              <input
                type="color"
                value={stop.color}
                data-testid={`cat-stop-color-${i}`}
                onChange={(e) => change(i, { color: e.target.value })}
              />
            </Field>
          </div>
        ))}
      </div>
    </>
  );
}

/** The whole ramp these colors were picked from, or the first choice. */
function rampOf(colors: readonly string[]): readonly string[] {
  const key = colors.join();
  return (
    Object.values(RAMPS).find(
      (ramp) => pickEvenly(ramp, colors.length).join() === key,
    ) ?? RAMPS.OrRd
  );
}

function NumberColors({
  expression,
  features,
  columns,
  restyle,
}: SectionProps & {
  expression: Extract<StyleExpression, { kind: "graduated" }>;
}) {
  const { property, method, stops } = expression;
  const colors = stops.map((s) => s.color);
  return (
    <>
      <ChoiceField
        label="Column"
        choices={columns.numeric}
        value={property}
        testId="grad-property"
        onChange={(column) =>
          restyle({
            expression: byNumber(features, column, method, rampOf(colors)),
          })
        }
      />
      <Field label="Split into">
        <select
          value={method === "quantile" ? "quantile" : "linear"}
          data-testid="grad-method"
          onChange={(e) =>
            restyle({
              expression: byNumber(
                features,
                property,
                e.target.value as "linear" | "quantile",
                rampOf(colors),
              ),
            })
          }
        >
          <option value="linear">Even steps</option>
          <option value="quantile">Equal groups</option>
        </select>
      </Field>
      <ColorRampPicker
        value={colors}
        stops={stops.length}
        onChange={(next) =>
          restyle({
            expression: {
              ...expression,
              stops: stops.map((s, i) => ({ ...s, color: next[i] })),
            },
          })
        }
      />
      <div className={styles.stopPreview} data-testid="grad-preview">
        {stops.map(({ stop, color }) => (
          <div
            key={stop}
            className={styles.previewSwatch}
            style={{ background: color }}
            title={stop.toLocaleString("en-US")}
          >
            <span className={styles.previewLabel}>
              {stop.toLocaleString("en-US", {
                notation: "compact",
                maximumSignificantDigits: 4,
              })}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

// ---- outline and opacity ----------------------------------------------------

function LineSection({ entry, restyle }: SectionProps) {
  const { id, style, geometryKind } = entry;
  return (
    <section className={styles.section} aria-label="Outline and opacity">
      {geometryKind !== "line" && (
        <Field label="Outline">
          <input
            type="color"
            value={style.strokeColor ?? "#007777"}
            data-testid={`layer-stroke-${id}`}
            onChange={(e) => restyle({ strokeColor: e.target.value })}
          />
        </Field>
      )}
      <Field label={geometryKind === "line" ? "Width" : "Outline width"}>
        <input
          type="number"
          min={0}
          step={1}
          value={style.strokeWidth ?? 1}
          data-testid={`layer-width-${id}`}
          onChange={(e) => restyle({ strokeWidth: Number(e.target.value) })}
        />
      </Field>
      <Field label="Opacity">
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={style.opacity ?? 1}
          data-testid={`layer-opacity-${id}`}
          onChange={(e) => restyle({ opacity: Number(e.target.value) })}
        />
      </Field>
    </section>
  );
}

// ---- points -----------------------------------------------------------------

const POINT_DISPLAYS: ReadonlyArray<{ value: PointDisplay; label: string }> = [
  { value: "points", label: "Points" },
  { value: "clusters", label: "Clusters" },
  { value: "heatmap", label: "Heatmap" },
];

const DEFAULT_MIN_RADIUS = 3;
const DEFAULT_MAX_RADIUS = 15;

/**
 * A point layer only: show each point, clusters or a heatmap, and size the
 * points by a number column, from its smallest value to its largest.
 */
function PointsSection({ entry, features, columns, restyle }: SectionProps) {
  const { points, size } = entry.style;
  const sizeBy = (property: string) => {
    if (!property) {
      restyle({ size: undefined });
      return;
    }
    // A loop, not Math.min(...values): a spread of 50k numbers can overflow
    // the call stack.
    let min = Infinity;
    let max = -Infinity;
    for (const { properties } of features) {
      const value = properties?.[property];
      if (typeof value === "number") {
        min = value < min ? value : min;
        max = value > max ? value : max;
      }
    }
    restyle({
      size: {
        minRadius: DEFAULT_MIN_RADIUS,
        maxRadius: DEFAULT_MAX_RADIUS,
        ...size,
        property,
        min,
        max,
      },
    });
  };
  return (
    <section
      className={styles.section}
      aria-label="Points"
      data-testid="style-points"
    >
      <h5 className={styles.sectionHeading}>Points</h5>
      <Field label="Show as">
        <select
          value={points ?? "points"}
          data-testid="points-display"
          onChange={(e) => restyle({ points: e.target.value as PointDisplay })}
        >
          {POINT_DISPLAYS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </Field>
      <ChoiceField
        label="Size by"
        choices={columns.numeric}
        none="One size"
        value={size?.property ?? ""}
        testId="size-property"
        onChange={sizeBy}
      />
      {size && (
        <>
          <SliderField
            label="Smallest"
            min={POINT_RADIUS_MIN}
            max={POINT_RADIUS_MAX}
            value={size.minRadius}
            testId="size-min-radius"
            onChange={(minRadius) => restyle({ size: { ...size, minRadius } })}
          />
          <SliderField
            label="Largest"
            min={POINT_RADIUS_MIN}
            max={POINT_RADIUS_MAX}
            value={size.maxRadius}
            testId="size-max-radius"
            onChange={(maxRadius) => restyle({ size: { ...size, maxRadius } })}
          />
        </>
      )}
    </section>
  );
}

// ---- labels -----------------------------------------------------------------

/**
 * Labels from one column. They need a font of the basemap's labels: when the
 * map says the basemap has none, the section says so. The label is still saved,
 * and shows when the user picks a basemap with labels.
 */
function LabelSection({ entry, features, columns, restyle }: SectionProps) {
  const { label } = entry.style;
  const labelFont = useOverlayReport((s) => s.labelFont);
  return (
    <section
      className={styles.section}
      aria-label="Labels"
      data-testid="style-labels"
    >
      <h5 className={styles.sectionHeading}>Labels</h5>
      {labelFont === null && (
        <p className={styles.note} data-testid="label-no-glyphs">
          This background map has no font for labels. Labels show on one that
          has place names, for example Light or Dark.
        </p>
      )}
      <ChoiceField
        label="Column"
        choices={columns.all}
        none="No labels"
        value={label?.property ?? ""}
        testId="label-property"
        onChange={(property) =>
          restyle({
            label: property
              ? { size: 12, halo: true, ...label, property }
              : undefined,
          })
        }
      />
      {label && (
        <>
          <FilterFields
            label="Only where"
            none="Every place"
            testId="label-only"
            features={features}
            columns={columns}
            stored={label.only}
            apply={(only) => restyle({ label: { ...label, only } })}
          />
          <SliderField
            label="Text size"
            min={LABEL_SIZE_MIN}
            max={LABEL_SIZE_MAX}
            value={label.size}
            testId="label-size"
            onChange={(size) => restyle({ label: { ...label, size } })}
          />
          <Field label="White outline">
            <input
              type="checkbox"
              checked={label.halo}
              data-testid="label-halo"
              onChange={(e) =>
                restyle({ label: { ...label, halo: e.target.checked } })
              }
            />
          </Field>
        </>
      )}
    </section>
  );
}

// ---- filter -----------------------------------------------------------------

/** The comparisons, in the order the menu shows them, with their signs. */
const FILTER_OPS: ReadonlyArray<{ op: FilterOp; sign: string }> = [
  { op: "==", sign: "=" },
  { op: "!=", sign: "≠" },
  { op: "<", sign: "<" },
  { op: ">", sign: ">" },
  { op: "contains", sign: "contains" },
];

const NO_FILTER: FilterStyle = { property: "", op: "==", value: "" };

/** More values than this are typed: a longer list is no help to choose from. */
const VALUE_LIST_MAX = 200;

/** The column's words to choose from, each once, however it is capitalized. */
function wordsOf(features: readonly Feature[], property: string): string[] {
  const seen = new Set<string>();
  return valuesOf(features, property).filter((value) => {
    const key = value.toLowerCase();
    return !seen.has(key) && seen.add(key);
  });
}

/**
 * One comparison with a column. A comparison with no value is not on yet,
 * and one the map cannot use is refused, so what the user chose and typed is
 * kept here until the document takes it.
 */
function FilterFields({
  label,
  none,
  testId,
  features,
  columns,
  stored,
  apply,
}: Pick<SectionProps, "features" | "columns"> & {
  label: string;
  none: string;
  testId: string;
  stored: FilterStyle | undefined;
  /** Give it to the document; false when that refused it. */
  apply: (filter: FilterStyle | undefined) => boolean;
}) {
  const [draft, setDraft] = useState<{
    filter: FilterStyle;
    /** The document's filter when this was typed. */
    over: FilterStyle | undefined;
  } | null>(null);
  // An undo, or an opened map, changes the document's filter and wins.
  const filter =
    draft && draft.over === stored ? draft.filter : stored ?? NO_FILTER;
  const { property, op, value } = filter;
  const change = (patch: Partial<FilterStyle>) => {
    const next = { ...filter, ...patch };
    // Saved without it, the filter keeps to the capitals it was typed with.
    next.anyCase = next.op === "==" || next.op === "!=" ? true : undefined;
    const ready = next.property !== "" && next.value.trim() !== "";
    const wanted = ready ? next : undefined;
    const taken = apply(wanted);
    setDraft({ filter: next, over: taken ? wanted : stored });
  };
  const words = useMemo(
    () =>
      (op === "==" || op === "!=") && !columns.numeric.includes(property)
        ? wordsOf(features, property)
        : [],
    [features, columns, property, op],
  );
  return (
    <>
      <ChoiceField
        label={label}
        choices={columns.all}
        none={none}
        value={property}
        testId={`${testId}-property`}
        // Another column has other values, so the old one says nothing.
        onChange={(column) => change({ ...NO_FILTER, property: column })}
      />
      {property && (
        <>
          <Field label="Compare">
            <select
              value={op}
              data-testid={`${testId}-op`}
              onChange={(e) => change({ op: e.target.value as FilterOp })}
            >
              {FILTER_OPS.map((o) => (
                <option key={o.op} value={o.op}>
                  {o.sign}
                </option>
              ))}
            </select>
          </Field>
          {words.length > 0 && words.length <= VALUE_LIST_MAX ? (
            <ChoiceField
              label="Value"
              choices={words}
              none="Choose…"
              value={value}
              testId={`${testId}-value`}
              onChange={(word) => change({ value: word })}
            />
          ) : (
            <Field label="Value">
              <input
                type="text"
                value={value}
                placeholder={
                  columns.numeric.includes(property) ? "Type a number" : ""
                }
                data-testid={`${testId}-value`}
                onChange={(e) => change({ value: e.target.value })}
              />
            </Field>
          )}
        </>
      )}
    </>
  );
}

/** Draw only the places whose column passes one comparison. */
function FilterSection({ entry, features, columns, restyle }: SectionProps) {
  return (
    <section
      className={styles.section}
      aria-label="Filter"
      data-testid="style-filter"
    >
      <h5 className={styles.sectionHeading}>Filter</h5>
      <FilterFields
        label="Column"
        none="Show all"
        testId="filter"
        features={features}
        columns={columns}
        stored={entry.style.filter}
        apply={(filter) => restyle({ filter })}
      />
    </section>
  );
}
