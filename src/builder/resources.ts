import { from, query } from "./select.js";
import { resolveSelection, type Key, type Selection } from "./selectors.js";
import { segment } from "../protocol/model.js";

const valid = new RegExp(segment);
export type Resource<T extends object> = ReturnType<typeof defineResource<T>>;
export function defineResource<T extends object>(name: string) {
  if (typeof name !== "string" || !valid.test(name))
    throw new TypeError("Invalid resource name");
  return Object.freeze({
    name,
    from: () => from<T>(name),
    query: () => query<T>(name),
    fields: <K extends Key<T>>(selector: Selection<T, K>) =>
      resolveSelection(selector),
  });
}

/** Schema keys are logical resource names. This does not perform database discovery. */
export function createDatabase<DB extends { [K in keyof DB]: object }>() {
  const resources = new Map<string, Resource<object>>();
  return new Proxy(Object.create(null), {
    get(_, key) {
      if (typeof key !== "string") return undefined;
      let resource = resources.get(key);
      if (!resource) {
        resource = defineResource<object>(key);
        resources.set(key, resource);
      }
      return resource;
    },
    set: () => false,
  }) as { readonly [K in Key<DB>]: Resource<DB[K]> };
}
