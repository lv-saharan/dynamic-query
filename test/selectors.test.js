import test from "node:test";
import assert from "node:assert/strict";
import { defineResource, from, or, eq, not } from "dynamic-query";
import { compileSelect } from "dynamic-query/sqlite";

const users = defineResource("users");

test("property and string queries have identical V2 JSON", () => {
  const actual = users
    .from()
    .select((u) => [u.id, u.name])
    .where((u) => u.age.gte(18))
    .and((u) => or(u.status.eq(1), u.status.eq(2)))
    .when(true, (q) => q.and((u) => u.name).contains("abc"))
    .groupBy((u) => [u.id, u.name])
    .having((u) => u.id.gt(1))
    .having((u) => u.id)
    .lt(100)
    .orderByDesc((u) => u.id)
    .orderBy((u) => u.name)
    .page(2, 10);
  const expected = from("users")
    .select("id", "name")
    .where("age")
    .gte(18)
    .and(or(eq("status", 1), eq("status", 2)))
    .and("name")
    .contains("abc")
    .groupBy("id", "name")
    .having("id")
    .gt(1)
    .having("id")
    .lt(100)
    .orderBy("id", "desc")
    .orderBy("name")
    .page(2, 10);
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  assert.deepEqual(users.from().build(), from("users").build());
});
test("resource fields also work in server-owned SQLite policy", () => {
  const p = {
    resource: users.name,
    table: "people",
    readable: users.fields((u) => [u.id, u.name]),
    filterable: users.fields((u) => u.active),
    sortable: users.fields((u) => u.id),
    maxRows: 5,
  };
  const q = users
    .from()
    .select((u) => u.id)
    .where((u) => u.active.eq(true))
    .or((u) => not(u.active.eq(false)))
    .orderByDesc((u) => u.id);
  assert.deepEqual(
    compileSelect(q.build(), p),
    compileSelect(
      from("users")
        .select("id")
        .where("active")
        .eq(true)
        .or(not(eq("active", false)))
        .orderBy("id", "desc")
        .build(),
      p,
    ),
  );
  assert.throws(() =>
    compileSelect(
      users
        .from()
        .select((u) => u.active)
        .build(),
      p,
    ),
  );
});
test("invalid callback returns fail and pending fields cannot be serialized", () => {
  for (const bad of [
    (u) => [],
    (u) => ["id"],
    (u) => u.age.eq(1),
    (u) => false,
  ])
    assert.throws(() => users.from().select(bad), TypeError);
  const q = users.from();
  assert.throws(() => q.orderBy((u) => u.name.eq("x")), TypeError);
  assert.deepEqual(q.build(), from("users").build());
  assert.throws(() => q.where((u) => u.age > 18), TypeError);
  q.where((u) => u.id);
  assert.throws(() => q.build(), /Incomplete/);
});
