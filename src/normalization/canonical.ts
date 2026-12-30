// Only called on validated V2 JSON. The comparator is shared by all logical groups.
function rank(x: unknown) {
  if (x === null) return 0;
  if (typeof x === "boolean") return 1;
  if (typeof x === "number") return 2;
  if (typeof x === "string") return 3;
  return Array.isArray(x) ? 4 : 5;
}

export function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  const order = rank(a) - rank(b);
  if (order) return order;
  if (typeof a === "boolean") return a ? 1 : -1;
  if (typeof a === "number") return a < (b as number) ? -1 : 1;
  if (typeof a === "string") return a < (b as string) ? -1 : 1;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    for (let i = 0; i < Math.min(a.length, other.length); i++) {
      const diff = compare(a[i], other[i]);
      if (diff) return diff;
    }
    return a.length - other.length;
  }
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  const x = Object.keys(left).sort(),
    y = Object.keys(right).sort();
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const diff = compare(x[i], y[i]) || compare(left[x[i]], right[y[i]]);
    if (diff) return diff;
  }
  return x.length - y.length;
}

export function stableJSON(data: unknown): string {
  return JSON.stringify(data, (_, v) => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, v[k]]),
    );
  });
}
