# DQ-N 1.0 跨语言一致性测试

[标准](../docs/protocol/normalization-spec.md) · [共享用例](normalization) · [TypeScript 测试入口](https://github.com/lv-saharan/dynamic-query/blob/main/test/normalization-conformance.test.js) · [C# 对照实现](csharp/Reference.cs)

两端分别读取同一组固定预期值。TypeScript 调用包的公开接口，C# 使用 System.Text.Json 实现独立遍历、排序、去重、诊断和测试期 Schema 检查。没有跨进程调用另一端算法，也不需要第三方 C# 包。

## 在仓库根目录运行

使用 Node.js 22.13+ 和 PowerShell 7.4+（pwsh）时运行以下命令。PowerShell 只负责编译和调用 C#。

~~~sh
npm ci
npm run test:conformance
~~~

没有 pwsh 时，可以在安装 .NET 8 SDK 的环境下分步运行。

~~~sh
npm run build
node --test test/normalization-conformance.test.js
dotnet run --project conformance/csharp/Conformance.csproj
~~~

npm test 运行 Node 端全量测试（包含共享向量），不要求安装 PowerShell。跨语言验收需额外运行上述任一双端流程。C# 读取 dist/schema.json，请先构建。C# 的 Schema.cs 仅解释当前项目使用的 Schema 关键字，供对照测试，不能用于通用 Schema 校验或直接作为服务端 SDK。

## 用例格式

每个文件为对象数组。id 全目录唯一。输入为完整 V2 JSON。成功时提供 expected，错误时提供 error。options 省略表示默认模式。report 可选，仅校验提供的字段。

~~~json
{
  "id": "single-example",
  "input": {
    "version": 2, "operation": "select", "resource": "t",
    "where": {"or": [{"field": "a", "op": "isNull"}]}
  },
  "expected": {
    "version": 2, "operation": "select", "resource": "t",
    "where": {"field": "a", "op": "isNull"}
  },
  "report": {
    "beforeNodes": 2, "afterNodes": 1,
    "changes": [{"rule":"DQ-N003","path":"$.where","removedNodes":1}]
  }
}
~~~

| 文件 | 覆盖 |
| --- | --- |
| groups.json | 规则本身、组合顺序、Unicode、数值类型、去重和自定义开关 |
| scopes.json | WHERE、HAVING、EXISTS、权重、增删改、保留有序数组 |
| errors.json | 拒绝非法操作符、空组、错误版本、坏配置等 |
| boundaries.json | 深度、节点数、数组长度、数字排序、配置优先级和诊断 |

## 接入第三种语言

1. 枚举 normalization/*.json，拒绝空集与重复 id，解析数字为 binary64。
2. 保留原输入副本，先检查 options，再检查请求。拒绝用例必须匹配错误码。
3. 成功用例按 JSON 结构比较 expected 并检查 report。对象键无序，数组有序，布尔与数字严格区分。
4. 比较输入与原副本。对结果使用相同配置再跑一次，结构必须相等且 changes 为空。核对 removedNodes 的总和。
5. 失败时以非零状态退出并报告用例 id。新增规则时先增补手写向量和反例，再修改两端实现。
