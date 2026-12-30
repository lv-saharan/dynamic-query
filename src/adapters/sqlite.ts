import { parseQuery } from "../protocol/parse.js";
import { segment, type Expr, type Scalar } from "../protocol/model.js";

export interface ReadPolicy {
  resource: string;
  table: string;
  readable: readonly string[];
  filterable: readonly string[];
  sortable: readonly string[];
  maxRows: number;
  maxOffset?: number;
  maxParameters?: number;
  /** Enable plain column aliases. Source columns still require read permission. */
  allowAliases?: boolean;
  /** Server-owned predicate. May refer to non-public columns. */
  scope?: Expr;
}

const identifier = new RegExp(segment);
function quote(id: string, allowed?: readonly string[]) {
  if (
    typeof id !== "string" ||
    !identifier.test(id) ||
    (allowed && !allowed.includes(id))
  )
    throw new TypeError("Column or table not allowed");
  return '"' + id + '"';
}
const comparisons = {
  eq: "=",
  ne: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  like: "LIKE",
  notLike: "NOT LIKE",
};

export function compileSelect(input: unknown, policy: ReadPolicy) {
  const q = parseQuery(input);
  if (q.operation !== "select" || q.resource !== policy.resource)
    throw new TypeError("Operation or resource not allowed");
  if (q.joins || q.having || q.groupBy)
    throw new TypeError("Unsupported joins or grouping");
  if (
    ![policy.readable, policy.filterable, policy.sortable].every(
      Array.isArray,
    ) ||
    !policy.readable.length
  )
    throw new TypeError("Expected column policy");
  const limit = q.limit ?? policy.maxRows;
  if (
    !Number.isSafeInteger(policy.maxRows) ||
    policy.maxRows < 1 ||
    limit > policy.maxRows
  )
    throw new RangeError("Invalid row limit");
  if (
    policy.maxOffset !== undefined &&
    (!Number.isSafeInteger(policy.maxOffset) ||
      policy.maxOffset < 0 ||
      (q.offset ?? 0) > policy.maxOffset)
  )
    throw new RangeError("Invalid offset");
  const budget = policy.maxParameters ?? 32766;
  if (!Number.isSafeInteger(budget) || budget < 1)
    throw new RangeError("Invalid parameter budget");
  const table = quote(policy.table);
  // Bind filters, scope and ordering to physical columns, never SELECT aliases.
  const source = (id: string, allowed?: readonly string[]) =>
    table + "." + quote(id, allowed);
  const params: (string | number)[] = [];
  function bind(value: Scalar) {
    if (params.length >= budget)
      throw new RangeError("Parameter budget exceeded");
    params.push(typeof value === "boolean" ? Number(value) : value);
    return "?";
  }
  function render(node: Expr, allowed?: readonly string[]): string {
    if ("and" in node)
      return "(" + node.and.map((x) => render(x, allowed)).join(" AND ") + ")";
    if ("or" in node)
      return "(" + node.or.map((x) => render(x, allowed)).join(" OR ") + ")";
    if ("not" in node) return "NOT (" + render(node.not, allowed) + ")";
    if ("exists" in node || (node.boost !== undefined && node.boost !== 1))
      throw new TypeError("Unsupported subquery or weight");
    const column = source(node.field, allowed);
    switch (node.op) {
      case "isNull":
      case "isNotNull":
        return column + (node.op === "isNull" ? " IS NULL" : " IS NOT NULL");
      case "in":
      case "notIn":
        return (
          column +
          (node.op === "in" ? " IN (" : " NOT IN (") +
          node.value.map(bind).join(", ") +
          ")"
        );
      case "between":
      case "notBetween":
        return (
          column +
          (node.op === "between" ? " BETWEEN " : " NOT BETWEEN ") +
          bind(node.value[0]) +
          " AND " +
          bind(node.value[1])
        );
      case "startsWith":
      case "notStartsWith":
      case "endsWith":
      case "notEndsWith":
      case "contains": {
        if (node.value.includes("\0"))
          throw new TypeError("NUL in string match");
        const literal = node.value.replace(/[!%_]/g, "!$&");
        const prefix =
          node.op === "startsWith" || node.op === "notStartsWith" ? "" : "%";
        const suffix =
          node.op === "endsWith" || node.op === "notEndsWith" ? "" : "%";
        return (
          column +
          (node.op.startsWith("not") ? " NOT LIKE " : " LIKE ") +
          bind(prefix + literal + suffix) +
          " ESCAPE '!'"
        );
      }
      case "like":
      case "notLike":
        if (node.value.includes("\0"))
          throw new TypeError("NUL in LIKE pattern");
        return column + " " + comparisons[node.op] + " " + bind(node.value);
      case "eq":
      case "ne":
      case "gt":
      case "gte":
      case "lt":
      case "lte":
        return column + " " + comparisons[node.op] + " " + bind(node.value);
      default:
        throw new TypeError("Unsupported operator");
    }
  }
  const labels = new Set<string>();
  const fields = (q.select ?? policy.readable).map((f) => {
    if (
      typeof f !== "string" &&
      (!q.select || policy.allowAliases !== true || f.aggregate !== undefined)
    )
      throw new TypeError("Unsupported projection");
    const name = typeof f === "string" ? f : f.as;
    const key = name.toLowerCase();
    if (labels.has(key)) throw new TypeError("Duplicate result column");
    labels.add(key);
    return typeof f === "string"
      ? source(f, policy.readable)
      : source(f.field, policy.readable) + " AS " + quote(f.as);
  });
  let sql =
    "SELECT " +
    (q.distinct ? "DISTINCT " : "") +
    fields.join(", ") +
    " FROM " +
    table;
  const clauses: string[] = [];
  if (policy.scope !== undefined) {
    const scoped = parseQuery({
      version: 2,
      operation: "select",
      resource: q.resource,
      where: policy.scope,
    });
    if (scoped.operation !== "select" || !scoped.where)
      throw new TypeError("Invalid scope");
    clauses.push(render(scoped.where));
  }
  if (q.where) clauses.push(render(q.where, policy.filterable));
  if (clauses.length)
    sql += " WHERE " + clauses.map((s) => "(" + s + ")").join(" AND ");
  if (q.orderBy)
    sql +=
      " ORDER BY " +
      q.orderBy
        .map(
          (o) =>
            source(o.field, policy.sortable) + " " + o.direction.toUpperCase(),
        )
        .join(", ");
  sql += " LIMIT " + bind(limit);
  if (q.offset !== undefined) sql += " OFFSET " + bind(q.offset);
  return { sql, params };
}
