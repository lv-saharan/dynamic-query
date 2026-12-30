// The published schema and the standalone ESM validator share one definition.
import { writeFileSync } from "node:fs";
import Ajv from "ajv";
import standalone from "ajv/dist/standalone/index.js";
import { operators, maxItems, segment } from "../dist/protocol/model.js";

const ref = (name) => ({ $ref: "#/definitions/" + name });
const object = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const list = (items, minItems = 1, max = maxItems) => ({
  type: "array",
  items,
  minItems,
  maxItems: max,
});
const choice = (...items) => ({ enum: items });
const id = { type: "string", pattern: segment };
const field = {
  type: "string",
  pattern: "^[A-Za-z_][A-Za-z0-9_]*([.][A-Za-z_][A-Za-z0-9_]*)*$",
};
const scalar = { type: ["string", "number", "boolean"] };
const ordered = { type: ["string", "number"] };
const integer = (minimum) => ({
  type: "integer",
  minimum,
  maximum: Number.MAX_SAFE_INTEGER,
});
const expr = ref("expr");
const predicate = (ops, value) =>
  object(
    {
      field,
      op: choice(...ops),
      boost: { type: "number" },
      ...(value ? { value } : {}),
    },
    value ? ["field", "op", "value"] : ["field", "op"],
  );
const values = {
  type: "object",
  minProperties: 1,
  propertyNames: id,
  additionalProperties: { type: [...scalar.type, "null"] },
};
const request = (operation, props, required = Object.keys(props)) =>
  object(
    {
      version: { const: 2 },
      operation: { const: operation },
      resource: id,
      ...props,
    },
    ["version", "operation", "resource", ...required],
  );
const definitions = {
  expr: {
    anyOf: [
      object({ and: list(expr) }),
      object({ or: list(expr) }),
      object({ not: expr }),
      object({ exists: ref("select") }),
      predicate(operators.equality, scalar),
      predicate(operators.ordered, ordered),
      predicate(operators.text, { type: "string" }),
      predicate(operators.list, list(scalar)),
      predicate(operators.range, list(ordered, 2, 2)),
      predicate(operators.unary),
    ],
  },
  select: request(
    "select",
    {
      select: list({
        anyOf: [
          field,
          object({ field, as: id }),
          object({
            field,
            as: id,
            aggregate: choice("sum", "avg", "min", "max"),
          }),
          object({
            field: { anyOf: [field, { const: "*" }] },
            as: id,
            aggregate: { const: "count" },
          }),
        ],
      }),
      distinct: { type: "boolean" },
      where: expr,
      having: expr,
      joins: list(
        object({
          resource: id,
          type: choice("inner", "left", "right"),
          left: field,
          right: field,
        }),
      ),
      orderBy: list(object({ field, direction: choice("asc", "desc") })),
      groupBy: list(field),
      offset: integer(0),
      limit: integer(1),
    },
    [],
  ),
  insert: request("insert", { values }),
  update: request("update", { values, where: expr }),
  delete: request("delete", { where: expr }),
};
const schema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  definitions,
  anyOf: ["select", "insert", "update", "delete"].map(ref),
};
const ajv = new Ajv({
  allowUnionTypes: true,
  discriminator: true,
  inlineRefs: false,
  ownProperties: true,
  code: { source: true, esm: true },
});
// The published schema stays portable draft-07. All variants are disjoint and
// closed. Dispatch to the matching one in JS instead of guessing which of the
// errors from other operations or operators was relevant.
const tagged = (propertyName, oneOf) => ({
  type: "object",
  discriminator: { propertyName },
  oneOf,
});
const variants = definitions.expr.anyOf;
// Reuse one compiled function per operand family even when several tag
// values (e.g. gt and gte) use the same predicate schema.
const families = Object.fromEntries(
  variants
    .filter((v) => v.properties.op)
    .map((v) => ["op_" + v.properties.op.enum[0], v]),
);
const predicates = Object.keys(families).map(ref);
const runtimeExpr = variants
  .filter((v) => !v.properties.op)
  .reduceRight(
    (otherwise, variant) => ({
      type: "object",
      if: { required: variant.required },
      then: variant,
      else: otherwise,
    }),
    tagged("op", predicates),
  );
const runtime = {
  ...tagged("operation", schema.anyOf),
  definitions: { ...definitions, ...families, expr: runtimeExpr },
};
const code = standalone(ajv, ajv.compile(runtime));
if (code.includes("require("))
  throw Error("validator must be dependency-free ESM");
writeFileSync("dist/schema.json", JSON.stringify(schema, null, 2) + "\n");
writeFileSync("dist/protocol/validator.js", code);
