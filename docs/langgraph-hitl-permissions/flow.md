# LangGraph HITL 权限审核流程说明

## 这套流程解决什么问题

权限审核现在不在每个工具内部做，而是在 LangGraph 的工具执行前统一做。

旧流程大致是：

```text
agent -> tools
```

工具自己决定：

- 是否允许执行
- 是否要弹确认
- 用户拒绝时返回什么

这会导致每个工具都要维护一套 `decideFilePermission`、`confirmPermission`、`onConfirm` 之类的逻辑。现在改成：

```text
agent -> permission_review -> tools -> agent
```

核心原则是：

- `permissions.ts` 只负责算出 `allow | ask | deny`。
- `permissionReview.ts` 负责把 tool call 统一审核成 allow、deny 或 pending approval。
- `agent.ts` 负责把 `ask` 转成 LangGraph `interrupt()`，并用 `Command({ resume })` 恢复。
- `tools.ts` 只负责执行工具，不再维护权限规则。
- `extension.ts` 只负责把确认请求转发给 webview，并把用户选择恢复回 graph。

## 关键文件职责

### `src/agent/permissions.ts`

这是权限规则层。

它不知道 LangGraph，也不知道 webview。它只接收路径、命令和操作类型，然后返回：

```ts
{ action: 'allow' }
{ action: 'ask', reason, confirmArgs }
{ action: 'deny', reason }
```

当前负责的规则包括：

- 文件是否在 workspace 内。
- 是否路径穿越。
- symlink 祖先是否逃出 workspace。
- 是否 secret path，例如 `.env`、`.ssh`、`.pem`。
- 是否 protected path，例如 `package.json`、`.vscode/`、`.codex/`。
- 命令是否危险，例如 `sudo`、`rm -rf /`。

### `src/agent/permissionReview.ts`

这是 graph 前置审核层。

输入是模型返回的一组 tool calls，输出是三类结果：

```ts
{
  allowedToolCalls: ReviewToolCall[];
  deniedMessages: ToolMessage[];
  pendingApprovals: PendingToolApproval[];
}
```

它会按顺序逐个审核 tool call：

- `allow`：放入 `allowedToolCalls`，之后可以交给 `ToolNode` 执行。
- `deny`：生成一个 `ToolMessage`，告诉模型这个工具调用被拒绝，不执行工具。
- `ask`：生成一个 `PendingToolApproval`，用于 graph 逐个暂停确认。

它不直接执行工具，也不直接发 UI 消息。

### `src/agent/agent.ts`

这是 LangGraph 状态机层。

graph 现在是：

```text
START
  -> agent
  -> permission_review
  -> tools
  -> agent
  -> END
```

当 `agent` 节点返回 AIMessage 且包含 `tool_calls` 时，下一步进入 `permission_review`，而不是直接进入 `tools`。

`permission_review` 的处理方式：

- 没有 tool call：回到 `agent`。
- 全部是 `deny`：把拒绝 `ToolMessage` 写入 messages，回到 `agent`。
- 有可执行 tool call：复制最后一个 AIMessage，进入 `tools`。
- 遇到 `ask`：调用 `interrupt(pendingApproval)` 暂停 graph；resume 后继续审核同一批 tool calls 中的下一个。

用户响应后，extension 会调用：

```ts
resumeToolConfirm({ approved: true | false })
```

内部等价于：

```ts
graph.streamEvents(new Command({ resume }), sameThreadConfig)
```

如果用户批准：

- 把批准的 tool call 加回可执行列表。
- 继续审核后续 tool calls。

如果用户拒绝、超时或 resume 数据异常：

- 不执行该工具。
- 生成 `User rejected this operation.` 的 `ToolMessage`。
- 继续审核后续 tool calls。

同一批 tool calls 全部审核完成后：

- 如果至少有一个允许或已批准的 tool call，才进入 `tools` 节点一次性执行这些工具。
- 如果没有任何可执行 tool call，只把 deny/reject 的 `ToolMessage` 返回给 `agent`。

### `src/agent/tools.ts`

这是纯工具执行层。

工具现在只做自己的动作：

- `read_file` 读文件。
- `write_file` 写文件。
- `edit_file` 修改文件。
- `glob`、`grep`、`list_files` 搜索文件。
- `execute_command` 执行命令。

工具内部不再做：

- `onConfirm`
- `confirmPermission`
- `decideFilePermission`
- `decideCommandPermission`
- secret/protected/path traversal 分类

这意味着 `createTools()` 不是安全入口。安全入口是 `ChatAgent` graph 里的 `permission_review` 节点。

### `src/extension.ts`

这是 VS Code Extension Host 转发层。

它做两件事：

1. 普通用户消息：

```text
webview UserMessage
  -> extension handleMessage
  -> ChatAgent.streamResponse(text)
  -> forwardAgentEvents(...)
```

2. 工具确认响应：

```text
webview ToolConfirmResponse
  -> extension handleMessage
  -> ChatAgent.resumeToolConfirm({ approved })
  -> forwardAgentEvents(...)
```

当 agent stream 里出现 `tool-confirm` event 时，extension 会发送已有协议：

```ts
ExtensionEventType.ToolCallConfirm
```

并设置 60 秒 timeout。timeout 会自动走：

```ts
resumeToolConfirm({ approved: false })
```

也就是默认拒绝。

### `src/webview/*`

webview 只显示确认 UI、工具执行状态和发送用户选择。

它不会执行工具，也不会读写文件。确认按钮只发：

```ts
WebviewCommandType.ToolConfirmResponse
```

UI 层现在把权限确认和工具执行拆成两个不同 block：

```ts
PermissionConfirmBlock {
  type: 'permission-confirm';
  status: 'awaiting_confirm' | 'approved' | 'denied';
}

ToolCallBlock {
  type: 'tool-call';
  status: 'pending' | 'running' | 'done' | 'error';
}
```

也就是说：

- `ToolCallConfirm` 事件只创建或更新 `permission-confirm` 块。
- 用户点击 Allow/Deny 后，只把这个权限块更新为 `approved` 或 `denied`。
- 真正工具开始执行时，后端会发送 `ToolCallStart`，前端再创建单独的 `tool-call` 块。
- 工具结束时，`ToolCallResult` 更新对应的 `tool-call` 块。

这样 UI 上能清楚区分“权限审核”和“工具执行”，不会把等待授权状态混在工具调用状态里。

## 一次普通 allow 工具调用的流程

例如模型想读 `src/agent/agent.ts`：

```text
1. 用户发消息
2. agent 节点调用模型
3. 模型返回 read_file tool call
4. permission_review 调用 decideFilePermission(read)
5. 结果是 allow
6. permission_review 复制 AIMessage，只保留允许的 tool call
7. tools 节点执行 read_file
8. tools 生成 ToolMessage
9. agent 节点再次调用模型
10. 模型基于工具结果回复用户
```

用户不会看到确认卡片，因为没有 `ask`。

## 一次 deny 工具调用的流程

例如模型想读 `.env`：

```text
1. 模型返回 read_file({ filePath: ".env" })
2. permission_review 调用 decideFilePermission(read)
3. 结果是 deny，reason = "secret path"
4. permission_review 生成 ToolMessage:
   "Permission denied: secret path."
5. 不进入 tools 节点执行该工具
6. 回到 agent
7. 模型收到拒绝结果后继续回复
```

这里没有 `interrupt()`，也不会弹确认，因为 `deny` 是硬拒绝。

## 一次 ask 工具调用的流程

例如模型想写 `package.json`：

```text
1. 模型返回 write_file({ filePath: "package.json", content: "..." })
2. permission_review 调用 decideFilePermission(write)
3. 结果是 ask，reason = "protected path"
4. permission_review 调用 interrupt(pendingApproval)
5. streamGraphEvents 检测到 interrupt
6. ChatAgent 产出 tool-confirm stream event
7. extension 转发 ToolCallConfirm 给 webview
8. webview 创建 `permission-confirm` 块并显示确认 UI
9. 用户点击批准或拒绝
10. webview 发送 ToolConfirmResponse
11. extension 调用 resumeToolConfirm({ approved })
12. ChatAgent 用 Command({ resume }) 恢复 graph
```

如果批准：

```text
13. permission_review 把该 tool call 放入可执行列表
14. webview 把对应 `permission-confirm` 块标记为 `approved`
15. permission_review 继续审核后续 tool calls
16. 如果没有更多 ask，tools 节点执行已批准的工具
17. webview 收到 `ToolCallStart` 后创建单独的 `tool-call` 执行块
18. agent 基于工具结果继续回复
```

如果拒绝：

```text
13. permission_review 生成 ToolMessage:
    "User rejected this operation."
14. webview 把对应 `permission-confirm` 块标记为 `denied`
15. 不执行 write_file
16. permission_review 继续审核后续 tool calls
17. 如果没有可执行工具，agent 基于拒绝结果继续回复
```

## 一次返回多个 tool calls 时怎么处理

当前实现是顺序确认，最后批量执行。

`reviewToolCalls()` 会从第一个 tool call 开始扫描：

```text
for each toolCall:
  allow -> 先记下来
  deny  -> 生成拒绝 ToolMessage，继续扫描
  ask   -> 记录为 pending approval
```

`ChatAgent.reviewPermissions()` 会按原始 tool call 顺序处理同一批调用。每遇到一个 `ask`，就暂停一次等待用户确认；用户响应后，继续审核后面的 tool calls。直到这一批 tool calls 全部审核完，才进入 `tools` 节点一次性执行所有允许/批准的工具。

### 情况 1：前面是 allow，后面有多个 ask

模型一次返回：

```text
1. read_file("src/agent/agent.ts")      -> allow
2. write_file("package.json")          -> ask
3. execute_command("pnpm test")        -> ask
```

当前处理：

```text
1. read_file 被暂存为 allowedToolCalls
2. write_file 触发 interrupt
3. 用户响应 write_file 后，继续审核 execute_command
4. execute_command 再触发 interrupt
5. 用户响应 execute_command 后，整批审核完成
```

如果用户批准 `write_file` 和 `execute_command`：

```text
ToolNode 一次性执行：
- read_file
- write_file
- execute_command
```

如果用户批准 `write_file`，但拒绝 `execute_command`：

```text
ToolNode 一次性执行：
- read_file
- write_file

同时 agent 会收到 execute_command 的拒绝 ToolMessage：
- "User rejected this operation."
```

### 情况 2：前面是 deny，后面有多个 ask

模型一次返回：

```text
1. read_file(".env")                   -> deny
2. write_file("package.json")          -> ask
3. execute_command("pnpm test")        -> ask
```

当前处理：

```text
1. read_file 生成 Permission denied ToolMessage
2. write_file 触发 interrupt
3. 用户响应 write_file 后，继续审核 execute_command
4. execute_command 再触发 interrupt
5. 用户响应 execute_command 后，整批审核完成
```

如果用户批准 `write_file` 和 `execute_command`，恢复后 graph 会提交：

```text
- read_file 的拒绝 ToolMessage
- write_file 的实际执行结果
- execute_command 的实际执行结果
```

然后回到模型。

### 情况 3：第一个就是 ask，后面还有 ask

模型一次返回：

```text
1. execute_command("pnpm test")        -> ask
2. write_file("package.json")          -> ask
```

当前处理：

```text
1. execute_command 触发 interrupt
2. 用户响应 execute_command 后，继续审核 write_file
3. write_file 再触发 interrupt
4. 用户响应 write_file 后，整批审核完成
```

两个都批准时，最后才一次性执行 `execute_command` 和 `write_file`。如果其中一个被拒绝，只执行被批准的那个，并把被拒绝的那个作为 `ToolMessage` 返回给模型。

### 为什么是逐个确认、最后一起执行

当前协议是：

```ts
ToolCallConfirm {
  toolCallId,
  toolName,
  args,
  message
}

ToolConfirmResponse {
  toolCallId,
  approved
}
```

它天然表达的是“一张确认卡片对应一个 tool call”。所以确认仍然逐个发生：

```text
ask #1 -> resume -> ask #2 -> resume -> ask #3
```

但工具执行不是每确认一个就立刻执行，而是等这一批 tool calls 审核完：

```text
ask #1 -> resume -> ask #2 -> resume -> ask #3 -> resume -> tools 一次性执行所有已批准工具
```

这个实现不需要扩展 webview 协议，也不需要一次展示多张确认卡片。LangGraph 会在同一个 `permission_review` 节点内按顺序多次 `interrupt()`；每次 resume 后从节点逻辑继续推进，直到没有更多待确认项。

## bash 绕过受保护文件的问题

`execute_command` 是特殊情况。

文件工具可以在 `permission_review` 里按路径精确判断：

- 读 `.env`：deny
- 写 `package.json`：ask
- 写普通文件：allow

但 shell 命令是通用执行能力。即使命令本身看起来普通，例如：

```bash
node -e "require('fs').readFileSync('/etc/passwd')"
```

它也可能在运行时访问 workspace 外文件。应用层很难从字符串里可靠证明命令不会做这类事。

因此当前策略是：

- 明显危险命令：`deny`
- 普通命令：`ask`
- 用户批准后执行

这不是文件级 sandbox。它是人工授权边界。真正要防止 shell 访问 workspace 外资源，需要依赖运行时沙箱、容器、OS 权限或 VS Code/extension host 的更强隔离能力。

## 当前安全边界

安全边界是：

```text
ChatAgent graph permission_review node
```

不是：

```text
tools.ts
createTools()
webview
```

因此，未来新增工具时必须做两件事：

1. 在 `tools.ts` 新增实际执行逻辑。
2. 在 `permissionReview.ts` 的 `decideToolPermission()` 里定义这个工具如何映射到权限规则。

如果只新增工具执行逻辑，却不更新 `permissionReview.ts`，默认分支会 `allow`，这可能变成权限漏洞。

## 读代码时的推荐顺序

建议按这个顺序看：

1. `src/agent/permissions.ts`
2. `src/agent/permissionReview.ts`
3. `src/agent/agent.ts` 里的 graph 构造和 `reviewPermissions()`
4. `src/agent/agent.ts` 里的 `resumeToolConfirm()` 和 `streamGraphEvents()`
5. `src/extension.ts` 里的 `forwardAgentEvents()` 和 `postToolConfirm()`
6. `src/webview/types.ts` 里的 `PermissionConfirmBlock` 和 `ToolCallBlock`
7. `src/webview/hooks/useAgentEvents.ts` 里的 `ToolCallConfirm` / `ToolCallStart` 处理
8. `src/webview/App.tsx` 里的 `handleToolConfirm()`
9. `src/agent/tools.ts`

这样看会更容易理解：先看规则，再看审核，再看 graph 暂停/恢复，最后看 UI 和工具执行。
