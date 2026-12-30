export type Scalar = string | number | boolean;
export type Values = Record<string, Scalar | null>;
export const operators = {
  equality: ["eq", "ne"],
  ordered: ["gt", "gte", "lt", "lte"],
  text: [
    "like",
    "notLike",
    "startsWith",
    "notStartsWith",
    "endsWith",
    "notEndsWith",
    "contains",
  ],
  list: ["in", "notIn"],
  range: ["between", "notBetween"],
  unary: ["isNull", "isNotNull"],
} as const;
type Op<K extends keyof typeof operators> = (typeof operators)[K][number];
export type Ordered = string | number;
export type Predicate = { field: string; boost?: number } & (
  | { op: Op<"equality">; value: Scalar }
  | { op: Op<"ordered">; value: Ordered }
  | { op: Op<"text">; value: string }
  | { op: Op<"list">; value: readonly Scalar[] }
  | { op: Op<"range">; value: readonly [Ordered, Ordered] }
  | { op: Op<"unary"> }
);
export type Expr =
  | Predicate
  | { and: readonly Expr[] }
  | { or: readonly Expr[] }
  | { not: Expr }
  | { exists: Select };
export type Aggregate = "count" | "sum" | "avg" | "min" | "max";
export type Projection =
  | string
  | { field: string; as: string; aggregate?: Aggregate };
export type Join = {
  resource: string;
  type: "inner" | "left" | "right";
  left: string;
  right: string;
};
export type Order = { field: string; direction: "asc" | "desc" };
type Base = { version: 2; resource: string };
export type Select = Base & {
  operation: "select";
  select?: Projection[];
  distinct?: boolean;
  where?: Expr;
  having?: Expr;
  joins?: Join[];
  groupBy?: string[];
  orderBy?: Order[];
  offset?: number;
  limit?: number;
};
export type Mutation = Base &
  (
    | { operation: "insert"; values: Values }
    | { operation: "update"; values: Values; where: Expr }
    | { operation: "delete"; where: Expr }
  );
export type Query = Select | Mutation;
export const segment = "^[A-Za-z_][A-Za-z0-9_]*$";
export const maxItems = 256;
export const maxDepth = 32;
export const maxNodes = 256;
