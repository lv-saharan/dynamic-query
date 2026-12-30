import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import {
  query,
  from,
  createDatabase,
  eq,
  and,
  or,
  parseQuery,
  QueryValidationError,
  count,
  avg,
  sum,
  max,
  min,
} from "dynamic-query";
import { checkSelectors } from "../scripts/check-selectors.mjs";

test("persistent branches isolate filters, projections, joins, order, pagination, and pending fields", () => {
  const base = query("users").where((u) => u.active.eq(true));
  const a = base
    .select((u) => u.id)
    .where((u) => u.age.gte(18))
    .and((u) => u.name)
    .like("A%")
    .orderBy("id")
    .page(2, 10);
  const b = base
    .select((u) => u.name)
    .where((u) => u.age.lt(18))
    .leftJoin("d", "users.dept", "d.id");
  assert.deepEqual(base.build(), {
    version: 2,
    resource: "users",
    operation: "select",
    where: eq("active", true),
  });
  assert.deepEqual(a.build().select, ["id"]);
  assert.equal(a.build().where.and.length, 3);
  assert.equal(a.build().joins, undefined);
  assert.deepEqual(b.build().select, ["name"]);
  assert.equal(b.build().offset, undefined);
  assert.equal(b.build().where.and[1].op, "lt");
  const field = base.where("id");
  assert.throws(() => JSON.stringify(field), /Incomplete/);
  assert.equal(base.build().where.field, "active");
  assert.equal(field.eq(2).build().where.and[1].value, 2);
  assert.throws(() => field.eq(1));
});
test("when cannot drop mandatory conditions by returning a different persistent query", () => {
  const base = query("users").where("tenant").eq(1);
  assert.throws(() => base.when(true, () => query("users")), /derived/);
  assert.throws(
    () =>
      base.when(true, (q) => {
        q.top(5);
      }),
    /derived/,
  );
  assert.equal(
    base.when(false, () => {
      throw Error();
    }),
    base,
  );
  const updated = base
    .when(true, (q) => q.when(true, (n) => n.and("active").eq(true)))
    .top(3);
  assert.deepEqual(
    updated.build().where,
    and(eq("tenant", 1), eq("active", true)),
  );
  assert.equal(base.build().limit, undefined);
});
test("mutable compatibility and explicit fork own external input", () => {
  const rule = eq("id", 1),
    field = { field: "id", as: "key" };
  const q = from("users").select(field).where(rule).where("age").gt(1);
  const separate = q.fork();
  rule.value = 7;
  field.as = "renamed";
  q.and("active").eq(true);
  separate.and("id").lt(10);
  assert.equal(q.build().where.and[2].field, "active");
  assert.equal(separate.build().where.and[2].field, "id");
  assert.equal(separate.build().where.and[0].value, 1);
  assert.equal(q.build().select[0].as, "key");
});
test("callbacks fail on discarded comparisons and source check catches short circuit", () => {
  assert.throws(
    () => query("users").where((u) => u.id.gt(1) && u.active.eq(true)),
    /Discarded/,
  );
  assert.throws(
    () =>
      query("users").where((u) => {
        u.id.gt(0);
        return u.active.eq(false);
      }),
    /Discarded/,
  );
  const q = query("users").where((u) => or(u.id.gt(1), u.active.eq(true)));
  assert.equal(q.build().where.or.length, 2);
  const code =
    "q.where(u => u.id.gt(1) || u.active.eq(true)); const x: Condition<User> = u => !u.active.eq(false)";
  assert.equal(checkSelectors("sample.ts", code).length, 2);
  assert.deepEqual(
    checkSelectors("sample.ts", "q.where(u => or(u.a.eq(1),u.b.eq(2)))"),
    [],
  );
});
test("resource joins, typed projections, and aggregate aliases compile to existing V2", () => {
  const db = createDatabase();
  const base = db.users.query();
  const joined = base
    .leftJoin(
      db.depts,
      (u) => u.deptId,
      (d) => d.id,
    )
    .innerJoin(
      db.cities,
      (u) => u.cityId,
      (c) => c.id,
    )
    .project((u, d, c) => ({ id: u.id, dept: d.name, city: c.name }))
    .build();
  assert.deepEqual(joined.joins, [
    {
      type: "left",
      resource: "depts",
      left: "users.deptId",
      right: "depts.id",
    },
    {
      type: "inner",
      resource: "cities",
      left: "users.cityId",
      right: "cities.id",
    },
  ]);
  assert.deepEqual(joined.select, [
    { field: "users.id", as: "id" },
    { field: "depts.name", as: "dept" },
    { field: "cities.name", as: "city" },
  ]);
  const stats = base
    .groupBy((u) => u.deptId)
    .project((u) => ({
      dept: u.deptId,
      total: count(),
      mean: avg(u.age),
      amount: sum(u.age),
      high: max(u.age),
      first: min(u.name),
    }));
  assert.deepEqual(
    stats.build().select.map((x) => x.aggregate),
    [undefined, "count", "avg", "sum", "max", "min"],
  );
  assert.equal(stats.build().select[1].field, "*");
  assert.throws(() =>
    base.leftJoin(
      db.users,
      (u) => u.id,
      (u) => u.id,
    ),
  );
  assert.throws(() => base.project((u) => ({ id: "id" })));
  assert.throws(() => base.project((u) => ({ n: avg(sum(u.id)) })));
  assert.throws(() =>
    base.join("d", "users.id", "d.user").project((u) => ({ id: u.id })),
  );
  assert.equal(base.build().joins, undefined);
});
test("structured errors identify the failing operation and exact JSON pointer", () => {
  const base = query("users").build();
  for (const [bad, code, path] of [
    [{ operation: "drop" }, "INVALID_OPERATION", "/operation"],
    [
      { where: { and: [{ field: "x", op: "missing", value: 0 }] } },
      "INVALID_OPERATOR",
      "/where/and/0/op",
    ],
    [{ where: { field: "x", op: "eq" } }, "MISSING_PROPERTY", "/where/value"],
    [
      { where: { field: "x", op: "gt", value: true } },
      "INVALID_VALUE",
      "/where/value",
    ],
    [{ "a/b~": 1 }, "UNKNOWN_PROPERTY", "/a~1b~0"],
  ])
    assert.throws(
      () => parseQuery({ ...base, ...bad }),
      (e) =>
        e instanceof QueryValidationError && e.code === code && e.path === path,
    );
});
test("input data accessors and cyclic arrays are rejected before evaluation", () => {
  let called = false;
  const bad = {
    version: 2,
    operation: "select",
    get resource() {
      called = true;
      return "x";
    },
  };
  assert.throws(() => parseQuery(bad), QueryValidationError);
  const arr = [];
  Object.defineProperty(arr, "0", {
    get() {
      called = true;
      return "name";
    },
  });
  assert.throws(
    () => parseQuery({ ...query("users").build(), select: arr }),
    QueryValidationError,
  );
  assert.equal(called, false);
});
test("portable schema and runtime dispatch agree for all operator/value families", () => {
  const validator = new Ajv({ allowUnionTypes: true }).compile(
    JSON.parse(
      readFileSync(new URL(import.meta.resolve("dynamic-query/schema.json"))),
    ),
  );
  const ops = validator.schema.definitions.expr.anyOf.flatMap(
    (item) => item.properties.op?.enum ?? [],
  );
  const base = query("users").build();
  for (const op of [...ops, "bad"])
    for (const value of [
      undefined,
      null,
      0,
      "text",
      false,
      [],
      [1],
      [1, 2],
      ["a", "b", "c"],
      {},
      [true, null],
    ]) {
      const where = {
        field: "age",
        op,
        ...(value === undefined ? {} : { value }),
      };
      const q = { ...base, where };
      if (validator(q)) assert.deepEqual(parseQuery(q), q);
      else assert.throws(() => parseQuery(q), QueryValidationError);
    }
});
