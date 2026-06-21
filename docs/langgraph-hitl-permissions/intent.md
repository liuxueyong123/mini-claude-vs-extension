# Intent: LangGraph HITL 权限审核

## 核心目标

把当前 tool 内部的手写 `onConfirm`/Promise 审核机制，迁移为 LangGraph 官方 human-in-the-loop 模式，用 `interrupt()` 暂停 graph，用 `Command({ resume })` 恢复执行。

## 用户场景

当权限中间件返回 `ask` 时，graph 在工具执行前统一暂停，把 tool call 和风险信息发给 webview；用户批准后执行工具，拒绝后返回拒绝结果给 LLM。

## 审核范围

本轮只支持“批准/拒绝”，不支持修改 tool args 或给模型反馈重试。

## 架构边界

- 权限中间件继续负责 `allow | ask | deny` 决策。
- graph 新增 `permission_review_node` 负责 HITL 暂停/恢复。
- 工具内部不再做确认，不再依赖 `ToolConfirmFn`。

## 约束

- 继续复用现有 webview 确认 UI/协议。
- 不改变 tool 的实际执行语义。
- 不把工具执行移到 webview。
- `execute_command` 仍必须作为高风险工具经权限中间件审核。

## 非目标

- 不做参数编辑 UI。
- 不做持久授权。
- 不解决所有 bash 沙箱问题。
- 不做 commit/push/发布。
