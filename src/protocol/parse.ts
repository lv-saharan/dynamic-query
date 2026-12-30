import validate from "./validator.js";
import { type Query } from "./model.js";
import { snapshot } from "./snapshot.js";
import { schemaError } from "./error.js";

export function parseQuery(input: unknown): Query {
  const data = snapshot(input);
  if (!validate(data)) throw schemaError(validate.errors ?? []);
  return data as Query;
}
