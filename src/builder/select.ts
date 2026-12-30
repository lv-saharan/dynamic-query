import type {
  Scalar,
  Select,
  Expr,
  Join,
  Order,
  Projection,
} from "../protocol/model.js";
import { comparison, type Field } from "./expressions.js";
import { parseQuery } from "../protocol/parse.js";
import { snapshot } from "../protocol/snapshot.js";
import {
  normalize,
  type NormalizationOptions,
} from "../normalization/index.js";
import type { Resource } from "./resources.js";
import {
  resolveSelection,
  resolveField,
  resolveCondition,
  projectFields,
  type Projector,
  type Key,
  type Selection,
  type Selector,
  type ConditionSelector,
  type Condition,
} from "./selectors.js";

type FilterInput<T> = Expr | string | ConditionSelector<T> | Condition<T>;
type AnyRow = Record<string, Scalar>;
type Column<T> = Key<T> | Exclude<Projection, string>;
type Clause = "where" | "having";
type Logic = "and" | "or";
type Nullable<R> = { [K in keyof R]: R[K] | null };
type MatchingKeys<R, V> = {
  [K in Key<R>]-?: NonNullable<R[K]> extends NonNullable<V>
    ? K
    : NonNullable<V> extends NonNullable<R[K]>
      ? K
      : never;
}[Key<R>];
declare const result: unique symbol;
export type ResultOf<Q> = Q extends { readonly [result]: infer R } ? R : never;

/** from() keeps V2's original in-place semantics. query() branches on each edit.
 * Internal arrays and AST nodes are shared between branches but never edited in place. */
export class SelectBuilder<
  T extends object = AnyRow,
  Keys extends Key<T> | object = Key<T>,
  Persistent extends boolean = false,
  Joined extends object[] = [],
> {
  declare readonly [result]: [Keys] extends [Key<T>]
    ? Pick<T, Extract<Keys, Key<T>>>
    : Keys;
  #data: Select;
  #pending = false;
  #branch: symbol | undefined;
  #persistent: Persistent;
  #last: Partial<Record<Clause, { op: Logic; items: Expr[] }>> = {};
  #joins: string[] = [];
  constructor(resource: string, persistent: Persistent = false as Persistent) {
    this.#persistent = persistent;
    this.#data = { version: 2, operation: "select", resource };
  }
  #check() {
    if (this.#pending) throw new TypeError("Incomplete comparison");
  }
  fork(): this {
    this.#check();
    const next = new SelectBuilder<T, Keys, Persistent, Joined>(
      this.#data.resource,
      this.#persistent,
    );
    next.#data = { ...this.#data };
    next.#last = { ...this.#last };
    next.#joins = this.#joins;
    next.#branch = this.#branch;
    return next as this;
  }
  #next(): this {
    this.#check();
    return this.#persistent ? this.fork() : this;
  }
  select<K extends Key<T>>(
    selector: Selection<T, K>,
  ): SelectBuilder<T, K, Persistent, Joined>;
  select<K extends Key<T>>(
    ...fields: [K, ...K[]]
  ): SelectBuilder<T, K, Persistent, Joined>;
  select(
    ...fields: [Column<T>, ...Column<T>[]]
  ): SelectBuilder<T, never, Persistent, Joined>;
  select(...fields: Projection[] | [Selection<T>]): unknown {
    const next = this.#next();
    if (typeof fields[0] === "function") {
      if (fields.length !== 1)
        throw new TypeError("Use one selection callback");
      next.#data.select = resolveSelection(fields[0]);
    } else
      next.#data.select = (fields as Projection[]).map((f) =>
        typeof f === "string" ? f : snapshot(f),
      );
    return next;
  }
  project<P extends object>(
    fn: Projector<T, Joined, P>,
  ): SelectBuilder<T, P, Persistent, Joined> {
    const next = this.#next();
    if ((next.#data.joins?.length ?? 0) !== next.#joins.length)
      throw new TypeError("Use typed joins with project()");
    next.#data.select = projectFields(
      [next.#data.resource, ...next.#joins],
      fn,
    );
    return next as unknown as SelectBuilder<T, P, Persistent, Joined>;
  }
  distinct() {
    const next = this.#next();
    next.#data.distinct = true;
    return next;
  }

  join(
    resource: string,
    left: string,
    right: string,
    type: Join["type"] = "inner",
  ) {
    const next = this.#next();
    next.#data.joins = [
      ...(next.#data.joins ?? []),
      { resource, left, right, type },
    ];
    return next;
  }
  #typedJoin<R extends object>(
    other: Resource<R>,
    left: Selector<T>,
    right: Selector<R>,
    type: "inner" | "left",
  ) {
    const self = this.#data.resource;
    if (self === other.name || this.#joins.includes(other.name))
      throw new TypeError("Typed joins need unique resource names");
    const next = this.join(
      other.name,
      self + "." + resolveField(left),
      other.name + "." + resolveField(right),
      type,
    );
    next.#joins = [...this.#joins, other.name];
    return next;
  }
  innerJoin<R extends object, K extends Key<T>>(
    other: Resource<R>,
    left: Selector<T, K>,
    right: Selector<NoInfer<R>, MatchingKeys<R, T[NoInfer<K>]>>,
  ): SelectBuilder<T, Keys, Persistent, [...Joined, R]> {
    return this.#typedJoin(
      other,
      left,
      right,
      "inner",
    ) as unknown as SelectBuilder<T, Keys, Persistent, [...Joined, R]>;
  }
  leftJoin<R extends object, K extends Key<T>>(
    other: Resource<R>,
    left: Selector<T, K>,
    right: Selector<NoInfer<R>, MatchingKeys<R, T[NoInfer<K>]>>,
  ): SelectBuilder<T, Keys, Persistent, [...Joined, Nullable<R>]>;
  leftJoin(resource: string, left: string, right: string): this;
  leftJoin<R extends object>(
    other: string | Resource<R>,
    left: string | Selector<T>,
    right: string | Selector<R>,
  ): unknown {
    if (
      typeof other === "string" &&
      typeof left === "string" &&
      typeof right === "string"
    )
      return this.join(other, left, right, "left");
    if (
      typeof other === "object" &&
      typeof left === "function" &&
      typeof right === "function"
    )
      return this.#typedJoin(other, left, right, "left");
    throw new TypeError("Expected resource and two column selectors");
  }
  rightJoin(resource: string, left: string, right: string) {
    return this.join(resource, left, right, "right");
  }
  groupBy(selector: Selection<T>): this;
  groupBy(...fields: Key<T>[]): this;
  groupBy(...fields: Key<T>[] | [Selection<T>]) {
    const next = this.#next();
    if (typeof fields[0] === "function" && fields.length !== 1)
      throw new TypeError("Use one groupBy callback");
    next.#data.groupBy =
      typeof fields[0] === "function"
        ? resolveSelection(fields[0])
        : (fields as Key<T>[]);
    return next;
  }
  orderBy(field: Key<T> | Selector<T>, direction: Order["direction"] = "asc") {
    const name = typeof field === "function" ? resolveField(field) : field;
    const next = this.#next();
    next.#data.orderBy = [
      ...(next.#data.orderBy ?? []),
      { field: name, direction },
    ];
    return next;
  }
  orderByDesc(field: Key<T> | Selector<T>) {
    return this.orderBy(field, "desc");
  }

  #append(target: Clause, expr: Expr, op: Logic) {
    const next = this.#next();
    const previous = next.#data[target];
    if (!previous) next.#data[target] = expr;
    else {
      // Extend only groups created by this chain. External groups keep their boundaries.
      const group = next.#last[target];
      const items =
        group?.op === op ? [...group.items, expr] : [previous, expr];
      next.#data[target] = op === "and" ? { and: items } : { or: items };
      next.#last[target] = { op, items };
    }
    return next;
  }
  #condition(target: Clause, input: FilterInput<T>, op: Logic) {
    this.#check();
    const arg = typeof input === "function" ? resolveCondition(input) : input;
    if (typeof arg !== "string") {
      if (!arg) throw new TypeError("Expected condition");
      return this.#append(target, snapshot(arg), op);
    }
    // A pending comparison belongs only to its own branch.
    if (!this.#persistent) this.#pending = true;
    let used = false;
    const field = comparison(arg, (expr) => {
      if (used) throw new TypeError("Comparison already completed");
      used = true;
      if (!this.#persistent) this.#pending = false;
      return this.#append(target, expr, op);
    });
    return Object.defineProperty(field, "toJSON", {
      value() {
        throw new TypeError("Incomplete comparison");
      },
    });
  }
  where<K extends Key<T>>(
    field: K | ConditionSelector<T, K>,
  ): Field<T[K], this>;
  where(expr: Expr | Condition<T>): this;
  where(arg: FilterInput<T>): unknown {
    return this.#condition("where", arg, "and");
  }
  and<K extends Key<T>>(field: K | ConditionSelector<T, K>): Field<T[K], this>;
  and(expr: Expr | Condition<T>): this;
  and(arg: FilterInput<T>): unknown {
    return this.#condition("where", arg, "and");
  }
  or<K extends Key<T>>(field: K | ConditionSelector<T, K>): Field<T[K], this>;
  or(expr: Expr | Condition<T>): this;
  or(arg: FilterInput<T>): unknown {
    return this.#condition("where", arg, "or");
  }
  having<K extends Key<T>>(
    field: K | ConditionSelector<T, K>,
  ): Field<T[K], this>;
  having(expr: Expr | Condition<T>): this;
  having(arg: FilterInput<T>): unknown {
    return this.#condition("having", arg, "and");
  }

  when(
    flag: unknown,
    apply: (builder: this) => Persistent extends true ? this : void,
  ): this {
    if (!flag) return this;
    if (!this.#persistent) {
      apply(this);
      return this;
    }
    const branch = this.fork();
    const token = Symbol();
    branch.#branch = token;
    const output = apply(branch);
    if (!(output instanceof SelectBuilder) || output.#branch !== token)
      throw new TypeError("when() must return the derived query");
    const next = output.fork();
    next.#branch = this.#branch;
    return next as this;
  }
  skip(offset: number) {
    const next = this.#next();
    next.#data.offset = offset;
    return next;
  }
  take(limit: number) {
    const next = this.#next();
    next.#data.limit = limit;
    return next;
  }
  limit(offset: number, limit: number) {
    const next = this.#next();
    next.#data.offset = offset;
    next.#data.limit = limit;
    return next;
  }
  top(limit: number) {
    return this.limit(0, limit);
  }
  page(page: number, size: number) {
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      !Number.isSafeInteger((page - 1) * size)
    )
      throw new RangeError("Invalid page");
    return this.limit((page - 1) * size, size);
  }
  build(): Select {
    this.#check();
    return parseQuery(this.#data) as Select;
  }
  normalize(options?: NormalizationOptions) {
    const next = this.fork();
    next.#data = normalize(this.#data, options);
    next.#last = {};
    return next;
  }
  toJSON() {
    return this.build();
  }
  toString() {
    return JSON.stringify(this.build());
  }
}

export function from<T extends object = AnyRow>(resource: string) {
  return new SelectBuilder<T>(resource);
}
export function query<T extends object = AnyRow>(resource: string) {
  return new SelectBuilder<T, Partial<T>, true>(resource, true);
}
