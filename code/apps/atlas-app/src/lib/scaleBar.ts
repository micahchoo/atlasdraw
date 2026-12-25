// SPDX-License-Identifier: AGPL-3.0-only
//
// The scale bar's length and label. The status bar and the PDF both take
// it from here, so one view has one scale on the screen and on paper.
// Its own module: print-pdf.ts carries pdf-lib, which must stay out of the
// boot chunk.

import type { UnitSystem } from "@atlasdraw/tools";

const METERS_PER_FOOT = 0.3048;
const METERS_PER_MILE = 1609.344;

/** The largest 1, 2 or 5 × 10^n that is not more than `x`. */
function niceFloor(x: number): number {
  let power = 10 ** Math.floor(Math.log10(x));
  // log10 of an exact power of ten can land a hair under the integer.
  if (x / power >= 10) {
    power *= 10;
  }
  const mantissa = x / power;
  const step = mantissa >= 5 ? 5 : mantissa >= 2 ? 2 : 1;
  return step * power;
}

/** `2000` → "2,000"; `0.5` → "0.5". */
function formatAmount(n: number): string {
  return n >= 1
    ? Math.round(n).toLocaleString("en-US")
    : String(Number(n.toPrecision(1)));
}

export interface ScaleBar {
  /** Ground distance the bar stands for. */
  meters: number;
  /** Length of the bar, in the unit of `maxLength`. */
  length: number;
  label: string;
}

/**
 * The longest round-number bar (1, 2 or 5 × 10^n of one unit) that fits in
 * `maxLength`, where one unit of length (a CSS px, a point of paper) is
 * `metersPerUnit` of ground. Metric uses m below a kilometre and km from
 * there; imperial uses ft below a mile and mi from there.
 */
export function scaleBar(
  metersPerUnit: number,
  maxLength: number,
  system: UnitSystem,
): ScaleBar {
  const maxMeters = maxLength * metersPerUnit;
  let unitMeters: number;
  let unitName: string;
  if (system === "metric") {
    const km = maxMeters >= 1000;
    unitMeters = km ? 1000 : 1;
    unitName = km ? "km" : "m";
  } else {
    const mi = maxMeters >= METERS_PER_MILE;
    unitMeters = mi ? METERS_PER_MILE : METERS_PER_FOOT;
    unitName = mi ? "mi" : "ft";
  }
  const amount = niceFloor(maxMeters / unitMeters);
  const meters = amount * unitMeters;
  return {
    meters,
    length: meters / metersPerUnit,
    label: `${formatAmount(amount)} ${unitName}`,
  };
}
