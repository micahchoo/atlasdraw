// SPDX-License-Identifier: AGPL-3.0-only
//
// freshNames — names that a person can tell apart: "Rectangle",
// "Rectangle 2", "Rectangle 3". The Layers list, My maps and a copy of a
// shared map all number with it.

/**
 * A function that gives `name` when it is free, else the name with the first
 * free number. `taken` is free for nobody, and each given name is taken.
 */
export function freshNames(taken: Iterable<string>): (name: string) => string {
  const used = new Set(taken);
  const next = new Map<string, number>();
  return (name) => {
    let fresh = name;
    let n = next.get(name) ?? 2;
    while (used.has(fresh)) {
      fresh = `${name} ${n++}`;
    }
    next.set(name, n);
    used.add(fresh);
    return fresh;
  };
}
