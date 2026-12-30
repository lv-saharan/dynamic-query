# dynamic-query

把筛选、投影、排序、分页和写入意图构造成可传输的 JSON。前端可用 TypeScript 属性提示，服务端可以独立校验、规范化、授权并转换为目标数据库查询。ESM，零运行时依赖。

[设计与协议](docs/design-v2.md) · [架构复审](docs/architecture-review.md) · [规范化标准](docs/protocol/normalization-spec.md) · [跨语言验收](conformance/README.md)

## 从这里开始

**2.x 只提供 V2 协议。** 从包根导入查询 API。使用 1.x 的项目请先阅读 [V1 → V2 迁移指南](docs/migration-v1-to-v2.md)，客户端和服务端需要一起升级。

2.0 发布后可运行 `npm install dynamic-query@^2`。发布前请使用本地包 `npm install ./dynamic-query-2.0.0.tgz`。版本变化见[变更记录](CHANGELOG.md)。

从源码开发需要 Node.js 22.13+ 和 npm。仓库锁定 TypeScript 5.9.3，使用泛型示例建议 TypeScript 5.4+。

~~~sh
npm ci
npm test
~~~

| 导入路径 | 适用场景 |
| --- | --- |
| dynamic-query | V2 查询、字段类型、校验、规范化 |
| dynamic-query/schema.json | 其他语言使用的 draft-07 Schema |
| dynamic-query/sqlite | 使用受限策略编译参数化 SELECT |

~~~ts
import { createDatabase, type ResultOf } from "dynamic-query";

interface App {
  users: { id: number; name: string; age: number; active: boolean; deptId: number };
  departments: { id: number; name: string };
}
const db = createDatabase<App>();
const active = db.users.query().where(u => u.active.eq(true));

const page = active
  .select(u => [u.id, u.name])
  .where(u => u.age.gte(18))
  .orderByDesc(u => u.id)
  .page(1, 20);

type Row = ResultOf<typeof page>; // { id: number; name: string }
const body = JSON.stringify(page);
~~~

createDatabase 只按模型提供资源名和列提示，不连接数据库。也可直接调用 `query<User>("users")` 或 `defineResource<User>("users").query()`。

## 复用基础查询

query(resource) 的每次编辑都会返回独立分支。下列两个查询共享启用条件，互不覆盖。when 的回调须返回从参数派生的查询。

~~~ts
import { or, type Condition } from "dynamic-query";

const match: Condition<App["users"]> = u =>
  or(u.name.startsWith("李"), u.name.startsWith("王"));

const adults = active.where(u => u.age.gte(18));
const minors = active.where(u => u.age.lt(18));
const filtered = adults.when(true, q => q.and(match));
~~~

from(resource) 就地修改，输出同样是 V2。需要在可变对象上分支时用 base.fork()。select 和 groupBy 替换先前列表，orderBy 和 join 追加。where/and/or 按调用顺序组合，a.or(b).and(c) 表示 (a OR b) AND c。having 使用独立条件。build() 返回经过验证的独立快照。

**不要在条件回调里用 JS 的 &&、||、! 组合谓词。** 使用 and、or、not。运行时可以检测已创建却丢失的比较，无法得知被短路的右侧表达式。源码仓库可运行 npm run check:selectors -- path/to/query.ts 做辅助检查。

## 关联、别名与聚合

~~~ts
import { avg, count } from "dynamic-query";

const people = active
  .leftJoin(db.departments, u => u.deptId, d => d.id)
  .project((u, d) => ({ userId: u.id, department: d.name }));

type Person = ResultOf<typeof people>;
// { userId: number; department: string | null }

const stats = active.groupBy(u => u.deptId)
  .project(u => ({ dept: u.deptId, total: count(), meanAge: avg(u.age) }));
~~~

[可编译示例](examples/typed-query.ts) 同时演示两个分支。关联右表按加入顺序传入 project。类型化关联以主资源为左侧，支持 innerJoin 和 leftJoin。表名不得重复。原始字符串 JOIN、别名描述符、EXISTS 和 HAVING 仍能构造协议对象。聚合的数值精度、空值和最终响应类型须按实际驱动确认。

## 服务端读取

~~~js
import { compileSelect } from "dynamic-query/sqlite";

function listUsers(connection, body, tenantId) {
  const { sql, params } = compileSelect(JSON.parse(body), {
    resource: "users",
    table: "people",
    readable: ["id", "name"],
    filterable: ["active", "age", "name"],
    sortable: ["id"],
    scope: { field: "tenantId", op: "eq", value: tenantId },
    maxRows: 100,
    maxOffset: 10000,
    maxParameters: 500
  });
  return connection.prepare(sql).all(...params);
}
~~~

策略来自服务端，scope 使用已认证身份。编译器会验证请求、限制列和分页、将整棵客户端条件与 scope 用 AND 合并。可以用 db.users.fields(u => [u.id, u.name]) 生成字段列表。设置 allowAliases: true 可为可读列设置不重复的输出别名。

SQLite 参考编译器只支持单资源读取。上面的 people 和 stats 需要支持关联或聚合的执行器。写入、JOIN、聚合、分组、HAVING、EXISTS 和非默认权重会明确报错。应用仍需控制请求体积、认证、执行超时和响应字段。

其他后端可用 parseQuery(unknown) 校验并复制输入。QueryValidationError 提供 code 和 JSON Pointer 格式的 path，例如 /where/and/0/op。字段是否存在、值是否符合业务类型及授权均由后端判定。

## 规范化和比较

~~~js
import { query, and, eq, not, normalize, explainNormalization, queryEquals } from "dynamic-query";

const a = eq("active", true);
const b = eq("status", 1);
const q = query("users").where(and(b, and(not(not(a)), b)));
const standard = q.normalize().build(); // AND(b, a, b)
const unique = normalize(q.build(), { deduplicate: true }); // AND(b, a)
const report = explainNormalization(q.build(), { profile: "canonical" });
// AND(a, b)，7 个节点变成 3 个
queryEquals(standard, unique); // true
~~~

默认仅展开同类组、消除单项组和双重否定。canonical 额外排序和去重，仅用于纯布尔筛选。显式 boost 会让整份请求跳过改写。queryKey 是含明文条件的本地比较键，不可单独作为跨租户缓存键。build() 不自动改写。

~~~sh
npm run example:normalize
node bin/dq-normalize.mjs --profile canonical --explain examples/query.json
~~~

安装包后可用 dq-normalize 命令。省略文件名从 stdin 读入 JSON。

## 写入

~~~js
import { insert, update, del, eq } from "dynamic-query";

const create = insert("users", { name: "Amy" });
const change = update("users", { name: "Ann" }, eq("id", 1));
const remove = del("users", eq("id", 1));
~~~

写入函数只构造协议对象，update 和 del 要求条件。服务端须单独授权。升级旧写入逻辑时，见[写入迁移与验收](docs/migration-v1-to-v2.md)。

## 开发和验收

| 命令 | 内容 |
| --- | --- |
| npm run build | 生成 ESM、声明、Schema 和独立校验器 |
| npm test | 构建、正反类型检查、Node 测试及内存 SQLite |
| npm run test:conformance | TypeScript 和 C# 独立执行共享向量，需要 pwsh 7.4+ |
| npm run test:package | 打包、临时目录离线安装、下游声明生成和运行、CLI |
| npm run verify | 上述综合验收，另含示例、选择器检查与格式检查 |
| npm run benchmark | 本地微基准，不访问数据库 |

没有 pwsh 时可用 .NET 8 SDK 单独运行 [C# 对照程序](conformance/README.md)。部分 Node 版本会给出 node:sqlite 实验性提示。
