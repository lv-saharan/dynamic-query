import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  query,
  or,
  eq,
  parseQuery,
  update,
  del,
  QueryValidationError,
} from "dynamic-query";

test("migration guide preserves grouping, sorting and page boundaries", () => {
  const guide = readFileSync(
    new URL("../docs/migration-v1-to-v2.md", import.meta.url),
    "utf8",
  );
  const expected = JSON.parse(guide.match(/~~~json\s+([\s\S]+?)~~~/)[1]);
  const request = query("users")
    .where("age")
    .gte(18)
    .and(or(eq("status", 1), eq("status", 2)))
    .orderByDesc("id")
    .page(2, 20)
    .build();
  assert.deepEqual(request, expected);
});

test("legacy requests and writes without a complete condition fail closed", () => {
  assert.throws(
    () => parseQuery({ froms: ["users"], constraints: [], rows: 0 }),
    QueryValidationError,
  );
  assert.throws(() => update("users", { name: "Ann" }), QueryValidationError);
  assert.throws(() => del("users"), QueryValidationError);
});
