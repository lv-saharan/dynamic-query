# Dynamic Query 2 查询协议与重构设计

原始基线为 1.0.16（befe43d）。本文描述 2.0.0。[完整复审与迁移决策](architecture-review.md)。协议号与 npm 版本分别管理。目标读者包括前端、服务端适配器作者与迁移维护者。

## 1. 目标与边界

用户在筛选器里描述“成年、状态满足其一”的意图，前端可以保存、传输和复用这一条件，后端可以独立验证并追加访问范围。两端以 JSON 为唯一共享契约，禁止依赖 JS 类名、方法、隐式模式或 SQL 字符串。构建器零运行时依赖。只为客户端使用者提供 ESM 和类型声明，数据库驱动由应用选择。

| 入口 | 对外责任 | 约束 |
| --- | --- | --- |
| dynamic-query | TypeScript 构建器、表达式、parseQuery、规范化 | 独立于 HTTP 和数据库 |
| dynamic-query/schema.json | JSON Schema draft-07 | 跨语言校验结构，资源授权另做 |
| dynamic-query/sqlite | compileSelect(input, policy) | 受限单资源读取，返回 SQL 与绑定参数，应用执行 |

不引入 HTTP 框架、ORM、自动公开表结构的服务、可视化编辑器或第二个数据库驱动。写入请求需要单独业务授权。先验证完整的读取路径，避免客户端和执行器同时承担业务规则。

## 2. 请求生命周期

1. UI 使用带泛型的构建器或直接产生 JSON。表达式工厂返回普通对象。组合器保留树结构，调用者应把表达式视作只读值。
2. V2 的 query() 每次编辑返回独立分支。from() 可变，按请求创建。每次 build()/toJSON() 都校验并返回独立快照。JSON.stringify(builder) 与 toString() 输出同一协议。重复调用 where/having 默认 AND，两者独立。动态条件用 when(flag, callback)，query() 回调必须返回从参数派生的分支，from() 回调在原对象上编辑。不要跨请求共享可变构建器。
3. 服务端先限制 HTTP 体积、速率，再 JSON.parse，再 parseQuery(unknown)。忽略未知字段会放宽查询，所以所有未声明键、空逻辑组、空 IN、不完整条件、越界分页均拒绝。校验错误抛出继承 TypeError 的 QueryValidationError，含 code 与 JSON Pointer 格式的 path；不向客户端回传底层数据库错误。
4. 服务端根据身份选择策略，用 compileSelect 重新验证原始请求，按白名单解析标识符，额外范围与整个客户端条件分别加括号再 AND，最后交给 SQLite 驱动执行。拒绝不支持的功能，绝不丢条件。适配器不接受 V1 数据。
5. 适配器返回的行由应用处理。投影类型仅用于客户端编译期，服务端返回值仍需按实际响应校验。

## 3. V2 数据契约

所有根请求包含 version（整数 2）、operation、resource。标识符分段满足 ASCII 字母或下划线开头、后续字母数字下划线；资源和别名是单段，字段允许以点分段。标识符为逻辑名称。操作符、方向、聚合名区分大小写。值只允许有限数字、字符串、布尔和 null；日期由应用编码为字符串。无隐式类型转换。

~~~json
{
  "version": 2, "operation": "select", "resource": "users",
  "select": ["id", "name"],
  "where": {"and": [
    {"field": "age", "op": "gte", "value": 18},
    {"or": [
      {"field": "status", "op": "eq", "value": 1},
      {"field": "status", "op": "eq", "value": 2}
    ]}
  ]},
  "orderBy": [{"field": "age", "direction": "desc"}],
  "offset": 20, "limit": 20
}
~~~

| operation | 必填业务字段 | 可选字段 | 不变量 |
| --- | --- | --- | --- |
| select | 无 | select, distinct, joins, where, groupBy, having, orderBy, offset, limit | 未指定投影时由后端选择授权字段 |
| insert | values | 无 | 非空键值对象，键为单段字段 |
| update | values, where | 无 | 禁止缺少条件 |
| delete | where | 无 | 禁止缺少条件 |

where 只能证明提供过条件，不能证明条件有选择性。禁止把它作为写入授权。distinct 为布尔。所有出现的列表非空。select 元素可以是字段、{field, as} 或 {aggregate, field, as}，聚合支持 count/sum/avg/min/max，仅 count 允许 *。joins 元素为 {type, resource, left, right}，type 取 inner/left/right，按出现顺序作字段等值关联。排序方向 asc/desc。groupBy 是字段列表。having 使用与 where 相同的语法。字段是否存在、聚合是否合法、关联是否合法由实际执行器决定。

page(n,size) 从 1 开始，转为 offset=(n-1)*size 和 limit=size。top(n) 清零偏移，limit(skip,take) 同时设置两项，skip/take 只改一项。后调用覆盖前值，offset 是非负安全整数，limit 是正安全整数。分页稳定性需要调用方提供唯一排序键。

### 表达式文法

| 节点 | 语义 |
| --- | --- |
| {and: Expr[]} / {or: Expr[]} / {not: Expr} | 显式分组，无隐式优先级 |
| {exists: Select} | 子请求必须为 select，NOT EXISTS 用 not 包裹 |
| {field, op, value, boost?} | eq/ne 接受非空标量，gt/gte/lt/lte 接受字符串或数值 |
| 同上 | in/notIn 为非空非 null 标量数组，between/notBetween 为两个字符串或数值 |
| 同上 | like/notLike/startsWith/notStartsWith/endsWith/notEndsWith/contains 接受字符串 |
| {field, op, boost?} | isNull/isNotNull 不传 value |

boost 是有限数值，缺省权重 1，仅为搜索适配器保留。不同数据库的排序、大小写、NULL、LIKE 通配符和布尔语义可能不同。协议保留意图，不保证所有执行器返回一致结果。解析时同一请求（含子查询）共享最多 256 个表达式节点、32 层递归预算，列表最多 256 项。Schema 约束结构，递归预算与有限数值由运行时再次约束。

## 4. 调用与类型设计

~~~ts
import {from, and, eq, gte, or} from "dynamic-query";
interface User { id: number; name: string; age: number; status: number }
const q = from<User>("users").select("id", "name")
  .where("age").gte(18)
  .when(true, b => b.where("status").in(1, 2))
  .orderBy("age", "desc").page(2, 20);
const condition = and(gte("age",18), or(eq("status",1),eq("status",2)));
const data = from("users").where(condition).build();
~~~

字段链约束字段名、值类型和比较能力。自由组合的 JSON 表达式、聚合与关联字段依靠运行时和服务端校验，不能据泛型推断资源授权。操作符结束前不会提交半个谓词。可变构建器存在未完成字段时禁止出包，持久化构建器保留原分支且未完成的比较对象自身不可序列化。V2 不再要求用户手动开闭括号。多个 OR 混用时建议使用显式树。底层保留逻辑节点，构造和解析不分配 SQL。

### 4.1 组合顺序和重复调用

| 调用 | 结果 |
| --- | --- |
| where(a).or(b).and(c) | (a OR b) AND c，按调用顺序组合 |
| where(or(a, and(b, c))) | a OR (b AND c)，显式树决定优先级 |
| where(a).having(b).and(c) | WHERE a AND c，HAVING b。V2 的 and/or 始终针对 WHERE |
| having(a).having(b) | HAVING a AND b。要表达 OR 使用 having(or(a,b)) |
| select、groupBy | 后一次替换列表；orderBy、join 则追加 |
| where("age") 后未调用比较方法 | from() 的 build、序列化与另开条件均抛错。query() 原分支仍可使用，必须接收完成比较后的返回值。比较对象只能完成一次 |

连续同类逻辑连接只扩展构建器创建的分组，每次追加复制当前列表，避免 100 个平级筛选项占用 100 层递归。外部表达式和投影在接收时复制。ResultOf 支持普通字段和 project() 对象投影。原始 select({field, as}) 描述符不推导别名，未显式选择时不可假定服务端返回全部字段。

### 4.2 构建产物和依赖

TypeScript 从 src/index.ts 构建包根入口及声明，SQLite 通过独立子路径导出。构建脚本 [build-schema.mjs](https://github.com/lv-saharan/dynamic-query/blob/main/scripts/build-schema.mjs) 读取编译后的操作符表，生成 dist/schema.json，并用 Ajv 静态编译为 dist/protocol/validator.js。两个产物必须一起重建。运行时不依赖 Ajv，业务进程也不需要动态编译 Schema。应用应传递 JSON.parse 的普通数据，避免把 ORM 实体或构建器本身传给 parseQuery。

### 4.3 属性选择器与资源复用

[selectors.ts](https://github.com/lv-saharan/dynamic-query/blob/main/src/builder/selectors.ts) 将模型每个字符串键 K 映射为携带 K 的只读列描述符，并按 T[K] 暴露可用的比较方法。即使字段可选，描述符也始终存在。类型参数在编译后擦除，因此资源名称由 `defineResource<T>(name)` 显式绑定一次。每次调用资源的 from() 都创建独立构建器，fields 回调则生成普通列名数组，供服务端白名单等场景使用。

| 方法 | 回调返回值 | 处理方式 |
| --- | --- | --- |
| select、groupBy、资源的 fields | 单列或非空列元组 | 依次读取键名。select 将键联合传给 ResultOf |
| orderBy、orderByDesc | 单列 | 生成升序或降序排序项 |
| where、and、or、having | 单列或完整 Expr | 单列进入等待比较的状态，Expr 直接提交 |

回调在本地同步执行。Proxy 按需创建列描述符，同一次回调内复用同名列。比较方法复用现有表达式工厂。构建器仅保存字段名或普通表达式，不解析函数源码，不传输函数。V2 协议、Schema、适配器无需变动。

属性选择器覆盖当前资源的直接字段。通过资源对象调用 leftJoin/innerJoin 时，连接键由两侧选择器提供。project((主表, 右表一, 右表二) => ({...})) 按关联顺序接收列引用，左连接右侧属性包含 null，聚合可用 count、sum、avg、min、max。动态字段和原始连接路径使用 V2 的字符串接口。逻辑组合必须使用 and/or/not，原生 JS 逻辑运算会短路，可能丢失部分条件。类型检查只覆盖编译期已知的模型，无法在运行时从泛型恢复字段白名单。

### 4.4 显式规范化

[DQ-N 1.0](protocol/normalization-spec.md) 定义结构化简、可选去重和排序。入口均验证完整请求，独立返回快照。原有 build()、toJSON() 和适配器不隐式启用改写。builder.normalize() 返回保留投影类型的新构建器，后续添加条件按原有分组规则处理，需要时在出包前再次规范化。

## 5. 升级

2.x 只实现新版协议。旧项目的代码、存量 JSON 和服务端切换步骤统一见 [V1 → V2 迁移指南](migration-v1-to-v2.md)。

## 6. SQLite 参考适配器

策略由服务端提供，包含固定资源、物理表、可读/筛选/排序字段列表、最大行数与可选 scope。字段与列同名。三种权限相互独立，scope 可以访问未公开的内部列。默认投影仅展开可读列；没有 limit 时使用上限，显式超过上限拒绝。支持普通投影、distinct、逻辑组合、比较、集合、区间、字符串匹配、判空、排序、分页。like 使用原生通配符，前后缀和 contains 作为字面量转义。布尔参数转为 0/1。标识符由严格检查后双引号引用，值走位置参数。默认拒绝别名。开启 allowAliases 后可给可读列设置别名，不允许重名。筛选、权限范围、排序都引用带表名前缀的源列。可用 maxOffset 限制跳过行数，maxParameters 限制含 scope 和分页的总参数数，默认 32766。始终拒绝写入、JOIN、聚合、分组、HAVING、EXISTS 与非默认权重。需要这些能力的应用应提供专用策略和适配器。SQL 返回后也要设置执行时限、控制扫描量，limit 只约束返回行数。

## 7. 验收与维护

- 使用 node:test 覆盖 V2 所有操作符、增删改查、逻辑优先级、括号、EXISTS、坏输入。
- V2 正反例同时交给 JSON Schema 和运行时，校验嵌套、序列化快照、空条件、权限、复杂度。编译期测试用 @ts-expect-error 检查非法字段和值。
- Node 22.13+ 内存 SQLite 真正执行，核对结果、参数和强制范围。npm pack 后从独立消费者验证入口及类型。构建输出不入库，发布前自动构建。
- 新增操作符时同步修改协议元数据、类型、构建接口、执行器支持表与正反例。协议破坏性改动升级 version。解析和编译限制递归深度与表达式数量。规范化的排序和结构比较存在额外成本。
