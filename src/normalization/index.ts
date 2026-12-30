import type { Expr, Query, Select, Mutation } from "../protocol/model.js";
import { parseQuery } from "../protocol/parse.js";
import { compare, stableJSON } from "./canonical.js";
import {
  NormalizationError,
  settings,
  type NormalizationOptions,
} from "./options.js";
export { NormalizationError, type NormalizationOptions };

export type NormalizationChange = {
  rule: "DQ-N001" | "DQ-N002" | "DQ-N003" | "DQ-N004" | "DQ-N005" | "DQ-N006";
  path: string;
  removedNodes: number;
};
export type NormalizationReport = {
  query: Query;
  profile: "standard" | "canonical" | "custom";
  beforeNodes: number;
  afterNodes: number;
  changes: NormalizationChange[];
  skipped: "EXPLICIT_BOOST" | null;
};

function visit(query: Query, walk: (node: Expr) => void) {
  if ("where" in query && query.where) walk(query.where);
  if (query.operation === "select" && query.having) walk(query.having);
}
function count(node: Expr, onBoost?: () => void): number {
  let total = 1;
  const add = (child: Expr) => {
    total += count(child, onBoost);
  };
  if ("and" in node) node.and.forEach(add);
  else if ("or" in node) node.or.forEach(add);
  else if ("not" in node) add(node.not);
  else if ("exists" in node) visit(node.exists, add);
  else if (node.boost !== undefined) onBoost?.();
  return total;
}

export function explainNormalization(
  input: unknown,
  options: NormalizationOptions = {},
): NormalizationReport {
  const config = settings(options);
  let query: Query;
  try {
    query = parseQuery(input);
  } catch (error) {
    throw new NormalizationError(
      "INVALID_QUERY",
      error instanceof Error ? error.message : "Invalid V2 query",
      error,
    );
  }
  const changes: NormalizationChange[] = [];
  let weighted = false,
    beforeNodes = 0;
  visit(query, (node) => {
    beforeNodes += count(node, () => {
      weighted = true;
    });
  });
  const record = (
    rule: NormalizationChange["rule"],
    path: string,
    removedNodes: number,
  ) => {
    changes.push({ rule, path, removedNodes });
  };
  // Only the private snapshot returned by parseQuery is rewritten.
  function rewrite(q: Query, path: string) {
    if ("where" in q && q.where) q.where = walk(q.where, path + ".where");
    if (q.operation === "select" && q.having)
      q.having = walk(q.having, path + ".having");
  }
  function walk(node: Expr, path: string): Expr {
    if ("field" in node) return node;
    if ("exists" in node) {
      rewrite(node.exists, path + ".exists");
      return node;
    }
    if ("not" in node) {
      const child = walk(node.not, path + ".not");
      if (config.removeDoubleNegation && "not" in child) {
        record("DQ-N004", path, 2);
        return child.not;
      }
      return { not: child };
    }
    const isAnd = "and" in node;
    const op = isAnd ? "and" : "or";
    const items = isAnd ? node.and : node.or;
    let children: Expr[] = [];
    let flattened = 0;
    items.forEach((item, index) => {
      const child = walk(item, path + "." + op + "[" + index + "]");
      const nested =
        isAnd && "and" in child
          ? child.and
          : !isAnd && "or" in child
            ? child.or
            : undefined;
      if (config.flattenLogicalGroups && nested) {
        children.push(...nested);
        flattened++;
      } else children.push(child);
    });
    if (flattened) record(isAnd ? "DQ-N001" : "DQ-N002", path, flattened);
    if (config.deduplicate) {
      const seen = new Set<string>();
      let removed = 0;
      children = children.filter((child) => {
        // Validated leaves have a fixed shape. Explicit boost skips this
        // pass, so a tuple avoids sorting and cloning every predicate object.
        const key =
          "field" in child
            ? JSON.stringify([
                child.field,
                child.op,
                "value" in child ? child.value : null,
              ])
            : stableJSON(child);
        if (seen.has(key)) {
          removed += count(child);
          return false;
        }
        seen.add(key);
        return true;
      });
      if (removed) record("DQ-N005", path, removed);
    }
    if (
      config.sortLogicalGroups &&
      children.some((x, i) => i > 0 && compare(children[i - 1], x) > 0)
    ) {
      children.sort(compare);
      record("DQ-N006", path, 0);
    }
    if (config.removeSingleGroups && children.length === 1) {
      record("DQ-N003", path, 1);
      return children[0];
    }
    return isAnd ? { and: children } : { or: children };
  }
  if (!weighted) rewrite(query, "$");
  let afterNodes = 0;
  visit(query, (node) => {
    afterNodes += count(node);
  });
  return {
    query,
    profile: config.profile,
    beforeNodes,
    afterNodes,
    changes,
    skipped: weighted ? "EXPLICIT_BOOST" : null,
  };
}

export function normalize(
  input: Select,
  options?: NormalizationOptions,
): Select;
export function normalize<M extends Mutation>(
  input: M,
  options?: NormalizationOptions,
): Extract<Mutation, { operation: M["operation"] }>;
export function normalize(
  input: unknown,
  options?: NormalizationOptions,
): Query;
export function normalize(
  input: unknown,
  options?: NormalizationOptions,
): Query {
  return explainNormalization(input, options).query;
}
export function queryKey(input: unknown): string {
  return "DQ-N/1.0:" + stableJSON(normalize(input, { profile: "canonical" }));
}
export function queryEquals(a: unknown, b: unknown): boolean {
  return queryKey(a) === queryKey(b);
}
