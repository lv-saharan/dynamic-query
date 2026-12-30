import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  normalize,
  explainNormalization,
  parseQuery,
  NormalizationError,
} from "dynamic-query";

const directory = new URL("../conformance/normalization/", import.meta.url);
const ids = new Set();
for (const file of readdirSync(directory)
  .filter((name) => name.endsWith(".json"))
  .sort()) {
  const cases = JSON.parse(readFileSync(new URL(file, directory), "utf8"));
  for (const v of cases) {
    assert.ok(v.id && !ids.has(v.id), "missing or duplicate id: " + v.id);
    ids.add(v.id);
    test("DQ-N " + v.id, () => {
      const original = structuredClone(v.input);
      if (v.error) {
        assert.throws(
          () => normalize(v.input, v.options),
          (e) => e instanceof NormalizationError && e.code === v.error,
        );
      } else {
        const report = explainNormalization(v.input, v.options);
        assert.deepEqual(report.query, v.expected);
        assert.deepEqual(normalize(v.input, v.options), v.expected);
        for (const [key, value] of Object.entries(v.report ?? {}))
          assert.deepEqual(report[key], value, key);
        assert.equal(
          report.beforeNodes - report.afterNodes,
          report.changes.reduce((n, c) => n + c.removedNodes, 0),
        );
        const next = explainNormalization(parseQuery(report.query), v.options);
        assert.deepEqual(next.query, report.query);
        assert.deepEqual(next.changes, []);
      }
      assert.deepEqual(v.input, original);
    });
  }
}
assert.ok(ids.size > 0, "missing shared vectors");
