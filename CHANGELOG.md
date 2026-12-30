# 变更记录

## 2.0.0

### 升级前必读

- 包名沿用 `dynamic-query`。根入口只提供 V2 ESM API，移除旧类、源码深层导入和 V1 请求格式。请按 [V1 → V2 迁移指南](docs/migration-v1-to-v2.md) 同步升级客户端、服务端和已保存的查询。
- `query(resource)` 返回可独立派生的查询。务必接收每次修改后的返回值。需要原地编辑时可用 `from(resource)`。
- WHERE 和 HAVING 各用一棵表达式树。update 和 del 要求显式传入条件。

### 新增

- TypeScript 泛型资源、字段选择器、关联投影与聚合结果推导。
- JSON Schema、运行时校验与包含字段路径的错误。
- DQ-N 1.0 规范化、命令行工具及 TypeScript 和 C# 共享测试用例。
- SQLite 单资源读取编译器，支持字段权限、强制查询范围、参数绑定与分页上限。
