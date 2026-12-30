import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { from, eq, or, not, exists, del, aggregate } from "dynamic-query";
import { compileSelect } from "dynamic-query/sqlite";

const policy = {
  resource: "users",
  table: "people",
  readable: ["id", "name"],
  filterable: ["id", "name", "active"],
  sortable: ["id"],
  maxRows: 10,
  scope: eq("tenant", 1),
};
const db = new DatabaseSync(":memory:");
db.exec(
  "CREATE TABLE people(id INTEGER, name TEXT, tenant INTEGER, active INTEGER); INSERT INTO people VALUES (1,'A_!%',1,1),(2,'Abc',1,0),(3,'Abc',2,1),(4,NULL,1,1)",
);
test.after(() => db.close());
const users = () => from("users");
function run(q, p = policy) {
  const { sql, params } = compileSelect(q.build(), p);
  return db.prepare(sql).all(...params);
}
test("server scope surrounds the whole client OR and limits default projection", () => {
  const q = users()
    .where(or(eq("id", 1), eq("name", "Abc")))
    .orderBy("id", "desc");
  const rows = run(q);
  assert.deepEqual(
    rows.map((r) => r.id),
    [2, 1],
  );
  assert.deepEqual(Object.keys(rows[0]), ["id", "name"]);
  assert.deepEqual(
    run(q.page(2, 1)).map((r) => r.id),
    [1],
  );
  assert.equal(run(users(), { ...policy, maxRows: 1 }).length, 1);
});
test("values stay bound and string helpers escape LIKE metacharacters", () => {
  const name = "O'Brien";
  const { sql, params } = compileSelect(
    users().where("name").eq(name).build(),
    policy,
  );
  assert.equal(sql.includes(name), false);
  assert.deepEqual(params, [1, name, 10]);
  assert.deepEqual(
    run(users().where("name").contains("_!%")).map((r) => r.id),
    [1],
  );
  assert.deepEqual(
    run(users().where("name").startsWith("A_")).map((r) => r.id),
    [1],
  );
  assert.equal(run(users().where("name").like("A%")).length, 2);
});
test("execute every comparison against SQLite", () => {
  const cases = {
    eq: [[2], [2]],
    ne: [[2], [1, 4]],
    gt: [[2], [4]],
    gte: [[2], [2, 4]],
    lt: [[2], [1]],
    lte: [[2], [1, 2]],
    in: [
      [1, 4],
      [1, 4],
    ],
    notIn: [[1, 4], [2]],
    between: [
      [1, 2],
      [1, 2],
    ],
    notBetween: [[1, 2], [4]],
    isNull: [[], [4]],
    isNotNull: [[], [1, 2]],
    like: [["A%"], [1, 2]],
    notLike: [["Ab%"], [1]],
    startsWith: [["Ab"], [2]],
    notStartsWith: [["Ab"], [1]],
    endsWith: [["%"], [1]],
    notEndsWith: [["%"], [2]],
    contains: [["b"], [2]],
  };
  for (const [method, [args, ids]] of Object.entries(cases)) {
    const field = typeof args[0] === "number" ? "id" : "name";
    const q = users()
      .where(field)
      [method](...args)
      .orderBy("id");
    assert.deepEqual(
      run(q).map((r) => r.id),
      ids,
      method,
    );
  }
  assert.deepEqual(
    run(
      users()
        .distinct()
        .where(not(eq("active", true))),
    ).map((r) => r.id),
    [2],
  );
});
test("unapproved fields, unsupported features and oversized pages fail closed", () => {
  for (const q of [
    users().select("tenant"),
    users().where("tenant").eq(1),
    users().orderBy("name"),
    users().take(11),
    from("people"),
    users().join("other", "x", "y"),
    users().groupBy("name"),
    users().having("id").gt(0),
    users().select(aggregate("count", "*", "n")),
    users().where(exists(users().build())),
    users().where({ ...eq("id", 1), boost: 2 }),
  ]) {
    assert.throws(() => compileSelect(q.build(), policy));
  }
  assert.throws(() => compileSelect(del("users", eq("id", 1)), policy));
  assert.throws(() =>
    compileSelect(users().build(), { ...policy, readable: [] }),
  );
});

test("projection aliases are opt-in and cannot change ordering or scope", () => {
  const q = users()
    .project((u) => ({ id: u.name, key: u.id }))
    .orderByDesc((u) => u.id);
  assert.throws(() => run(q));
  const enabled = { ...policy, allowAliases: true };
  assert.deepEqual(
    run(q, enabled).map((r) => r.key),
    [4, 2, 1],
  );
  assert.throws(
    () =>
      run(
        users().project((u) => ({ name: u.tenant })),
        enabled,
      ),
    /not allowed/,
  );
  assert.throws(() => run(users().select("id", "id")), /Duplicate/);
  assert.throws(
    () =>
      run(
        users().project((u) => ({ name: u.name, Name: u.id })),
        enabled,
      ),
    /Duplicate/,
  );
});
test("SQLite checks include mandatory scope and paging parameters in work limits", () => {
  const q = users().where("id").in(1, 2).page(2, 1);
  assert.throws(() => run(q, { ...policy, maxParameters: 4 }), /budget/);
  assert.equal(run(q, { ...policy, maxParameters: 5 }).length, 1);
  assert.throws(() => run(q, { ...policy, maxOffset: 0 }), /offset/);
  assert.throws(() => run(users().where("name").contains("a\0b")), /NUL/);
});
