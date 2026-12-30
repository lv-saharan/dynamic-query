import { createDatabase, type ResultOf, avg, count } from "dynamic-query";

interface App {
  users: {
    id: number;
    name: string;
    age: number;
    active: boolean;
    deptId: number;
  };
  departments: { id: number; name: string };
}
const db = createDatabase<App>();
const active = db.users.query().where((u) => u.active.eq(true));

export const people = active
  .leftJoin(
    db.departments,
    (u) => u.deptId,
    (d) => d.id,
  )
  .project((u, d) => ({ userId: u.id, name: u.name, department: d.name }))
  .orderByDesc((u) => u.id)
  .page(1, 20);
export type Person = ResultOf<typeof people>;

export const statistics = active
  .groupBy((u) => u.deptId)
  .project((u) => ({
    department: u.deptId,
    total: count(),
    averageAge: avg(u.age),
  }));
export type DepartmentStats = ResultOf<typeof statistics>;

// Only the wire objects cross the transport boundary.
console.log(JSON.stringify([people.build(), statistics.build()], null, 2));
