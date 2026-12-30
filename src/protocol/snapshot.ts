import { maxItems, maxDepth, maxNodes } from "./model.js";
import { pointer, QueryValidationError } from "./error.js";

// Take ownership of plain data before schema validation. Never call accessors,
// iterators, or toJSON on input. No valid V2 array has an array as a direct child.
export function snapshot<T>(input: T): T {
  let nodes = 0;
  function read(parent: object, key: string, path: string, depth: number) {
    const descriptor = Object.getOwnPropertyDescriptor(parent, key);
    if (!descriptor || !("value" in descriptor))
      throw new QueryValidationError(
        "INVALID_VALUE",
        path,
        "expected a JSON data property",
      );
    return copy(descriptor.value, path, depth);
  }
  function copy(x: unknown, path: string, depth: number): unknown {
    if (
      x === null ||
      typeof x === "string" ||
      typeof x === "boolean" ||
      (typeof x === "number" && Number.isFinite(x))
    )
      return x;
    if (typeof x !== "object")
      throw new QueryValidationError(
        "INVALID_VALUE",
        path,
        "expected a JSON value",
      );
    if (Array.isArray(x)) {
      if (x.length > maxItems)
        throw new QueryValidationError("QUERY_LIMIT", path, "list too long");
      const result = [];
      for (let i = 0; i < x.length; i++) {
        const child = path + "/" + i;
        const item = Object.getOwnPropertyDescriptor(x, i);
        if (!item || !("value" in item) || Array.isArray(item.value))
          throw new QueryValidationError(
            "INVALID_VALUE",
            child,
            "expected a JSON list element",
          );
        result.push(copy(item.value, child, depth));
      }
      return result;
    }
    if (depth > maxDepth)
      throw new QueryValidationError("QUERY_LIMIT", path, "too deep");
    const proto = Object.getPrototypeOf(x);
    if (proto !== Object.prototype && proto !== null)
      throw new QueryValidationError(
        "INVALID_VALUE",
        path,
        "plain object required",
      );
    if (
      path !== "/values" &&
      (Object.hasOwn(x, "op") ||
        Object.hasOwn(x, "and") ||
        Object.hasOwn(x, "or") ||
        Object.hasOwn(x, "not") ||
        Object.hasOwn(x, "exists")) &&
      ++nodes > maxNodes
    )
      throw new QueryValidationError("QUERY_LIMIT", path, "too many nodes");
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(x)) {
      const value = read(x, key, path + pointer(key), depth + 1);
      if (key === "__proto__")
        Object.defineProperty(result, key, {
          value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      else result[key] = value;
    }
    return result;
  }
  return copy(input, "", 0) as T;
}
