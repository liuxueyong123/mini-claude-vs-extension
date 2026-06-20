# Spec: mini-claude 工具调用（Tool Calling）

## 意图回顾

为 mini-claude agent 添加工具调用能力，让 AI 能主动读取文件、搜索代码、列出目录、写文件、执行命令。读类工具自主执行免确认，写类工具需用户确认。UI 以折叠卡片形式展示。

## 第一版工具

### 读类工具（免确认，AI 自主执行）

| 工具 | 参数 | 行为 |
|------|------|------|
| `read_file` | `filePath: string, offset?: number, limit?: number` | 读取工作区文件内容并添加 1-based 行号；`offset` 为 0-based 行偏移，`limit` 不传时读取剩余全部行 |
| `grep` | `contentPattern: string, fileGlob?: string, searchPath?: string, maxResults?: number` | 搜索文件内容；`fileGlob` 用于限制搜索的文件范围 |
| `glob` | `fileGlob?: string, searchPath?: string, maxResults?: number` | 按文件 glob 过滤列出文件 |
| `list_directory` | `path?: string` | 列出目录内容（文件/子目录），默认工作区根目录 |

### 写类工具（需用户确认后执行）

| 工具 | 参数 | 行为 |
|------|------|------|
| `write_file` | `path: string, content: string` | 创建或覆盖文件 |
| `execute_command` | `command: string, cwd?: string` | 在工作区根目录执行 shell 命令，返回 stdout/stderr |

## 安全模型

### 路径安全
- 所有文件路径必须限定在工作区目录内
- 拒绝 `..`、绝对路径（非工作区前缀）、符号链接逃逸
- 复用 `src/agent/context.ts` 已有的路径校验逻辑

### 确认机制
- **读类工具**：AI 发起 → Extension Host 直接执行 → 结果返回 AI → 继续对话
- **写类工具**：AI 发起 → Extension Host 推送到 Webview → 用户点击确认/拒绝 → Extension Host 执行（或跳过）→ 结果返回 AI

### 命令执行安全
- `execute_command` 维护拒绝列表：`rm -rf /`、`sudo`、`chmod 777` 等危险模式
- 命令执行超时 30 秒
- 结果超过 8000 字符截断

## LangGraph Agent 变更

### 当前结构（纯文本）
```
__start__ → chat → __end__
```

### 变更后（工具调用循环）
```
__start__ → agent → [有 tool_calls?] ──是──→ tools → agent
                     └─否──→ __end__
```

- `agent` 节点：LLM 推理 + 决定是否调用工具
- `tools` 节点：执行工具调用，将 ToolMessage 返回给 agent
- 循环直到 LLM 不再发起 tool_calls，然后结束

## Protocol 新增消息类型

### Extension Host → Webview

```typescript
// 工具调用开始（UI 展示折叠卡片）
interface ToolCallStartEvent {
  type: 'tool-call-start';
  toolCallId: string;
  toolName: string;
  args: Record<string, string>;
}

// 工具调用结果（UI 更新卡片为完成状态）
interface ToolCallResultEvent {
  type: 'tool-call-result';
  toolCallId: string;
  toolName: string;
  result: string;      // 摘要（截断后）
  success: boolean;
}

// 请求用户确认写操作
interface ToolCallConfirmEvent {
  type: 'tool-call-confirm';
  toolCallId: string;
  toolName: string;
  args: Record<string, string>;
  message: string;     // 例如 "要写入 /src/foo.ts 吗？"
}
```

### Webview → Extension Host

```typescript
// 用户对写操作的确认
interface ToolCallConfirmCommand {
  type: 'tool-call-confirm';
  toolCallId: string;
  approved: boolean;
}
```

## UI 展示

### 折叠卡片规格
- 紧贴 AI 气泡下方，缩进 8px
- 默认折叠，显示：图标 + 工具名 + 目标摘要（如 `read_file → src/agent.ts`）
- 展开后显示：参数详情 + 执行结果（成功/失败状态）
- 写类工具折叠卡片内嵌"确认/拒绝"按钮
- 执行中用 spinner 动画表示进行中

## Webview 消息状态扩展

UIMessage 类型新增可选字段：
```typescript
interface UIMessage {
  // ...existing fields
  toolCalls?: ToolCallUI[];  // 关联的工具调用记录
}

interface ToolCallUI {
  toolCallId: string;
  toolName: string;
  args: Record<string, string>;
  result?: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'awaiting_confirm';
}
```

## 成功标准

- [ ] AI 能主动调用 `read_file` 读取代码回答用户问题
- [ ] AI 能一次对话中多次调用工具（如先 list 再 read）
- [ ] `grep` 能按 `fileGlob` 限定文件范围并快速返回内容匹配行
- [ ] `glob` 能按 `fileGlob` 快速过滤文件名/路径
- [ ] `write_file` 弹出确认卡片，用户确认后写入
- [ ] `execute_command` 弹出确认卡片，执行后显示结果
- [ ] 工具调用卡片可折叠/展开
- [ ] 路径逃逸被正确拒绝
- [ ] 危险命令被拒绝
- [ ] 构建通过、类型检查通过

## Boundaries

**Always：**
- 路径必须限定在工作区内
- 工具结果完整返回给 LLM 用于后续推理
- 新增协议类型同步更新 protocol.ts、extension.ts、App.tsx
- 读类工具免确认，写类工具需确认

**Never：**
- 不在 webview 中执行工具（Extension Host 执行）
- 不绕过路径安全校验
- 不暴露系统文件（/etc/passwd 等）
- 不在本次加入工具市场/插件机制
- 不在本次加入 git 相关工具
