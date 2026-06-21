# Spec: LangGraph HITL 权限审核

## 意图回顾

把当前工具内部的 `onConfirm`/Promise 审核机制，迁移为 LangGraph 官方 human-in-the-loop 模式。权限中间件仍负责 `allow | ask | deny` 决策；graph 在工具执行前统一审核，`ask` 时通过 `interrupt()` 暂停，用户批准/拒绝后用 `Command({ resume })` 恢复。

## Objective

构建一个 graph 级权限审核流程，让所有 tool call 在执行前统一经过权限审核节点。目标是消除工具内部确认逻辑，避免每个工具重复处理 `ask`，并让审核成为 LangGraph 状态机的一等步骤。

## Tech Stack

- TypeScript
- `@langchain/langgraph`
- `interrupt()` / `Command({ resume })`
- 现有 `MemorySaver` checkpointer
- 现有 VS Code extension/webview `postMessage` 确认 UI
- 现有权限中间件 `src/agent/permissions.ts`

## Behavior

当 LLM 生成 tool calls 后，graph 不再直接进入 `ToolNode`。流程变为：

```text
START -> agent -> permission_review -> tools -> agent -> END
```

无 tool call 时：

```text
START -> agent -> END
```

`permission_review` 行为：

- 对每个待执行 tool call 调用权限中间件。
- `allow`：继续执行该 tool call。
- `deny`：不执行工具，生成对应 `ToolMessage`，内容为稳定拒绝消息，例如 `Permission denied: secret path.`
- `ask`：调用 `interrupt()` 暂停 graph，把待确认 tool call、工具名、裁剪后的参数、风险原因发给 extension/webview。
- 用户批准后：恢复 graph，把该 tool call 记为可执行，并继续审核同一批 tool calls 中的后续项。
- 用户拒绝后：恢复 graph，不执行该工具，生成 `ToolMessage`：`User rejected this operation.`，并继续审核后续项。
- 同一批 tool calls 全部审核完成后，才进入 `ToolNode` 一次性执行所有 `allow` 和已批准的 `ask` 工具。

## Review Scope

本轮只支持：

- 批准
- 拒绝

本轮不支持：

- 修改 tool args
- 给模型反馈让它重试
- 多次确认记忆或持久授权

## Tool Responsibilities

工具函数只负责实际执行：

- `read_file` 只读文件并格式化结果。
- `write_file` 只写文件。
- `edit_file` 只编辑文件。
- `glob`/`grep`/`list_files` 只搜索/列文件。
- `execute_command` 只执行命令。

工具内部不得：

- 调用 `onConfirm`
- 等待用户确认
- 自行决定 `ask`
- 绕过权限中间件

## Permission Middleware Responsibilities

`src/agent/permissions.ts` 继续负责：

- 文件边界检测
- protected path 判断
- secret path 判断
- dangerous command 判断
- `allow | ask | deny` 决策
- 生成确认参数或拒绝原因

权限中间件不负责：

- 调用 `interrupt()`
- 操作 webview
- 保存用户确认状态
- 执行工具

## Extension/Webview Behavior

现有确认 UI 可以复用，但确认响应不再 resolve 工具内部 Promise，而是恢复 LangGraph：

- extension 收到 `interrupt` 事件后，向 webview 发送现有 `ToolCallConfirm` 事件。
- webview 用户点击批准/拒绝后，extension 使用 `Command({ resume: { approved: boolean } })` 恢复 graph。
- 同一次确认只对当前被暂停的 tool call 生效。

## Protocol

优先复用现有协议：

- `ExtensionEventType.ToolCallConfirm`
- `WebviewCommandType.ToolConfirmResponse`

只有在现有协议无法表达 `interrupt` 恢复所需数据时，才允许扩展协议。不得修改现有 event type 常量值。

## Streaming Behavior

HITL 暂停期间：

- agent 状态应保持 `thinking` 或明确的等待确认状态。
- UI 应继续显示工具确认卡片。
- 用户响应后，原 graph run 应能恢复并继续流式输出后续 token/tool result。
- 用户拒绝后，LLM 应收到拒绝 ToolMessage 并继续推理。

## Error Handling

- `deny` 必须返回稳定工具结果，不抛出未处理异常。
- 用户拒绝必须返回稳定工具结果，不执行工具。
- 确认超时应视为拒绝。
- resume 数据缺失或格式错误时，默认拒绝。
- graph 恢复失败时，extension 只向 UI 返回脱敏错误；完整错误写入 OutputChannel。

## Security Requirements

- `execute_command` 仍必须经过权限中间件。
- `execute_command` 的普通命令一律进入 `ask`；批准后 shell 仍可能访问工作区外资源，因此它不是文件级沙箱，只是显式人工授权边界。
- `ask` 不能在没有用户响应时自动放行。
- 任何工具不得通过保留旧 `onConfirm` 形成第二套审核路径。
- 确认 UI 参数必须裁剪长内容，避免把完整大文件或 secret 内容推给 UI。
- `deny` 和拒绝消息不得泄露 secret 内容或不必要的绝对系统路径。

## Testing Strategy

单元/集成测试至少覆盖：

- `allow` tool call 直接执行。
- `deny` tool call 不执行，返回 ToolMessage。
- `ask` tool call 触发 HITL 暂停。
- 多个 `ask` tool calls 会按顺序逐个暂停确认，并在全部确认后一起执行已批准工具。
- 批准后工具执行。
- 拒绝后工具不执行。
- 确认超时按拒绝处理。
- 工具内部不再调用确认回调。
- 现有权限中间件测试继续通过。
- 现有 tool 行为测试继续通过。

如 LangGraph interrupt 在 VS Code 集成测试中难以直接模拟，可将 `permission_review` 的决策/路由逻辑抽成纯函数测试，并对 ChatAgent 层做最小恢复流程测试。

## Boundaries

- Always：tool call 执行前必须经过 graph 级权限审核。
- Always：`ask` 必须由 HITL `interrupt()` 处理。
- Always：拒绝/deny 必须作为 ToolMessage 返回给 LLM。
- Ask first：新增/修改 webview 协议字段；新增用户可编辑参数能力；引入持久授权。
- Never：webview 执行工具；工具内部自行确认；无确认回调时自动放行；修改现有协议常量值；把 arbitrary bash 当作普通低风险工具。

## Success Criteria

- `ChatAgent` graph 包含权限审核节点，tool calls 不再直接进入 `ToolNode`。
- 工具内部确认回调删除或不再参与权限审核。
- `ask` 工具调用能暂停 graph，并在用户批准后恢复执行。
- 同一批多个 `ask` 工具调用能逐个确认，并在整批确认完成后再执行已批准工具。
- 用户拒绝时工具不执行，LLM 收到拒绝 ToolMessage。
- `deny` 工具调用不暂停、不执行，直接返回权限拒绝 ToolMessage。
- 权限/工具/HITL 相关测试通过。
- `pnpm compile`、`pnpm lint` 通过；若全量 `pnpm test` 仍受既有 compression 测试影响，需明确报告。

## Open Questions

无未决问题；本轮明确不做参数编辑、反馈重试、持久授权。
