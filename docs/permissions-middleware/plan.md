# Plan: 权限中间件

## Raw Plan 草案

**目标**：新增统一权限中间件，让工具调用统一走 `allow | ask | deny`，并把普通文件写入从默认确认改为默认放行。

**架构决策**

- 新增 `src/agent/permissions.ts`，集中定义权限类型、路径解析、路径分类、命令分类和确认参数裁剪。
- `src/agent/tools.ts` 只保留工具执行逻辑，通过权限中间件决定是否执行、确认或拒绝。
- 优先测试纯权限决策，再测试工具集成行为，避免只靠 UI 确认路径验证安全逻辑。

**Task 1：建立权限决策模块**

- 文件：
  - 新增 `src/agent/permissions.ts`
  - 修改 `src/extension.ts` 或导出入口，确保测试能访问需要的函数
  - 新增或修改 `test/suite/permissions.test.js`
  - 修改 `test/suite/index.js`
- 接口：
  - `type PermissionDecision = { action: 'allow' } | { action: 'ask'; reason: string; confirmArgs: Record<string, unknown> } | { action: 'deny'; reason: string }`
  - `resolveWorkspacePath(workspaceRoot, targetPath)`
  - `decideFilePermission(workspaceRoot, operation, filePath, args?)`
  - `decideCommandPermission(workspaceRoot, command, cwd?)`
- 验收：
  - 普通文件读写返回 `allow`
  - 受保护路径写返回 `ask`
  - secret 路径读写返回 `deny`
  - `..` 和工作区外路径返回 `deny`
  - 普通命令返回 `ask`，危险命令返回 `deny`

**Task 2：把文件工具接入中间件**

- 文件：
  - 修改 `src/agent/tools.ts`
  - 修改 `test/suite/tools.test.js`
- 范围：
  - `read_file`
  - `write_file`
  - `edit_file`
- 验收：
  - 普通 `write_file` 不调用确认回调并直接写入
  - 普通 `edit_file` 不调用确认回调并直接修改
  - 受保护路径写入调用确认回调
  - 确认拒绝时不写入
  - secret 路径读取/写入返回权限拒绝
  - `edit_file` 在权限拒绝或确认拒绝时不读取原文件

**Task 3：把搜索和列文件工具接入中间件**

- 文件：
  - 修改 `src/agent/tools.ts`
  - 修改 `test/suite/tools.test.js`
- 范围：
  - `glob`
  - `grep`
  - `list_files`
- 验收：
  - `searchPath`/`dirPath` 越界返回权限拒绝
  - 搜索结果不包含 `.git/**`、`node_modules/**`、secret 路径
  - 现有 `glob`、`grep` 行为继续通过

**Task 4：把命令工具接入中间件**

- 文件：
  - 修改 `src/agent/tools.ts`
  - 修改 `test/suite/tools.test.js`
- 范围：
  - `execute_command`
- 验收：
  - 普通命令默认调用确认回调
  - 用户拒绝时不执行
  - 危险命令直接 `deny`，不调用确认回调
  - `cwd` 越界直接 `deny`
  - 现有超时和输出截断能力保留

**Task 5：回归验证和安全检查**

- 命令：
  - `pnpm compile`
  - `pnpm test`
  - `pnpm lint`
- 验收：
  - 构建通过
  - 测试通过
  - lint 通过或明确记录既有问题
  - 检查权限拒绝错误不泄露 secret 内容或不必要的绝对路径

**风险与缓解**

- 风险：webpack 只从 `src/extension.ts` 导出测试可见接口，新增纯模块测试可能拿不到导出。
  - 缓解：优先通过现有 `dist/extension.js` 导出路径验证；必要时只导出纯函数，不暴露运行时内部状态。
- 风险：`glob`/`grep` 过滤 secret 结果时可能遗漏路径模式。
  - 缓解：路径分类函数单一来源，搜索结果过滤复用同一分类逻辑。
- 风险：符号链接逃逸需要异步 `realpath`，而不存在文件不能 `realpath`。
  - 缓解：已存在路径用 `realpath` 校验；待创建路径校验最近存在父目录的真实路径。

## Grill Q&A

**Q1:** `permissions.ts` 里的“权限决策”应该作为纯函数导出给测试直接测，还是只通过工具行为间接测试？

**推荐答案：**直接导出纯决策函数。这样权限规则是可审计的单一边界，工具测试只验证接线是否正确，不需要每个工具重复覆盖全部规则。

**用户确认：**可以。

**Q2:** 对“secret 类路径”，我们是否应该连文件名出现在搜索结果里也过滤掉，而不只是禁止读取内容？

**推荐答案：**是。`glob`、`grep`、`list_files` 都不应返回 `.env*`、`.ssh/**`、`*.pem`、`*.key` 等路径；否则虽然没泄露内容，但会泄露敏感文件存在性和命名信息。

**用户确认：**是的。

**Q3:** 对 `write_file` 创建新文件时，如果目标文件不存在，但父目录存在且父目录本身是指向 workspace 外的符号链接，要不要 `deny`？

**推荐答案：**要 `deny`。规则应校验“最近已存在父目录”的真实路径必须仍在 workspace 内；否则 `workspace/link-to-outside/new.txt` 会绕过边界。

**用户确认：**是。

**Q4:** 受保护配置/规则文件写入触发 `ask` 时，如果用户确认一次，是否只对当前这一次工具调用生效，而不是记住后续同路径/同会话授权？

**推荐答案：**只对当前工具调用生效。先保持无持久授权，避免一次确认扩大成后续自动改配置；以后需要“本会话信任某路径”再单独设计。

**用户确认：**对。

## Final Plan

### 架构

新增 `src/agent/permissions.ts`，集中处理：

- `allow | ask | deny` 决策类型
- workspace 路径解析和 realpath 边界检测
- 普通/受保护/secret 路径分类
- 危险命令分类
- 确认参数裁剪

`src/agent/tools.ts` 只负责调用权限中间件和执行工具，不再内联权限策略。

### 任务 1：权限决策模块

新增 `permissions.ts` 和权限测试。

- 直接导出纯决策函数，测试覆盖普通文件、受保护文件、secret、路径穿越、工作区外、命令 ask、危险命令 deny。
- 对已存在路径使用 `realpath`；对待创建文件校验最近已存在父目录的 `realpath`。
- 验证命令：`pnpm compile` 后运行相关测试。

### 任务 2：文件读写工具接入

修改 `read_file`、`write_file`、`edit_file`。

- 普通文件读写 `allow`，不调用确认回调。
- 受保护路径写入 `ask`，确认拒绝不写入。
- secret/越界/path traversal `deny`，且不读取原文件、不写入。
- 保留 binary 检测、行号、limit、edit 唯一匹配等现有行为。

### 任务 3：搜索和列文件接入

修改 `glob`、`grep`、`list_files`。

- 搜索根路径越界直接 `deny`。
- 结果过滤 `.git/**`、`node_modules/**` 和 secret 路径。
- secret 路径存在性也不向 LLM/UI 暴露。
- 保持现有 `glob`、`grep` 用例通过。

### 任务 4：命令工具接入

修改 `execute_command`。

- 普通命令默认 `ask`。
- 危险命令直接 `deny`，不调用确认回调。
- `cwd` 越界/path traversal 直接 `deny`。
- 保留 30 秒超时和输出截断。

### 任务 5：验证和安全复查

运行：

- `pnpm compile`
- `pnpm test`
- `pnpm lint`

安全复查重点：

- 拒绝消息不泄露 secret 内容。
- UI 确认参数裁剪长内容。
- 没有新增依赖。
- 没有改变 postMessage 协议常量。
- 没有 webview 直接执行工具。

## Change Summary

- 明确权限纯函数直接导出测试。
- 明确 secret 路径存在性也应从搜索和列文件结果中过滤。
- 明确待创建文件需要校验最近已存在父目录的真实路径。
- 明确 `ask` 授权只对当前工具调用生效，不做持久授权。

