import assert from "node:assert/strict";
import {
  and,
  defineResource,
  eq,
  explainNormalization,
  gte,
  normalize,
  not,
  or,
  queryEquals,
  queryKey,
} from "dynamic-query";

const users = defineResource("users");
const adult = gte("age", 18);
const active = eq("active", true);

// Two independent filters can repeat a condition and introduce redundant groups.
const original = users
  .from()
  .select((u) => [u.id, u.name])
  .where(and(adult, and(not(not(active)), adult)))
  .orderByDesc((u) => u.id)
  .page(1, 20);

const input = original.build();
const standard = normalize(input);
assert.deepEqual(standard.where, and(adult, active, adult));
assert.deepEqual(original.normalize().build(), standard);
assert.deepEqual(original.build(), input);

const report = explainNormalization(input, { profile: "canonical" });
assert.deepEqual(report.query.where, and(active, adult));
assert.equal(queryEquals(standard, report.query), true);
assert.equal(queryKey(input), queryKey(report.query));

// Custom removes duplicates without changing the original order.
const custom = normalize(input, { deduplicate: true });
assert.deepEqual(custom.where, and(adult, active));
const mixed = normalize(
  users
    .from()
    .where(and(adult, or(active, eq("role", "admin"))))
    .build(),
);
assert.ok("or" in mixed.where.and[1]);

console.log(
  JSON.stringify({ input, standard, custom, canonical: report }, null, 2),
);
