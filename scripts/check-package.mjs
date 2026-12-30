// Test what a consumer installs. No project-relative imports in the fixture.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import assert from "node:assert/strict";

const npm = process.env.npm_execpath;
if (!npm) throw new Error("Use npm run test:package");
// npm 11 passes a per-project allow-list to lifecycle scripts. The nested
// consumer install uses --ignore-scripts and cannot use the parent list.
const env = { ...process.env };
for (const key of Object.keys(env))
  if (key.toLowerCase() === "npm_config_allow_scripts") delete env[key];
const temp = realpathSync(tmpdir());
const work = mkdtempSync(join(temp, "dynamic-query-pack-"));
const node = (args, cwd = work) =>
  execFileSync(process.execPath, args, {
    cwd,
    env,
    encoding: "utf8",
    windowsHide: true,
  });
try {
  const [pack] = JSON.parse(
    node(
      [npm, "pack", "--json", "--ignore-scripts", "--pack-destination", work],
      process.cwd(),
    ),
  );
  const names = new Set(pack.files.map((x) => x.path));
  for (const entry of [
    "bin/dq-normalize.mjs",
    "docs/migration-v1-to-v2.md",
    "CHANGELOG.md",
    "dist/schema.json",
    "dist/protocol/validator.js",
    "dist/index.js",
    "dist/adapters/sqlite.js",
    "dist/index.d.ts",
  ])
    assert.ok(names.has(entry), entry);
  assert.ok(
    !Array.from(names).some((x) =>
      /^(src|node_modules|test|dist\/v[12])\//.test(x),
    ),
  );
  writeFileSync(
    join(work, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  node([
    npm,
    "install",
    "--no-audit",
    "--no-fund",
    "--offline",
    "--ignore-scripts",
    join(work, pack.filename),
  ]);
  copyFileSync("test/types.ts", join(work, "types.ts"));
  copyFileSync(
    join(work, "node_modules/dynamic-query/examples/typed-query.ts"),
    join(work, "typed-query.ts"),
  );
  node([
    resolve("node_modules/typescript/bin/tsc"),
    "--strict",
    "--module",
    "NodeNext",
    "--target",
    "ES2022",
    "--declaration",
    "--rootDir",
    ".",
    "--outDir",
    "compiled",
    "types.ts",
    "typed-query.ts",
  ]);
  const [people, stats] = JSON.parse(node(["compiled/typed-query.js"]));
  assert.equal(people.joins[0].type, "left");
  assert.equal(stats.select[2].aggregate, "avg");
  node([
    "--input-type=module",
    "-e",
    `
   import assert from "node:assert/strict";
   import * as sdk from "dynamic-query";
   import {query,normalize} from "dynamic-query";
   import {compileSelect} from "dynamic-query/sqlite";
   import schema from "dynamic-query/schema.json" with {type:"json"};
   assert.equal("fromV1" in sdk, false);
   assert.equal(sdk.from("users").build().version, 2);
   for (const old of ["v1", "v2", "src/index.js"]) {
     await assert.rejects(import("dynamic-query/" + old), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
   }
   assert.ok(schema.definitions.expr);
   const q=query("users").where(u=>u.id.eq(5)).build();
   assert.deepEqual(compileSelect(normalize(q),{resource:"users",table:"people",readable:["id"],filterable:["id"],sortable:[],maxRows:5}).params,[5,5]);
 `,
  ]);
  const pkg = "node_modules/dynamic-query/";
  node([pkg + "examples/normalization.mjs"]);
  const report = JSON.parse(
    node([
      pkg + "bin/dq-normalize.mjs",
      "--profile",
      "canonical",
      "--explain",
      pkg + "examples/query.json",
    ]),
  );
  assert.equal(report.afterNodes, 3);
  console.log(
    "Verified offline package:",
    pack.filename,
    pack.size,
    "bytes,",
    names.size,
    "files",
  );
} finally {
  if (
    dirname(work) === temp &&
    basename(work).startsWith("dynamic-query-pack-") &&
    realpathSync(work) === work
  )
    rmSync(work, { recursive: true, force: true });
}
