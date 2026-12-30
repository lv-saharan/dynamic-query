# 从 dynamic-query 1.x 迁移到 2.x

2.x 沿用包名，根入口只输出 V2。1.0.16 的 `src/index.js` 曾是 npm 主入口，负责导出旧类和工厂。2.x 由 `src/index.ts` 构建为 `dist/index.js`。只从 `dynamic-query` 导入，不再深引源码。试用过双入口预览包的项目也请将 `dynamic-query/v2` 改为包根。没有 `/v1` 入口或 `fromV1` 转换器。

先锁定当前 1.x 版本并保留锁文件和脱敏请求样本。2.0 发布前可用 `npm install ./dynamic-query-2.0.0.tgz` 测试，发布后使用 `npm install dynamic-query@^2`。如果服务端尚未支持新版，请继续使用旧依赖。

## 先迁移一条真实查询

目标是查询年满 18 岁且状态为 1 或 2 的用户，按 id 倒序取第二页。原 1.x 调用如下。

~~~js
import { query } from "dynamic-query";

const old = query("users")
  .where("age").isGreaterThanOrEqualTo(18)
  .andLeft("status").isEqualTo(1)
  .orRight("status").isEqualTo(2)
  .orderByDescending("id")
  .page(2, 20);
~~~

新版用显式子树表达括号。可在源码仓库运行 `npm run build` 和 `node --test test/migration.test.js` 核对输出。

~~~js
import { query, or, eq } from "dynamic-query";

const request = query("users")
  .where("age").gte(18)
  .and(or(eq("status", 1), eq("status", 2)))
  .orderByDesc("id")
  .page(2, 20)
  .build();
~~~

~~~json
{
  "version": 2,
  "operation": "select",
  "resource": "users",
  "where": {
    "and": [
      { "field": "age", "op": "gte", "value": 18 },
      { "or": [
        { "field": "status", "op": "eq", "value": 1 },
        { "field": "status", "op": "eq", "value": 2 }
      ] }
    ]
  },
  "orderBy": [{ "field": "id", "direction": "desc" }],
  "offset": 20,
  "limit": 20
}
~~~

## 改调用点

| 1.x | 2.x |
| --- | --- |
| `query().from("users")`、`new Query().from("users")` | `query("users")`。需要就地修改时用 `from("users")` |
| `select("users", "id")` | `query("users").select("id")`。多次 select、groupBy 会替换列表，先合并字段 |
| `isEqualTo`、`isNotEqualTo` | `eq`、`ne`。判空用 `isNull()`、`isNotNull()` |
| `isGreaterThan`、`isGreaterThanOrEqualTo`、`isLessThan`、`isLessThanOrEqualTo` | `gt`、`gte`、`lt`、`lte` |
| `isBetweenAnd`、`isNotBetweenAnd` | `between(lo, hi)`、`notBetween(lo, hi)` |
| `in`、`notIn` | 同名，传入非空的展开参数，例如 `.in(1, 2)` |
| `like`、`startsWith`、`endsWith` 及其否定形式 | 同名，核对旧服务端的通配符和转义行为 |
| `andLeft`、`orRight`、`close` 等括号标记 | 用 `and(...)`、`or(...)`、`not(expr)` 还原逻辑树 |
| `exists`、`notExists` | `.where(exists(sub.build()))`、`.where(not(exists(sub.build())))` |
| `orderBy("a", "b")`、`orderByDescending("id")` | `.orderBy("a").orderBy("b")`、`.orderByDesc("id")` |
| `page(n, size)`、`limit(skip, take)` | 页码从 1 开始，偏移从 0 开始。指定条数必须为正 |
| 多表 from、Table 或 table | 选一个主资源，逐个确认连接类型和键，例如 `.leftJoin("depts", "users.deptId", "depts.id")` |

特别检查三个容易通过编译却改变结果的地方。

1. `query()` 每次返回新分支。旧式 `q.where("id").eq(1)` 单独成句会丢失筛选。使用 `q = q.where("id").eq(1)`，或在需要原地修改时以 `from("users")` 创建 q。TypeScript 可进一步使用 [createDatabase 和属性选择器](../examples/typed-query.ts)。
2. `.where(A).or(B).and(C)` 表示 `(A OR B) AND C`。如果旧执行器按 SQL 优先级解释为 `A OR (B AND C)`，请写 `.where(or(A, and(B, C)))`。禁止在选择器内用 JS 逻辑运算符代替表达式组合。
3. `.and()` 和 `.or()` 始终更新 WHERE。原本追加到 HAVING 的条件用 `.having(A).having(B)` 或 `.having(or(A, B))`。

## 写入迁移

~~~js
import { insert, update, del, eq } from "dynamic-query";

const create = insert("users", { name: "Amy" });
const edit = update("users", { name: "Ann" }, eq("id", 1));
const remove = del("users", eq("id", 1));
~~~

写入直接返回请求对象。旧式 update 和 del 尾部的条件须整体移入最后一个参数。禁止补恒真条件。服务端独立检查字段、租户范围和目标行。SQLite 参考适配器只支持单资源读取，写入、关联、聚合和子查询需要业务执行器。

## 存量 JSON 与上线

1. 盘点 API、缓存、持久化筛选和任务队列。保存原件，为新版分配独立的版本标识或存储位置。每条请求显式写入 `version: 2` 与 `operation`。
2. 单表 `froms` 对应 `resource`，`fields` 对应 `select`，`groupsBy` 对应 `groupBy`。保留 distinct 语义。将 `ordersBy[].aspect` 转成小写 `orderBy[].direction`。使用实际 offset 和 rows，rows 为 0 表示未指定，省略 limit。省略未使用的空列表。写入的 table 和 kvs 分别对应 resource 和 values。
3. 按旧执行器的括号和优先级将 constraints、havings 分别重建成 where、having。旧版部分操作符如 ` IsLessThan` 带前导空格，部分前后缀比较可能缺失 operator。仅对确认过的枚举做映射。缺字段、歧义连接或括号不配对时隔离该条并人工确认，不能静默删条件。仅在确认旧默认 boost 为 1 且不影响业务时省略它，显式权重会使规范化跳过改写。
4. 用 `parseQuery` 或 `dynamic-query/schema.json` 验证新版请求。`normalize` 只处理 V2。先部署能识别新版的服务端，再切换客户端。用相同测试数据对照两版主键集合、顺序、分页边界、空值、租户隔离和拒绝结果。写入仅在隔离数据上核对影响行，线上不双写。
5. 回退时一并恢复旧依赖、服务路由和旧数据副本。新写入的数据须单独对账。确认旧客户端和队列已排空，方可撤下旧路由。

## 可复制给 AI 的迁移任务

> 阅读本指南和仓库的真实调用点。列出直接导入、封装、动态条件、服务端解析和存量 JSON。对每类调用先写等价性测试，再改成 V2 根入口。保留条件分组、空值、排序、分页和权限范围。遇到无法从样本或旧执行器确定的语义，列出文件和待确认项，保留原件。禁止自动重放生产写入。运行类型检查和测试，报告每类改动的前后样本、验证结果和未覆盖项。
