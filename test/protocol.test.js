import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import {
  from,
  eq,
  gte,
  lt,
  and,
  or,
  not,
  exists,
  aggregate,
  parseQuery,
  insert,
  update,
  del,
} from "dynamic-query";
const schema = JSON.parse(
  readFileSync(new URL(import.meta.resolve("dynamic-query/schema.json"))),
);
const validate = new Ajv({ allowUnionTypes: true }).compile(schema);
const base = from("users").build();
test("chaining, dynamic filters and snapshots", () => {
  const q = from("users")
    .select("id", "name")
    .where("age")
    .gte(18)
    .when(false, (b) => b.where("x").eq(1))
    .when(true, (b) => b.and("status").in(1, 2))
    .orderBy("age", "desc")
    .page(2, 20);
  const data = q.build();
  assert.deepEqual(data, {
    ...base,
    select: ["id", "name"],
    where: and(gte("age", 18), { field: "status", op: "in", value: [1, 2] }),
    orderBy: [{ field: "age", direction: "desc" }],
    limit: 20,
    offset: 20,
  });
  assert.equal(q.toString(), JSON.stringify(q));
  data.where.and[1].value.push(9);
  assert.equal(q.build().where.and[1].value.length, 2);
  assert.equal(q.top(3).build().offset, 0);
  assert.equal(data.offset, 20);
  assert.throws(() => q.page(0, 2));
  assert.throws(() => q.page(3, Number.MAX_SAFE_INTEGER).build());
});
test("an incomplete or reused comparison cannot silently change a query", () => {
  const q = from("users");
  const p = q.where("age");
  assert.throws(() => q.build(), /Incomplete/);
  assert.throws(() => q.having("id"));
  p.gt(1);
  assert.throws(() => p.lt(2));
  assert.equal(q.build().where.op, "gt");
});
test("multi-join, aggregate, independent HAVING and recursive EXISTS", () => {
  const q = from("users")
    .leftJoin("dept", "users.dept", "dept.id")
    .rightJoin("team", "dept.team", "team.id")
    .select("dept.name", aggregate("count", "*", "n"))
    .groupBy("dept.name")
    .having("n")
    .gt(1)
    .where(not(exists(from("logs").where("active").eq(false).build())))
    .having("n")
    .lt(8)
    .where("enabled")
    .eq(true)
    .build();
  assert.equal(q.joins.length, 2);
  assert.deepEqual(
    q.having,
    and({ field: "n", op: "gt", value: 1 }, lt("n", 8)),
  );
  assert.equal(q.where.and[0].not.exists.resource, "logs");
  assert.equal(validate(q), true);
  assert.deepEqual(parseQuery(q), q);
});
test("all mutations use one payload; unfiltered writes rejected", () => {
  const values = { age: 18, name: null };
  const where = or(eq("id", 1), eq("id", 2));
  for (const data of [
    insert("users", values),
    update("users", values, where),
    del("users", where),
  ]) {
    assert.equal(validate(data), true);
    assert.deepEqual(parseQuery(data), data);
  }
  assert.throws(() => del("users"));
  assert.throws(() => update("users", values));
  assert.throws(() => insert("users", {}));
});
test("schema and runtime reject malformed requests consistently", () => {
  const cases = [
    { version: 1 },
    { operation: "unknown" },
    { resource: "a b" },
    { extra: true },
    { limit: 0 },
    { offset: -1 },
    { limit: 1.5 },
    { select: [] },
    { select: [aggregate("sum", "*", "n")] },
    { orderBy: [{ field: "id", direction: "ASC" }] },
    { where: { and: [] } },
    { where: { or: [], not: eq("age", 1) } },
    { where: { exists: del("users", eq("id", 1)) } },
    ...[
      ["bad", 1],
      ["in", []],
      ["eq", null],
      ["like", 1],
      ["between", [1]],
      ["gt", false],
      ["isNull", 1],
    ].map(([op, value]) => ({ where: { op, field: "age", value } })),
  ];
  for (const invalid of cases) {
    const q = { ...base, ...invalid };
    assert.equal(validate(q), false, JSON.stringify(q));
    assert.throws(() => parseQuery(q), TypeError);
  }
});
test("runtime budgets include nested queries and reject non JSON values", () => {
  let tree = eq("a", 1);
  for (let i = 0; i < 32; i++) tree = not(tree);
  assert.throws(() => parseQuery({ ...base, where: tree }), /deep/);
  const items = Array.from({ length: 128 }, () => eq("a", 1));
  assert.throws(
    () =>
      parseQuery({
        ...base,
        where: and(...items, exists({ ...base, where: or(...items) })),
      }),
    /nodes/,
  );
  assert.throws(
    () => parseQuery({ ...base, select: Array(257).fill("id") }),
    /long/,
  );
  for (const val of [NaN, Infinity, undefined, () => {}, new Date(), 1n])
    assert.throws(() => parseQuery({ ...base, where: eq("x", val) }));
  const cycle = [];
  cycle.push(cycle);
  assert.throws(() => parseQuery(cycle), TypeError);
});

test("long chains stay flat without modifying reusable expressions", () => {
  const shared = or(eq("a", 1), eq("a", 2));
  const q = from("t").where(shared);
  for (let i = 0; i < 100; i++) q.and("b").ne(i);
  assert.equal(q.build().where.and.length, 101);
  assert.deepEqual(q.or("c").eq(0).build().where.or[0].and[0], shared);
  assert.equal(shared.or.length, 2);
});
