import type {
  Expr,
  Ordered,
  Predicate,
  Scalar,
  Select,
  Aggregate,
} from "../protocol/model.js";

export const and = (...items: Expr[]): Expr => ({ and: items });
export const or = (...items: Expr[]): Expr => ({ or: items });
export const not = (item: Expr): Expr => ({ not: item });
export const exists = (query: Select): Expr => ({ exists: query });
export const eq = (field: string, value: Scalar): Predicate => ({
  field,
  op: "eq",
  value,
});
export const ne = (field: string, value: Scalar): Predicate => ({
  field,
  op: "ne",
  value,
});
export const gt = (field: string, value: Ordered): Predicate => ({
  field,
  op: "gt",
  value,
});
export const gte = (field: string, value: Ordered): Predicate => ({
  field,
  op: "gte",
  value,
});
export const lt = (field: string, value: Ordered): Predicate => ({
  field,
  op: "lt",
  value,
});
export const lte = (field: string, value: Ordered): Predicate => ({
  field,
  op: "lte",
  value,
});
export const isNull = (field: string): Predicate => ({ field, op: "isNull" });
export const isNotNull = (field: string): Predicate => ({
  field,
  op: "isNotNull",
});
export const aggregate = (aggregate: Aggregate, field: string, as: string) => ({
  aggregate,
  field,
  as,
});

// Expose only comparisons that make sense for the chosen column.
type Comparisons<V, B> = {
  eq(value: V): B;
  ne(value: V): B;
  in(first: V, ...rest: V[]): B;
  notIn(first: V, ...rest: V[]): B;
  isNull(): B;
  isNotNull(): B;
} & ([V] extends [Ordered]
  ? {
      gt(value: V): B;
      gte(value: V): B;
      lt(value: V): B;
      lte(value: V): B;
      between(lo: V, hi: V): B;
      notBetween(lo: V, hi: V): B;
    }
  : {}) &
  ([V] extends [string]
    ? {
        like(value: string): B;
        notLike(value: string): B;
        contains(value: string): B;
        startsWith(value: string): B;
        notStartsWith(value: string): B;
        endsWith(value: string): B;
        notEndsWith(value: string): B;
      }
    : {});
export type Field<V, B> = Scalar extends V
  ? Comparisons<Scalar, B> & Comparisons<string, B> & Comparisons<number, B>
  : [NonNullable<V>] extends [Scalar]
    ? Comparisons<NonNullable<V>, B>
    : Pick<Comparisons<Scalar, B>, "isNull" | "isNotNull">;

export function comparison<B>(field: string, commit: (expr: Expr) => B) {
  return {
    eq: (value: Scalar) => commit(eq(field, value)),
    ne: (value: Scalar) => commit(ne(field, value)),
    gt: (value: Ordered) => commit(gt(field, value)),
    gte: (value: Ordered) => commit(gte(field, value)),
    lt: (value: Ordered) => commit(lt(field, value)),
    lte: (value: Ordered) => commit(lte(field, value)),
    in: (...value: Scalar[]) => commit({ field, op: "in", value }),
    notIn: (...value: Scalar[]) => commit({ field, op: "notIn", value }),
    between: (lo: Ordered, hi: Ordered) =>
      commit({ field, op: "between", value: [lo, hi] }),
    notBetween: (lo: Ordered, hi: Ordered) =>
      commit({ field, op: "notBetween", value: [lo, hi] }),
    like: (value: string) => commit({ field, op: "like", value }),
    notLike: (value: string) => commit({ field, op: "notLike", value }),
    contains: (value: string) => commit({ field, op: "contains", value }),
    startsWith: (value: string) => commit({ field, op: "startsWith", value }),
    notStartsWith: (value: string) =>
      commit({ field, op: "notStartsWith", value }),
    endsWith: (value: string) => commit({ field, op: "endsWith", value }),
    notEndsWith: (value: string) => commit({ field, op: "notEndsWith", value }),
    isNull: () => commit(isNull(field)),
    isNotNull: () => commit(isNotNull(field)),
  };
}
