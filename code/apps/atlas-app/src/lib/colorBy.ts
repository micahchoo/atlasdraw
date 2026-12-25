// SPDX-License-Identifier: AGPL-3.0-only
//
// Color a data layer by one of its columns: what the style panel fills in
// from the layer's own values, so that a choice of column is a finished
// style. The compiler is data-blind (packages/basemap style-compiler.ts), so
// the values are read here.
//
//   columnsOf(features)      the layer's columns, and which hold numbers
//   byCategory / byNumber    the expression for a column
//   valuesOf                 a column's values, for a list to choose from
//   RAMPS / pickEvenly       the color ramps, and some of their colors
//   categoryOf / isOther     the class one feature falls in, as the map
//                            draws it, for the panel and the legend

import { attributeText } from "./featureHit";

import type { StyleExpression } from "@atlasdraw/basemap";
import type { Feature } from "geojson";

type Properties = Record<string, unknown> | null | undefined;
type Categorical = Extract<StyleExpression, { kind: "categorical" }>;
type Graduated = Extract<StyleExpression, { kind: "graduated" }>;

/**
 * Colors for categories, each clearly different from the others and from
 * OTHER_COLOR, to a color-blind reader too. The first ones differ the most.
 */
const CATEGORY_COLORS = [
  "#1971c2",
  "#e8590c",
  "#0b5345",
  "#da77f2",
  "#a61e4d",
  "#fcc419",
  "#212529",
  "#66d9e8",
  "#51cf66",
  "#f783ac",
  "#a0703c",
  "#1b2a6b",
];
/** A feature with none of the values: a grey that still shows on the map. */
const OTHER_COLOR = "#868e96";

/** Five colors each, from ColorBrewer and Matplotlib. */
export const RAMPS: Record<string, string[]> = {
  Viridis: ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"],
  Magma: ["#000004", "#51127c", "#b73779", "#fc8961", "#fcfdbf"],
  Set2: ["#66c2a5", "#fc8d62", "#8da0cb", "#e78ac3", "#a6d854"],
  Pastel1: ["#fbb4ae", "#b3cde3", "#ccebc5", "#decbe4", "#fed9a6"],
  OrRd: ["#fef0d9", "#fdcc8a", "#fc8d59", "#e34a33", "#b30000"],
  YlGnBu: ["#ffffcc", "#a1dab4", "#41b6c4", "#2c7fb8", "#253494"],
};

/** `count` items of a list, evenly picked from its first to its last. */
export function pickEvenly<T>(list: readonly T[], count: number): T[] {
  return Array.from(
    { length: count },
    (_, i) =>
      list[Math.round((i / Math.max(1, count - 1)) * (list.length - 1))],
  );
}

const isBlank = (value: unknown) => attributeText(value).trim() === "";

/** The columns, in the order first seen, and those that hold only numbers. */
export function columnsOf(features: readonly Feature[]): {
  all: string[];
  numeric: string[];
} {
  const isNumeric = new Map<string, boolean | undefined>();
  for (const { properties } of features) {
    for (const [key, value] of Object.entries(properties ?? {})) {
      const before = isNumeric.get(key);
      isNumeric.set(
        key,
        // An empty cell says nothing about its column.
        isBlank(value) ? before : typeof value === "number" && before !== false,
      );
    }
  }
  const all = [...isNumeric.keys()];
  return { all, numeric: all.filter((key) => isNumeric.get(key)) };
}

const collator = new Intl.Collator(undefined, { numeric: true });

/** The column's values as text, the most frequent first, without blanks. */
export function valuesOf(
  features: readonly Feature[],
  property: string,
): string[] {
  const counts = new Map<string, number>();
  for (const { properties } of features) {
    const value = properties?.[property];
    if (!isBlank(value)) {
      const text = attributeText(value);
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
  }
  return [...counts.keys()].sort(
    (a, b) => counts.get(b)! - counts.get(a)! || collator.compare(a, b),
  );
}

/** Each frequent value of the column in its own color, the rest in "Other". */
export function byCategory(
  features: readonly Feature[],
  property: string,
): Categorical {
  return {
    kind: "categorical",
    property,
    // MapLibre matches whole numbers and text only, and one type at a time.
    // As text, a decimal, a yes/no value and a mixed column match too.
    asText: true,
    stops: valuesOf(features, property)
      .slice(0, CATEGORY_COLORS.length)
      .map((value, i) => ({ value, color: CATEGORY_COLORS[i] })),
    fallback: OTHER_COLOR,
  };
}

/**
 * The column to start "By category" with: the first whose values repeat and
 * all get a color. A date or an address, one value per row, says little.
 */
export function categoryColumn(
  features: readonly Feature[],
  columns: readonly string[],
): string {
  const fits = (property: string) => {
    const count = valuesOf(features, property).length;
    return (
      count > 1 && count <= CATEGORY_COLORS.length && count < features.length
    );
  };
  return columns.find(fits) ?? columns[0];
}

/** How many colors a number column gets. */
const STEPS = 5;

/** Steps from the smallest to the largest value, round numbers between. */
function evenSteps(min: number, max: number): number[] {
  const unit = 10 ** (Math.floor(Math.log10(max - min)) - 1);
  return Array.from({ length: STEPS }, (_, i) => {
    if (i === 0 || i === STEPS - 1) {
      return i === 0 ? min : max;
    }
    const step = min + ((max - min) * i) / (STEPS - 1);
    // 3 * 0.1 is 0.30000000000000004; 12 digits drop the tail.
    return Number((Math.round(step / unit) * unit).toPrecision(12));
  });
}

/**
 * The column's numbers on a color ramp. "quantile" puts the same number of
 * rows between the steps, for a column with a few very large values; every
 * other method is even steps. A column with few numbers gets a step at each.
 */
export function byNumber(
  features: readonly Feature[],
  property: string,
  method: Graduated["method"],
  ramp: readonly string[],
): Graduated {
  const sorted = features
    .map((f) => f.properties?.[property])
    .filter((v): v is number => typeof v === "number")
    .sort((a, b) => a - b);
  const distinct = sorted.filter((v, i) => v !== sorted[i - 1]);
  const steps =
    distinct.length <= STEPS
      ? distinct
      : method === "quantile"
      ? // Skewed data repeats a value; MapLibre needs ascending steps.
        [...new Set(pickEvenly(sorted, STEPS))]
      : evenSteps(sorted[0], sorted[sorted.length - 1]);
  const colors = pickEvenly(ramp, steps.length);
  return {
    kind: "graduated",
    property,
    method,
    stops: steps.map((stop, i) => ({ stop, color: colors[i] })),
    fallback: OTHER_COLOR,
  };
}

/** The category one feature is drawn as; undefined is "Other". */
export function categoryOf(expression: Categorical, properties: Properties) {
  const value = properties?.[expression.property];
  const drawn = expression.asText ? attributeText(value) : value;
  return expression.stops.find((s) => s.value === drawn);
}

/** The map draws this feature in the expression's "Other" color. */
export function isOther(
  expression: StyleExpression,
  properties: Properties,
): boolean {
  return expression.kind === "categorical"
    ? !categoryOf(expression, properties)
    : typeof properties?.[expression.property] !== "number";
}
