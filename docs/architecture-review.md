# Dynamic Query 2.0.0 架构复审与升级记录

## 结论和范围

本版沿用 dynamic-query 包名，主版本升级至 2.0.0。包根只导出新版 API，旧项目按[迁移指南](migration-v1-to-v2.md)升级。V2 协议号和 DQ-N 1.0 均不变。新增的类型化投影、聚合及关联只产生已经定义的 JSON 节点。编译阶段独立于客户端模型，服务端必须重新校验每个收到的请求。

## 1. 模块与依赖

~~~text
src/
  index.ts                  V2 公开导出
  protocol/                 模型、数据快照、校验、结构化错误
  builder/                  资源、字段、表达式、SELECT、写入构建
  normalization/            DQ-N 规则、配置、比较与诊断
  adapters/sqlite.ts        只读策略与参数化 SQL
scripts/                    构建、静态检查、离线安装验收和微基准
bin/                        规范化命令行
examples/                   请求样本与可执行示例
conformance/                共享预期值、独立 C# 实现
test/                       对外 API、类型回归和 SQLite 执行测试
~~~

- 包根映射 dist/index.js 和 dist/index.d.ts。安装测试检查旧子路径不可导入，避免调用方选错协议。
- V2 构建器使用协议层，显式 normalize 调用规范化模块。规范化只依赖协议层。SQLite 只依赖协议模型和解析，既不执行构建器回调，也不信任客户端已做校验。
- Schema 和运行时校验器共享定义。可移植 Schema 保持 draft-07。构建阶段根据互斥的 operation、op 分支生成有针对性的校验路径。只有构建和测试需要 Ajv。操作符类别按引用复用，避免为每个枚举值重复生成相同代码。
- 同一个 npm 包中分入口导出。无需拆成多包仓库。源码、开发依赖和项目测试不进入运行时包，标准、示例与跨语言向量保留。所有生成物从源码重建。

## 2. 复现、修复与验收

| 优先级 | 工作区复现 | 处理与可验证结果 |
| --- | --- | --- |
| P0 | 同一 base 连续 select(id)、select(name)，先前结果指向后一次投影 | query() 每次编辑派生分支，from() 保留历史可变行为并提供 fork()。对分支、分页、嵌套 when 和 pending 比较进行隔离测试 |
| P0 | where(u => u.age.gte(18) && u.active.eq(true)) 只留下右侧谓词 | 跟踪回调实际创建的比较并拒绝被丢弃项。静态检查辅助发现短路运算。列值判断须使用 and/or/not |
| P1 | 外部谓词和描述符在传入后仍能修改未来输出 | 入参接收时复制，分支只共享内部未修改的数据，build 再生成独立快照。普通对象取值拒绝访问器 |
| P1 | 非法 op、缺失 value 的诊断误指向根 operation | QueryValidationError 返回细分 code 与 path。测试交叉检查所有操作符与不同值类型、嵌套路径和转义 |
| P1 | 只有普通字段投影能推导类型。初版对象投影可通过 noEmit，但消费者导出声明时引用私有符号 | 从回调返回对象反推 DTO。实际打包后以严格模式生成消费者声明并运行编译示例，验证左连接空值与聚合 |
| P1 | SQLite 只控制返回条数，未约束偏移和总绑定数 | maxOffset 与 maxParameters 包含范围条件及分页。普通别名需显式允许，使用带表名的源列，重复输出名直接拒绝 |
| P2 | 规范化去重对普通叶子也递归排序对象键 | 无权重且经过校验的叶子按 field/op/value 三元组比较，复合子树保持结构比较；同一组标准用例在两种语言中复核 |

回归入口为 [review.test.js](https://github.com/lv-saharan/dynamic-query/blob/main/test/review.test.js)、[types.ts](https://github.com/lv-saharan/dynamic-query/blob/main/test/types.ts)、[sqlite.test.js](https://github.com/lv-saharan/dynamic-query/blob/main/test/sqlite.test.js) 和 [共享一致性检查](../conformance/README.md)。额外的源文件检查见 [check-selectors.mjs](https://github.com/lv-saharan/dynamic-query/blob/main/scripts/check-selectors.mjs)。

## 3. 构建器的选择

| 使用方式 | 状态语义 | 适用条件 |
| --- | --- | --- |
| 包根的 query()、资源.query() | 编辑返回新分支；内部共享未变子树，改变的数组按需复制 | 新业务、查询模板、并行分支 |
| 包根的 from()、资源.from() | 编辑修改自身；fork() 显式创建独立分支 | 依赖忽略返回值或原地循环追加的调用方 |

禁止把同一可变对象的不同引用当成不同的 DTO。新入口的 when 回调必须返回参数派生的分支，防止误传不相关查询丢失已有条件。不要写 q.where(...); return q 这种忽略新分支的代码。多次编辑的链构造会复制发生变化的列表，N 次连续追加的总复制量可达 O(N²)。输入有上限，批量条件优先一次性 and(...items)。

## 4. 公共 API 和能力范围

- `createDatabase<Schema>()` 可减少资源字符串。它是类型化资源工厂，无法在运行期还原 TS 模型。普通 `query<T>(name)` 和 `defineResource<T>(name)` 仍可单独使用。无显式投影的 `query<T>` 对应 `Partial<T>`。
- project 回调对象的键是别名，引用的值确定返回字段类型。左连接右表可空。请先完成关联再投影。强类型连接目前面向主表直接关联不同资源的等值键，不支持同一表多别名或任意 ON。原始字符串 JOIN 可与 select 描述符组合。
- count 以 number 表达，sum/avg 以 number 或 null 表达，min/max 保留被选列的非空类型并加 null。大整数、十进制、日期与驱动编码需要应用级转换。
- SQLite 只执行受限的单表读取编译，默认不允许别名。开启 allowAliases 后仍按原列检查权限。复杂报表和写入仅生成协议，不提供 SQL 执行。分页排序唯一性、列类型、数据权限、数据库执行时限和缓存隔离由接入端决定。
- 静态检查读取显式传入的源码文件，在直接 where、and、or、having 回调和带 Condition 类型的声明中检测逻辑符。按语法匹配可能误报同名方法，也不会解析任意间接引用。运行时不能观测未执行的 || 右侧。不要把它当作完整语义分析器。

## 5. 基准与发布

scripts/benchmark.mjs 每组预热 100 次，独立测 5 轮取中位，每轮简单查询 5000 次、100 叶子解析及默认规范化各 1000 次、canonical 500 次。使用相同脚本分别导入复审前工作区构建和最终构建。以下是本机一轮对照，单位为微秒/次，数值随机器负载波动。

| 操作 | 复审前 | 本轮构建 |
| --- | ---: | ---: |
| 字符串链构建与解析 | 4.15 | 2.90 |
| 选择器链构建与解析 | 4.82 | 3.02 |
| 100 个叶子解析 | 31.18 | 27.11 |
| 默认规范化 | 37.36 | 33.56 |
| canonical，100 个叶子中有 50 个重复 | 127.75 | 54.40 |

基准覆盖双方共有的 from() 路径，不含网络、数据库、冷启动和持久化分支。不能由此推断业务吞吐量。执行 npm run benchmark 可复测当前构建。执行 npm run verify 可复核测试、C#、示例、格式和离线安装。发布前请使用干净目录运行 npm ci，避免历史 dist 残留。GitHub Actions 在主分支、release 分支和拉取请求上执行验收，不会发布 npm 包。
