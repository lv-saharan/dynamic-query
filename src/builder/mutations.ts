import type { Mutation, Values, Expr } from "../protocol/model.js";
import { parseQuery } from "../protocol/parse.js";
function mutation<M extends Mutation>(data: M): M {
  return parseQuery(data) as M;
}
export const insert = (resource: string, values: Values) =>
  mutation({ version: 2, operation: "insert", resource, values });
export const update = (resource: string, values: Values, where: Expr) =>
  mutation({ version: 2, operation: "update", resource, values, where });
export const del = (resource: string, where: Expr) =>
  mutation({ version: 2, operation: "delete", resource, where });
