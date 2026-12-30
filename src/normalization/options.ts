export class NormalizationError extends TypeError {
  constructor(
    readonly code: "INVALID_OPTIONS" | "INVALID_QUERY",
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = "NormalizationError";
  }
}
const defaults = {
  flattenLogicalGroups: true,
  removeSingleGroups: true,
  removeDoubleNegation: true,
  deduplicate: false,
  sortLogicalGroups: false,
};
export type NormalizationOptions =
  | ({ profile: "standard" | "canonical" } & Partial<
      Record<keyof typeof defaults, never>
    >)
  | ({ profile?: "custom" } & Partial<typeof defaults>);

function invalid(): never {
  throw new NormalizationError(
    "INVALID_OPTIONS",
    "Expected standard, canonical or custom with boolean normalization switches",
  );
}

export function settings(options: NormalizationOptions) {
  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    (Object.getPrototypeOf(options) !== Object.prototype &&
      Object.getPrototypeOf(options) !== null)
  )
    invalid();
  const { profile, ...flags } = options;
  const keys = Object.keys(flags);
  const mode = Object.hasOwn(options, "profile")
    ? profile
    : keys.length
      ? "custom"
      : "standard";
  if (mode !== "custom" && mode !== "standard" && mode !== "canonical")
    invalid();
  if (mode !== "custom" && keys.length) invalid();
  for (const [key, value] of Object.entries(flags)) {
    if (!Object.hasOwn(defaults, key) || typeof value !== "boolean") invalid();
  }
  return {
    profile: mode,
    ...defaults,
    ...(mode === "canonical"
      ? { deduplicate: true, sortLogicalGroups: true }
      : flags),
  };
}
