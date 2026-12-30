export type Issue = {
  instancePath: string;
  keyword: string;
  message: string;
  params: {
    missingProperty?: string;
    additionalProperty?: string;
    tag?: string;
    propertyName?: string;
  };
};

export type ValidationCode =
  | "INVALID_QUERY"
  | "INVALID_OPERATION"
  | "INVALID_OPERATOR"
  | "INVALID_VALUE"
  | "MISSING_PROPERTY"
  | "UNKNOWN_PROPERTY"
  | "QUERY_LIMIT";
export class QueryValidationError extends TypeError {
  constructor(
    readonly code: ValidationCode,
    readonly path: string,
    detail: string,
  ) {
    super("Invalid query at $" + path + ": " + detail);
    this.name = "QueryValidationError";
  }
}

export function pointer(key: string) {
  if (!key.includes("/") && !key.includes("~")) return "/" + key;
  return "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
}

export function schemaError(issues: Issue[] = []) {
  // At projection unions prefer an error on a specific member over the union itself.
  const issue = issues.reduce<Issue | undefined>(
    (best, next) =>
      !best ||
      next.instancePath.split("/").length > best.instancePath.split("/").length
        ? next
        : best,
    undefined,
  );
  if (!issue)
    return new QueryValidationError("INVALID_QUERY", "", "invalid structure");
  const { instancePath: path, keyword, params, message } = issue;
  if (keyword === "discriminator" && params.tag) {
    const tag = params.tag;
    return new QueryValidationError(
      tag === "op" ? "INVALID_OPERATOR" : "INVALID_OPERATION",
      path + pointer(tag),
      "missing or unsupported " + tag,
    );
  }
  if (params.missingProperty)
    return new QueryValidationError(
      "MISSING_PROPERTY",
      path + pointer(params.missingProperty),
      message,
    );
  if (params.additionalProperty !== undefined)
    return new QueryValidationError(
      "UNKNOWN_PROPERTY",
      path + pointer(params.additionalProperty),
      "unexpected property",
    );
  return new QueryValidationError("INVALID_VALUE", path, message);
}
