import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { from, parseQuery, normalize, and, eq } = await import(
  process.argv[2]
    ? pathToFileURL(resolve(process.argv[2])).href
    : "dynamic-query"
);
const q = from("users")
  .where(and(...Array.from({ length: 100 }, (_, i) => eq("id", i % 50))))
  .build();
function measure(name, run, n) {
  for (let i = 0; i < 100; i++) run();
  const samples = [];
  for (let sample = 0; sample < 5; sample++) {
    const start = performance.now();
    for (let i = 0; i < n; i++) run();
    samples.push(((performance.now() - start) * 1000) / n);
  }
  console.log(name, samples.sort((a, b) => a - b)[2].toFixed(2), "us/op");
}
measure(
  "build+parse",
  () =>
    from("users")
      .select("id", "name")
      .where("age")
      .gte(18)
      .and("active")
      .eq(true)
      .page(2, 20)
      .build(),
  5000,
);
measure(
  "select callback",
  () =>
    from("users")
      .select((u) => [u.id, u.name])
      .where((u) => u.age.gte(18))
      .and((u) => u.active.eq(true))
      .page(2, 20)
      .build(),
  5000,
);
measure("parse 100", () => parseQuery(q), 1000);
measure("normalize 100", () => normalize(q), 1000);
measure("canonical 100", () => normalize(q, { profile: "canonical" }), 500);
