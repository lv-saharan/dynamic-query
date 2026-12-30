import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  and,
  eq,
  or,
  gt,
  not,
  exists,
  from,
  normalize,
  queryEquals,
  queryKey,
  explainNormalization,
  update,
  isNull,
} from "dynamic-query";
import { compileSelect } from "dynamic-query/sqlite";

const a = eq("a", 1),
  b = eq("b", 1),
  c = eq("c", 1);
const query = (where) => ({
  version: 2,
  operation: "select",
  resource: "users",
  where,
});
const canonical = { profile: "canonical" };

test("normalized builder forks with independent snapshots and preserves projection", () => {
  const original = from("users")
    .select((u) => [u.id, u.a])
    .where(and(b, a, b))
    .orderBy("id");
  const copy = original.normalize(canonical);
  assert.notEqual(copy, original);
  assert.deepEqual(copy.build().where, and(a, b));
  copy.and(c).orderByDesc("b");
  assert.deepEqual(original.build().where, and(b, a, b));
  assert.equal(original.build().orderBy.length, 1);
  const source = Object.freeze(query(exists(query(and(a)))));
  const out = normalize(source);
  out.where.exists.where.value = 44;
  assert.equal(source.where.exists.where.and[0].value, 1);
  const pending = from("users");
  pending.where("age");
  assert.throws(() => pending.normalize(), /Incomplete/);
});
test("comparison keys ignore object member order, respect arrays, scopes and scalar types", () => {
  const left = query(and(a, b));
  const right = {
    where: and(b, a, b),
    resource: "users",
    operation: "select",
    version: 2,
  };
  assert.ok(queryEquals(left, right));
  assert.match(queryKey(left), /^DQ-N\/1\.0:/);
  assert.ok(
    !queryEquals(
      { ...left, select: ["a", "b"] },
      { ...left, select: ["b", "a"] },
    ),
  );
  assert.ok(!queryEquals({ ...left, offset: 0 }, left));
  assert.ok(!queryEquals(query(eq("a", "1")), query(a)));
  assert.ok(!queryEquals(query(and(a, b)), query(or(a, b))));
  assert.ok(
    !queryEquals(
      query(and({ ...a, boost: 1 }, b)),
      query(and(b, { ...a, boost: 1 })),
    ),
  );
  assert.throws(() => queryEquals(query(and()), left), {
    code: "INVALID_QUERY",
  });
});
test("node budget applies before simplification, including subqueries and write filters", () => {
  const leaves = Array(255).fill(a);
  const full = update("users", { op: "ok", and: false }, and(...leaves));
  assert.deepEqual(normalize(full, canonical).where, a);
  for (const where of [
    and(...leaves, a),
    and(...leaves, exists(query(a))),
    and(...leaves, a, a),
  ]) {
    assert.throws(() => normalize(query(where), canonical), {
      code: "INVALID_QUERY",
    });
  }
  let deep = a;
  for (let i = 0; i < 31; i++) deep = not(deep);
  assert.deepEqual(normalize(query(deep)).where, not(a));
  assert.throws(() => normalize(query(not(deep))), { code: "INVALID_QUERY" });
});
test("SQLite result equivalence for all truth-value combinations, including NULL", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE users(id INTEGER PRIMARY KEY, a INTEGER, b INTEGER, c INTEGER)",
  );
  const add = db.prepare("INSERT INTO users(a,b,c) VALUES(?,?,?)");
  const values = [null, 0, 1];
  for (const x of values)
    for (const y of values) for (const z of values) add.run(x, y, z);
  const policy = {
    resource: "users",
    table: "users",
    readable: ["id"],
    filterable: ["a", "b", "c"],
    sortable: ["id"],
    maxRows: 40,
  };
  function rows(input) {
    const { sql, params } = compileSelect(input, policy);
    return db
      .prepare(sql)
      .all(...params)
      .map((r) => r.id);
  }
  const filters = [
    and(or(a, b), not(not(and(c, or(b, a))))),
    or(c, or(b, c), not(not(a)), or(c)),
    and(not(or(a, not(a))), or(b, c)),
    or(and(isNull("b"), c), and(c, isNull("b")), gt("a", 0)),
    not(and(or(a, b), not(c), or(b, a))),
  ];
  for (const filter of filters) {
    const q = from("users").where(filter).orderBy("id").build();
    for (const options of [{}, canonical, { deduplicate: true }])
      assert.deepEqual(rows(normalize(q, options)), rows(q));
  }
});
test("all custom switch combinations reach a fixed point", () => {
  const q = query(
    and(or(c, a, c), and(a, nested()), not(not(and(nested(), b)))),
  );
  function nested() {
    return or(not(not(a)), or(c, a), c);
  }
  const flags = [
    "flattenLogicalGroups",
    "removeSingleGroups",
    "removeDoubleNegation",
    "deduplicate",
    "sortLogicalGroups",
  ];
  for (let i = 0; i < 32; i++) {
    const options = Object.fromEntries(
      flags.map((k, j) => [k, Boolean(i & (1 << j))]),
    );
    const output = normalize(q, options);
    assert.deepEqual(normalize(output, options), output);
    assert.deepEqual(explainNormalization(output, options).changes, []);
  }
});
test("CLI reads file or stdin, produces JSON and reports errors on stderr only", () => {
  const invoke = (args, input = "") =>
    spawnSync(process.execPath, ["bin/dq-normalize.mjs", ...args], {
      input,
      encoding: "utf8",
    });
  const raw = readFileSync("examples/query.json", "utf8");
  const data = JSON.parse(raw);
  const stdin = invoke([], raw);
  assert.equal(stdin.status, 0, stdin.stderr);
  assert.deepEqual(JSON.parse(stdin.stdout), normalize(data));
  const file = invoke([
    "--explain",
    "--profile",
    "canonical",
    "examples/query.json",
  ]);
  assert.equal(file.status, 0, file.stderr);
  assert.deepEqual(
    JSON.parse(file.stdout),
    explainNormalization(data, canonical),
  );
  for (const [args, input, code] of [
    [[], "{", "INVALID_QUERY"],
    [[], "{}", "INVALID_QUERY"],
    [["--profile", "bad"], raw, "INVALID_OPTIONS"],
  ]) {
    const error = invoke(args, input);
    assert.notEqual(error.status, 0);
    assert.equal(error.stdout, "");
    assert.equal(JSON.parse(error.stderr).code, code);
  }
});
