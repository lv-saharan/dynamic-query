import type {
  Expr,
  Projection,
  Aggregate,
  Ordered,
} from "../protocol/model.js";
import { comparison, type Field } from "./expressions.js";

export type Key<T> = Extract<keyof T, string>;
const column = Symbol("column");
declare const value: unique symbol;
type Ref<K extends string = string, V = unknown> = {
  readonly [column]: K;
  readonly [value]: V;
};
export type Columns<T> = {
  readonly [K in Key<T>]-?: Ref<K, T[K]> & Field<T[K], Expr>;
};
export type Selector<T, K extends Key<T> = Key<T>> = (
  row: ProjectionColumns<T>,
) => Ref<K>;
export type Selection<T, K extends Key<T> = Key<T>> = (
  row: ProjectionColumns<T>,
) => Ref<K> | readonly [Ref<K>, ...Ref<K>[]];
export type ConditionSelector<T, K extends Key<T> = Key<T>> = (
  row: Columns<T>,
) => Ref<K>;
export type Condition<T> = (row: Columns<T>) => Expr;

function columns<T>(prefix = "", capture?: (node: Expr) => Expr): Columns<T> {
  const refs = new Map<string, Ref>();
  return new Proxy(Object.create(null), {
    get(_, key) {
      if (typeof key !== "string") return undefined;
      let ref = refs.get(key);
      if (!ref) {
        const name = prefix + key;
        // Projection-only callbacks do not need the comparison method table.
        ref = Object.freeze({
          [column]: name,
          ...(capture ? comparison(name, capture) : {}),
        }) as Ref;
        refs.set(key, ref);
      }
      return ref;
    },
    set: () => false,
  });
}
function isRef(x: unknown): x is Ref {
  return typeof x === "object" && x !== null && Object.hasOwn(x, column);
}
function fieldName(x: unknown) {
  if (!isRef(x)) throw new TypeError("Select a column property");
  return x[column];
}
export function resolveField<T>(selector: Selector<T>) {
  return fieldName(selector(columns<T>()));
}
export function resolveSelection<T, K extends Key<T>>(
  selector: Selection<T, K>,
): K[] {
  const selected = selector(columns<T>());
  const list = Array.isArray(selected) ? selected : [selected];
  if (!list.length) throw new TypeError("Select at least one column");
  return list.map(fieldName) as K[];
}

// A JS && can discard the first predicate. Verify that comparisons actually
// created in this callback were included in its result. Short-circuited code
// never runs and must also be checked statically.
export function resolveCondition<T>(
  selector: ConditionSelector<T> | Condition<T>,
) {
  const issued = new Set<Expr>();
  const result = selector(
    columns<T>("", (node) => {
      issued.add(node);
      return node;
    }),
  );
  if (issued.size === 1 && issued.has(result as Expr)) return result as Expr;
  if (issued.size) {
    const stack: unknown[] = [result];
    const visited = new Set<object>();
    while (stack.length && issued.size) {
      const node = stack.pop();
      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);
      issued.delete(node as Expr);
      if ("and" in node && Array.isArray(node.and))
        for (const child of node.and) stack.push(child);
      if ("or" in node && Array.isArray(node.or))
        for (const child of node.or) stack.push(child);
      if ("not" in node) stack.push(node.not);
    }
    if (issued.size)
      throw new TypeError(
        "Discarded predicate: use and(), or(), not() instead of JavaScript logical operators",
      );
  }
  if (isRef(result)) return result[column];
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new TypeError("Return a column or an expression from the condition");
  return result;
}

// Alias projections use only column references, never comparison methods.
type ProjectionColumns<T> = { readonly [K in Key<T>]-?: Ref<K, T[K]> };
type ProjectionRows<T, J extends object[]> = [
  ProjectionColumns<T>,
  ...{ [I in keyof J]: ProjectionColumns<J[I]> },
];
type Metric<V> = Ref<string, V> & { readonly aggregate: Aggregate };
type Operand<V = unknown> = Ref<string, V> & { readonly aggregate?: never };
// Infer the public value shape directly, so declaration emit never exposes
// the private column symbols in downstream DTOs.
export type Projector<T, J extends object[], Row extends object> = (
  ...rows: ProjectionRows<T, J>
) => { [K in keyof Row]: Ref<string, Row[K]> };
function metric<V>(aggregate: Aggregate, field?: Ref): Metric<V> {
  if (field && "aggregate" in field) throw new TypeError("Nested aggregate");
  return Object.freeze({
    aggregate,
    [column]: field === undefined ? "*" : fieldName(field),
  }) as Metric<V>;
}
export const count = (field?: Operand) => metric<number>("count", field);
export const avg = (field: Operand<number | null | undefined>) =>
  metric<number | null>("avg", field);
export const sum = (field: Operand<number | null | undefined>) =>
  metric<number | null>("sum", field);
export const min = <V extends Ordered | null | undefined>(field: Operand<V>) =>
  metric<NonNullable<V> | null>("min", field);
export const max = <V extends Ordered | null | undefined>(field: Operand<V>) =>
  metric<NonNullable<V> | null>("max", field);

export function projectFields<T, J extends object[], P extends object>(
  names: string[],
  project: Projector<T, J, P>,
): Projection[] {
  const rows = names.map((name) =>
    columns(names.length === 1 ? "" : name + "."),
  ) as unknown as ProjectionRows<T, J>;
  const result = project(...rows);
  if (
    !result ||
    Array.isArray(result) ||
    typeof result !== "object" ||
    !Object.keys(result).length
  )
    throw new TypeError("Return a nonempty alias object");
  return Object.entries<Ref>(result as Record<string, Ref>).map(([as, ref]) => {
    const field = fieldName(ref);
    return "aggregate" in ref
      ? { field, as, aggregate: ref.aggregate as Aggregate }
      : { field, as };
  });
}
