# Plan: LangGraph HITL 权限审核

## Raw Plan 草案

**目标**：把权限审核从工具内部 `ToolConfirmFn`/Promise 回调迁移到 LangGraph graph 级 human-in-the-loop，`ask` 时通过 `interrupt()` 暂停，用户响应后通过 `Command({ resume })` 恢复。

**架构决策**

- 在 `src/agent/agent.ts` 中新增 `permission_review` graph node，放在 `agent` 和 `tools` 之间。
- `permission_review` 统一调用 `permissions.ts` 决策：
  - `allow`：允许 tool call 继续进入工具执行。
  - `deny`：生成 `ToolMessage`，不执行工具。
  - `ask`：调用 `interrupt()`，等待用户批准/拒绝。
- 删除 `ChatAgent` 构造函数中的 `ToolConfirmCallback` 路径；工具层不再知道 webview。
- `extension.ts` 保留现有 `ToolCallConfirm`/`ToolConfirmResponse` 协议，但从“resolve Promise”改为“驱动 ChatAgent resume”。
- `tools.ts` 中保留权限解析 helper 用于安全执行，但不再触发确认；`ask` 在工具执行前就已被审核节点处理。

## Grill Q&A

**Q1:** 多个 tool calls 同时出现时，HITL 审核应一次性展示全部，还是按顺序一个一个暂停确认？

**推荐答案：**按顺序逐个确认，但整批确认完成后再一起执行已批准工具。它最贴近当前协议的 `toolCallId + approved` 模型，避免一次批准混入多个不同风险工具，同时满足同一批 tool calls 的执行原子性。

**用户确认：**好。

**Q2:** 用户批准/拒绝后，是否允许 `ChatAgent.resumeToolConfirm(...)` 返回一个新的 async event stream，由 `extension.ts` 继续像普通 `streamResponse` 一样转发？

**推荐答案：**允许。LangGraph resume 本质上是一次新的 `graph.streamEvents(new Command({ resume }), sameThreadConfig)`；把它建模成新的 stream 最符合当前 extension 的转发结构，也避免让旧的 async generator 在 UI 等待期间长期悬挂。

**用户确认：**好。

**Q3:** 工具内部删除确认后，是否仍保留 `deny` 类硬安全检查，比如 secret/path traversal/outside workspace，防止测试或未来代码直接调用工具绕过 graph？

**推荐答案：**保留。

**用户修正：**`deny` 操作也放在 `permissionReview` node。如果在那一层能处理，工具内部就不用维护这种信息。

**决策：**`permission_review_node` 是唯一权限判断层，统一处理 `allow | ask | deny`。工具层不再维护 secret/protected/path traversal 等权限分类信息；工具不能被当作可直接暴露的安全 API。

**Q4:** 既然工具层不再维护 `deny` 权限信息，是否要把 `createTools` 降级为内部实现细节，不再从 `extension.ts` 导出给测试/外部直接使用？

**推荐答案：**是。否则外部测试或未来代码可能误以为 `createTools()` 直接调用仍是安全入口。测试应改测 `permission_review_node + graph tool execution` 的组合，少量工具执行测试只验证格式化/执行行为，不验证权限。

**用户确认：**好。

## Final Plan

### 架构

```text
START -> agent -> permission_review -> tools -> agent -> END
```

- `permissions.ts`：保留统一权限决策函数。
- `permissionReview.ts`：新增 graph 审核逻辑，调用权限中间件并产出 allow/deny/ask 路由结果。
- `agent.ts`：新增 `permission_review` node，使用 `interrupt()` 暂停，使用 `Command({ resume })` 恢复。
- `tools.ts`：只负责实际工具执行，不再知道权限规则或确认机制。
- `extension.ts`：确认响应不再 resolve Promise，而是调用 `ChatAgent.resumeToolConfirm(...)` 并转发恢复后的 stream events。

### 任务 1：建立 permission review 模块

- 新增 `src/agent/permissionReview.ts`
- 新增 `test/suite/permissionReview.test.js`
- 修改 `test/suite/index.js`
- 验收：
  - `allow` 返回可执行 tool call。
  - `deny` 生成 `ToolMessage`，不执行工具。
  - `ask` 返回待确认请求，包含 `toolCallId/toolName/args/reason`。
  - 多 tool calls 收集全部待确认请求。
  - 参数裁剪，避免大内容进入 UI。

### 任务 2：改造 ChatAgent graph

- 修改 `src/agent/agent.ts`
- 引入 `interrupt`、`Command`、`ToolMessage`。
- graph 从 `agent -> tools` 改为 `agent -> permission_review -> tools`。
- `permission_review`：
  - `deny`：插入拒绝 ToolMessage，回到 `agent`。
  - `ask`：`interrupt()` 暂停。
  - 用户批准：记录为可执行，继续审核后续 tool calls。
  - 用户拒绝：插入 `User rejected this operation.` ToolMessage，继续审核后续 tool calls。
  - 整批审核完成后：一次性进入 `tools` 执行所有已批准工具。
- 验收：
  - tool call 不再直接进入 `ToolNode`。
  - ask 能暂停 graph。
  - deny 不执行工具。

### 任务 3：迁移 extension resume 流程

- 修改 `src/extension.ts`
- 新增/暴露 `ChatAgent.resumeToolConfirm({ approved })`
- `ToolConfirmResponse` 后不再 resolve pending Promise，而是启动新的 resume stream 并沿用现有 event 转发逻辑。
- 超时默认调用 resume `{ approved: false }`。
- 验收：
  - 现有协议常量不变。
  - 用户批准后恢复执行。
  - 用户拒绝后工具不执行。

### 任务 4：清理工具层权限逻辑

- 修改 `src/agent/tools.ts`
- 删除 `ToolConfirmFn`、`confirmPermission`、工具内 `decideFilePermission/decideCommandPermission/isSecretPath`。
- 工具只做执行和格式化。
- `createTools` 不再从 `extension.ts` 作为权限安全入口导出。
- 验收：
  - 工具测试只验证执行/格式化，不再验证权限。
  - 权限测试全部迁移到 `permissionReview`/`ChatAgent` 层。

### 任务 5：验证和安全复查

- 运行：
  - `pnpm compile`
  - `pnpm lint`
  - `pnpm test`
- 复查：
  - 所有 agent tool calls 必须经 `permission_review`。
  - `ask` 无用户响应不能放行。
  - `execute_command` 仍由权限中间件判定为高风险。
  - webview 不执行工具。
  - 不存在工具内部和 graph 两套审核机制并存。

## 风险

- 工具层不再是安全 API，直接调用 `createTools()` 不保证权限安全。
  - 缓解：停止从 extension bundle 导出 `createTools`；测试和文档明确安全边界在 graph。
- LangGraph `interrupt()` 的 stream event 形态需要实测。
  - 缓解：先实现最小 HITL 流程测试，再接入 UI 转发。
- 多工具调用恢复状态复杂。
  - 缓解：逐个确认，不扩展协议；确认全部完成后再进入一次 `ToolNode`。

## Change Summary

- 明确多 tool calls 逐个审核。
- 明确 resume 作为新的 async event stream 由 extension 转发。
- 明确 `permission_review_node` 是唯一权限判断层。
- 明确 `createTools` 不再作为权限安全入口公开。
