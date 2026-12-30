# Dynamic Query 查询规范化标准 DQ-N 1.0

适用 Dynamic Query JSON 协议 version 2。本文定义输入域、唯一的规则执行顺序、输出与一致性检查。文中“必须”指合规要求，“可”表示实现可选项。标准版本独立于 npm 版本。任何修改既有规范化结果的升级必须给比较键更换命名空间，并重新跑共享向量。

## 1. 目的与语义边界

同一个筛选条件可能由表单、保存的模板和服务端组合产生。规范化统一树形结构，让下游解析和查询比较可预测。作用域是纯、确定、无副作用的布尔过滤，允许 SQL TRUE/FALSE/UNKNOWN 三值逻辑。无法确定过滤语义的搜索、执行顺序敏感的函数和依赖短路的求值器不应启用本标准。

- 输入是完整的 V2 请求。旧对象必须先按[迁移约定](../migration-v1-to-v2.md)转换。表达式示例中的 A、B、C 都代表合法子树。
- 必须先验证整个输入，再做任何转换。验证时不得删除字段、放宽复杂度预算、转换类型或修复坏输入。输出必须仍是有效 V2，禁止修改调用方对象或共享可写子树。
- 对同一选项 P 保证结构幂等 N(N(q,P),P)=N(q,P)。同一输入和配置必须给出相同结果。幂等的第二次调用没有规则变更事件。
- 等价仅指本标准规则可消去的结构差异。两个不同结果仍可能有相同业务语义。不得把比较结果当成授权判定。

## 2. 输入及失败约定

结构以构建生成的 [draft-07 定义源](https://github.com/lv-saharan/dynamic-query/blob/main/scripts/build-schema.mjs) 为准，发布入口为 dynamic-query/schema.json。JSON 对象键唯一，字符串为合法 Unicode，数字用有限 IEEE 754 binary64 表示，跨语言大整数须用字符串。0 与 -0 相等，不区分 1 和 1.0，字符串不做大小写、空格或 Unicode 归一。

1. 先校验选项，再验证整份 JSON。未知选项、未知 profile、非布尔开关和与固定预设冲突的设置必须拒绝，错误码 INVALID_OPTIONS。
2. 请求必须符合 Schema 和 V2 预算。每个数组最多 256 项。根对象深度 0，每进入对象的成员加一，穿过数组不额外增加对象深度，对象深度最多 32。where、having 和所有子查询合计最多 256 个表达式节点。表达式操作符、连接组、not 和 exists 各计一个，查询外壳、数组、投影、values 均不计。空组、空 IN、未知操作符、多余属性、错误版本、缺失写入条件等必须拒绝，错误码 INVALID_QUERY。传输层另行限制请求体积与解析深度。
3. 不允许部分成功。错误不返回改写后的查询。参考库抛出带 code 的 TypeError。说明文字可本地化，跨语言只比较 code。命令行 JSON 解析失败按 INVALID_QUERY 处理。
4. 业务字段、列类型、权限与方言能力仍由服务端核验。用服务端身份构造的 scope 必须独立于用户输入，禁止因规范化而删除授权检查或数据范围。

## 3. 配置和适用范围

| profile | N001/002 flattenLogicalGroups | N003 removeSingleGroups | N004 removeDoubleNegation | N005 deduplicate | N006 sortLogicalGroups |
| --- | --- | --- | --- | --- | --- |
| standard（默认） | 开 | 开 | 开 | 关 | 关 |
| canonical | 开 | 开 | 开 | 开 | 开 |
| custom | 默认开 | 默认开 | 默认开 | 默认关 | 默认关 |

固定预设只接受 profile。提供任一布尔开关且未给 profile 时按 custom 处理。custom 从 standard 的默认值开始逐项覆盖。无选项和空对象等价。不得根据对象键的输入顺序决定选项优先级。

| 位置 | 处理 |
| --- | --- |
| select.where、select.having | 按此顺序分别递归，不跨边界合并 |
| update.where、delete.where | 同一套规则，绝不删除必需条件 |
| insert、写入 values | 仅验证和复制。values 内名为 and、op 或 boost 的列没有表达式语义 |
| exists | 保留节点，进入其 select，包含内部 where 和 having |
| 任一谓词显式含 boost（包括 0、1） | 整份请求保留原树，所有预设均跳过 N001–006，报告 skipped 为 EXPLICIT_BOOST，防止改变计分语义 |
| 其他成员 | 保留存在性、值和数组顺序，包括 select、joins、orderBy、groupBy、in、between、offset、limit、distinct |

无显式 boost 也不能证明查询用于纯过滤。计分引擎调用方须自行确认适用性。V2 的分页已由构建器转换成 offset/limit。缺省 offset 与显式 0 不合并。

## 4. 遍历和规则

先从根遍历统计节点与 boost。若可转换，执行自底向上的后序遍历。组的子节点按原始下标从左至右完成全部规则后再处理父节点。逻辑组的本地顺序固定为 **N001 或 N002 → N005 → N006 → N003**。not 在子节点返回后执行 N004。所有路径指向输入位置。对每个组每条规则最多报告一次，只有实际发生变化才记录。

| 规则 | 条件与动作 | 示例 | 禁止事项 |
| --- | --- | --- | --- |
| DQ-N001 | AND 直接子项同为 AND 时，按原位置展开其子项 | AND(A,AND(B,C)) → AND(A,B,C) | 不展开 OR、NOT、EXISTS |
| DQ-N002 | OR 直接子项同为 OR 时，按原位置展开其子项 | OR(OR(A,B),C) → OR(A,B,C) | 不展开 AND、NOT、EXISTS |
| DQ-N003 | AND/OR 只有一个子项时返回该子项 | AND(A) → A | 空组必须先报错 |
| DQ-N004 | NOT 的直接子项是 NOT 时返回孙节点 | NOT(NOT(A)) → A | 不分配 NOT，不替换比较符 |
| DQ-N005 | 在同一 AND 或 OR 内移除结构相等的后续子树，保留首次出现 | OR(B,A,B) → OR(B,A) | 不合并不同类型的值、不同作用域、不同参数顺序 |
| DQ-N006 | 按第 5 节全序稳定升序排列当前组的直接子项 | AND(B,A) → AND(A,B)，若 A 小于 B | 不排序其他数组，不改变逻辑类型 |

子树比较用本轮已经处理完的结果。N005 去重后仍然执行 N003，故 AND(A,A) 在 canonical 下直接得到 A。自底向上保证子节点消去双否定或单元素组后，父节点仍能展开同类组。例如 AND(A,NOT(NOT(AND(B,C)))) 一轮得到 AND(A,B,C)。禁用 N003 时保留去重产生的单项组。

不实施德摩根展开、条件分配、OR 转 IN、IN 排序、区间合并、常量折叠或矛盾推断。这些操作依赖额外类型、方言或成本信息，属于独立优化器范围。尤其不能把可能含 NULL 的 A OR NOT(A) 简化为真。

## 5. 结构相等和排序

对象成员的输入顺序不参与相等判断。比较器是递归的，返回负、零、正分别代表小于、相等、大于。不得用本地化排序、JSON 文本字典序或对象地址比较。

1. 类型顺序为 null < boolean < number < string < array < object。
2. false < true。数字按数值升序。字符串按无符号 UTF-16 码元的字典序，公共前缀相等时短串在前。
3. 数组逐项递归比较，首个差异决定顺序，公共前缀相同则短数组在前。
4. 对象先按上述字符串顺序排列键，再逐对比较键和对应的值。在每一对中先比键、再比值，完全相同才进入下一对。前缀相同则键较少的对象在前。
5. 例如同字段同操作符的 eq(2) 排在 eq(10) 前。eq(2) 与 eq("2") 不相等。对象首键 and 排在 field 前。排序后相等项保持输入次序。

跨语言一致性对比解析后的 JSON，忽略对象成员顺序和缩进。TypeScript 的 queryKey 为本地稳定比较键，使用 DQ-N/1.0: 前缀和 canonical 结果的递归键排序紧凑 JSON。字符串及数字按 ECMAScript JSON.stringify 输出，不承诺不同语言序列化器产生相同字节。键明文包含条件值，避免直接记录到日志。结果缓存还须纳入租户、权限范围、数据源及数据版本。

## 6. API 和诊断

- normalize(query, options?) 返回同一种操作的独立 V2 快照。输入可为 unknown，已知 Select 等类型时保留操作类型。builder.normalize(options?) 返回新的构建器，原构建器不变，投影类型保留。build() 默认不改变现有序列化行为。
- explainNormalization(query, options?) 返回 {query, profile, beforeNodes, afterNodes, changes, skipped}。skipped 正常为 null。changes 元素为 {rule,path,removedNodes}，rule 使用完整 DQ-N 编号。path 使用从 $ 开始的成员和数组下标，例如 $.where.and[1].exists.having。
- 展开计移除的组数，单项消除计 1，双否定计 2，去重计被删子树的当前完整节点数（含子查询），排序计 0。beforeNodes 减 afterNodes 必须等于所有事件移除数之和。
- queryEquals(a,b) 和 queryKey(q) 固定使用 canonical。无效数据报错，不自动视为不同或相同。
- dq-normalize [--profile standard|canonical] [--explain] [文件] 读取一份 UTF-8 JSON，省略文件时读 stdin。成功只向 stdout 输出 JSON，失败只向 stderr 输出错误并以非零状态退出。

## 7. 一致性验收

共享向量位于 conformance/normalization，采用 UTF-8 JSON 数组。每项必须有唯一 id、input，可选 options。成功用例提供 expected，可选 report 检查点，失败用例提供 error。预期结果由人工给定，禁止在测试运行时从被测工具生成。各实现必须独立读取输入、校验、执行规则、比较结果，并对成功输出再次执行以检查幂等。可选 report 字段只断言列出的属性，数组精确比较。禁止将一个实现的输出直接交给另一个实现当预期值。

参考验收覆盖所有规则、两类逻辑边界、跨作用域、权重、嵌套子查询、写操作、顺序、错误和自定义开关。TypeScript 侧额外验证快照隔离、计数恒等式、比较键、复杂度边界及 SQLite 实际过滤结果（含 NULL）。跨语言运行命令见 conformance/README.md。
