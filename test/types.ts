import {
  from,
  type ResultOf,
  update,
  eq,
  defineResource,
  createDatabase,
  query as persistent,
  sum,
  count,
  avg,
  min,
  max,
  normalize,
  or,
  type Condition,
} from "dynamic-query";
import { compileSelect } from "dynamic-query/sqlite";
interface User {
  id: number;
  name: string;
  active: boolean;
  age: number | null;
}
const query = from<User>("users")
  .select("id", "name")
  .where("age")
  .gt(1)
  .and("active")
  .eq(true)
  .when(true, (b) => b.where("name").contains("q"));
const row: ResultOf<typeof query> = { id: 1, name: "A" };
// @ts-expect-error age is not selected
row.age;
// @ts-expect-error invalid result value
const invalid: ResultOf<typeof query> = { id: "wrong", name: "A" };
// @ts-expect-error missing column
query.select("missing");
// @ts-expect-error missing predicate field
query.where("missing");
// @ts-expect-error wrong value
query.where("age").eq("1");
// @ts-expect-error boolean is not ordered
query.where("active").gt(true);
// @ts-expect-error no LIKE on numeric fields
query.where("age").like("1");
// @ts-expect-error update requires a condition
update("users", { name: "A" });
update("users", { name: "A" }, eq("id", 1));
compileSelect(query.build(), {
  resource: "users",
  table: "users",
  readable: ["name"],
  filterable: ["name"],
  sortable: [],
  maxRows: 20,
});

const users = defineResource<User>("users");
const active: Condition<User> = (u) => u.active.eq(true);
const selected = users
  .from()
  .select((u) => [u.id, u.name])
  .where((u) => u.age.gte(18))
  .and(active)
  .and((u) => or(u.name.contains("A"), u.age.isNull()))
  .or((u) => u.id)
  .eq(10)
  .orderByDesc((u) => u.id)
  .orderBy((u) => u.name)
  .groupBy((u) => [u.id, u.name])
  .having((u) => u.id.gt(0));
const projection: ResultOf<typeof selected> = { id: 1, name: "Amy" };
// @ts-expect-error projected fields must not widen
projection.age;
// @ts-expect-error both keys are required
const partial: ResultOf<typeof selected> = { id: 1 };
const single = users.from().select((u) => u.active);
const choice: ResultOf<typeof single> = { active: true };
// @ts-expect-error a single selected column must remain narrow
choice.name;
// @ts-expect-error unknown projection column
users.from().select((u) => [u.invalid]);
// @ts-expect-error property spelling is checked
users.from().where((u) => u.agge.eq(1));
// @ts-expect-error wrong value for age
users.from().where((u) => u.age.eq("18"));
// @ts-expect-error nullable numeric field cannot use string operators
users.from().where((u) => u.age.contains("18"));
// @ts-expect-error no ordering comparison on booleans
users.from().where((u) => u.active.gte(false));
const idComparison = users.from().where((u) => u.id);
// @ts-expect-error preserve type after returning a property from a callback
idComparison.eq("3");
// @ts-expect-error order by field, not an expression
users.from().orderByDesc((u) => u.age.gt(20));
// @ts-expect-error selectors return descriptors, not literals
users.from().select((u) => ["id"]);
// @ts-expect-error a JS boolean cannot represent a query
users.from().where((u) => true);

const allowed: ("id" | "name")[] = users.fields((u) => [u.id, u.name]);
// @ts-expect-error policy fields must exist
users.fields((u) => u.missing);

const normalized = selected.normalize({ profile: "canonical" });
const normalizedRow: ResultOf<typeof normalized> = { id: 1, name: "Ann" };
// @ts-expect-error normalizing a builder must retain its projection
normalizedRow.age;
const read: "select" = normalize(normalized.build()).operation;
const write: "update" = normalize(
  update("users", { active: true }, eq("id", 1)),
).operation;
// @ts-expect-error a fixed profile cannot be combined with custom switches
normalize(selected.build(), { profile: "standard", deduplicate: true });

interface Dept {
  id: number;
  label: string;
}
interface Tables {
  users: User;
  departments: Dept;
}
const db = createDatabase<Tables>();
const base = db.users.query().where((u) => u.active.eq(true));
const joined = base
  .leftJoin(
    db.departments,
    (u) => u.id,
    (d) => d.id,
  )
  .project((u, d) => ({ name: u.name, department: d.label }))
  .when(true, (q) => q.and((u) => u.age.gte(18)));
const joinedRow: ResultOf<typeof joined> = { name: "A", department: null };
// @ts-expect-error left joined department can be null
const deptName: string = joinedRow.department;
const inner = base
  .innerJoin(
    db.departments,
    (u) => u.id,
    (d) => d.id,
  )
  .project((u, d) => ({ user: u.name, department: d.label }));
// @ts-expect-error inner joined non-nullable field cannot be null
const badDept: ResultOf<typeof inner> = { user: "A", department: null };
// @ts-expect-error unknown resource
db.accounts.query();
// @ts-expect-error join field types must agree
base.leftJoin(
  db.departments,
  (u) => u.id,
  (d) => d.label,
);
// @ts-expect-error immutable callbacks must return their branch
base.when(true, (q) => {
  q.where((u) => u.id.gt(1));
});
const stats = persistent<User>("users").project((u) => ({
  total: count(),
  sum: sum(u.age),
  average: avg(u.age),
  first: min(u.name),
  last: max(u.id),
}));
const summary: ResultOf<typeof stats> = {
  total: 1,
  sum: null,
  average: 9,
  first: "A",
  last: 1,
};
// @ts-expect-error numeric aggregation requires numbers
base.project((u) => ({ bad: sum(u.name) }));
// @ts-expect-error values must be column references or metrics
base.project((u) => ({ bad: 1 }));
// @ts-expect-error repeated key not projected
joinedRow.id;

interface Events {
  at: Date;
  tag?: string | null;
  count: number;
}
// @ts-expect-error encode dates as ISO strings before using them as wire values
persistent<Events>("events").where((e) => e.at.eq(new Date()));
// @ts-expect-error nested SQL aggregate expressions are outside the protocol
base.project((u) => ({ nested: avg(sum(u.id)) }));
