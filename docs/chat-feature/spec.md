# Spec: mini-claude 对话功能

## Objective

在 mini-claude VS Code 扩展中实现 AI 对话功能。用户在侧边栏 chat panel 中与 DeepSeek 模型对话，agent 能读取工作区文件作为上下文，回复以流式方式逐 token 渲染，带打字动画。

**用户角色：** 安装 mini-claude 扩展的 VS Code 开发者（最终发布为 .vsix）。

**成功标准：**
- 用户在 VS Code 中打开 chat panel，看到完整的对话界面（消息列表 + 输入框）
- 输入消息并发送后，回复以流式逐 token 出现，有光标闪烁动画
- Agent 能读取当前工作区文件内容，并在对话中引用
- 同一会话内保持多轮对话记忆（重启 VS Code 后清空）
- 扩展打包为 .vsix 后，他人安装即可使用（只需配置 API Key）

## Tech Stack

| 层 | 技术 | 版本 |
|---|------|------|
| Extension Host | TypeScript, VS Code Extension API | ^1.93.0 |
| Agent 框架 | `@langchain/langgraph` | latest |
| LLM SDK | `openai` (兼容 DeepSeek API) | ^4.x |
| Webview UI | React 18 | ^18.x |
| 对话组件 | `@ant-design/x` | latest |
| UI 框架 | Ant Design 5 | ^5.x |
| 构建 | webpack 5 (双入口) | ^5.95.0 |
| 包管理 | pnpm | 10.20.0 |

## Commands

```bash
# 开发（watch 模式）
pnpm watch

# 生产构建
pnpm compile

# 类型检查
pnpm tsc --noEmit

# Lint
pnpm lint

# 打包 .vsix
pnpm package
```

## Project Structure

```
src/
├── extension.ts              # Extension 入口，激活 webview
├── agent/                    # Agent 层（Extension Host）
│   ├── agent.ts              # LangGraph agent 定义
│   ├── deepseek.ts           # DeepSeek API 客户端（流式）
│   └── context.ts            # 工作区文件读取
├── webview/                  # UI 层（打包注入 webview）
│   ├── index.tsx             # React 入口
│   ├── App.tsx               # 主应用组件
│   ├── components/
│   │   ├── ChatPanel.tsx     # 对话面板容器
│   │   ├── MessageList.tsx   # 消息列表（含流式渲染）
│   │   ├── MessageBubble.tsx # 单条消息气泡（含打字动画）
│   │   └── InputArea.tsx     # 输入区域
│   ├── hooks/
│   │   ├── useChat.ts        # 对话状态管理
│   │   └── useStreaming.ts   # 流式文本渲染 hook
│   └── styles/
│       └── chat.css          # 对话界面样式
├── shared/                   # 共享类型
│   └── protocol.ts           # postMessage 通信协议定义
└── types/
    └── vscode.d.ts           # 补充类型声明
```

## Communication Protocol (postMessage)

Extension Host ↔ Webview 通信协议：

```typescript
// Webview → Extension Host
interface UserMessage {
  type: 'user-message'
  text: string
}

// Extension Host → Webview (流式推送)
interface TokenDelta {
  type: 'token-delta'
  token: string          // 单个 token 文本
  messageId: string      // 属于哪条回复
}

interface MessageComplete {
  type: 'message-complete'
  messageId: string
  fullText: string       // 完整回复（用于最终确认）
}

interface AgentError {
  type: 'agent-error'
  message: string
}
```

## Agent Behavior

### LangGraph Agent 流程

```
用户消息 → [节点: 读取工作区文件作为上下文] → [节点: 构建 prompt] → [节点: 调用 DeepSeek API 流式] → 流式 token 输出
```

- **State:** `{ messages: Message[], workspaceContext: string }`
- **Graph:** 线性 DAG：`readContext → callLLM → stream`
- **流式传输:** Agent 通过 LangGraph 的 `.stream()` 方法，在每个 token 到达时通过 postMessage 发送到 webview
- **对话记忆:** 在 Agent state 中保留当前会话的所有消息（重启清空）
- **工作区上下文:** 每次用户发消息时，Agent 读取当前打开的文件列表和前 3 个文件的前 200 行内容，拼入 system prompt

### DeepSeek API 调用

- Endpoint: 可配置的 base URL（默认 DeepSeek 官方）
- Model: `deepseek-v4-pro`
- Streaming: SSE，`stream: true`
- 超时: 60 秒
- 重试: 不重试（出错显示错误信息给用户）

## UI Behavior

### 界面布局

```
┌─────────────────────────────┐
│  mini-claude Chat       [−] │  ← 标题栏
├─────────────────────────────┤
│                             │
│  [User]: 这段代码做什么的？  │  ← 用户消息气泡（右对齐，蓝色）
│                             │
│  [Agent]: 这段代码是...    ▐ │  ← Agent 回复气泡（左对齐，流式渲染中）
│                             │
│                             │
├─────────────────────────────┤
│  [输入框______________] [→] │  ← 输入区域
└─────────────────────────────┘
```

### 流式渲染行为

1. 用户发送消息后，立即显示用户消息气泡
2. Agent 回复气泡出现（空），光标 `▐` 闪烁
3. 每个 token 到达后，追加到气泡文本末尾，光标跟随
4. 气泡自动滚动到可见区域
5. 回复完成后，光标消失，气泡进入完成态
6. 如果出错，在气泡中显示错误提示（红色）

### 动画

- Token 追加：字符逐个出现（由流式推送自然驱动）
- 光标闪烁：CSS `@keyframes blink`，1s 周期
- 消息出现：`opacity` + `translateY` 过渡，300ms
- 自动滚动：`scroll-behavior: smooth`

## Code Style

遵循项目已有的 TypeScript + VS Code Extension 规范：

- Extension 代码：CommonJS 模块，`vscode` 作为 webpack external
- Webview React 代码：JSX/TSX，函数组件 + hooks
- 类型：postMessage 协议必须类型化（shared/protocol.ts）
- 无 `any`：所有接口明确类型
- Immutability：React state 更新使用不可变模式

## Testing Strategy

| 层级 | 框架 | 覆盖内容 |
|------|------|----------|
| 单元测试 | Mocha + Chai | Agent 逻辑、协议解析、状态管理 |
| 集成测试 | @vscode/test-electron | Extension 激活、webview 加载 |
| E2E | 暂不引入（后续迭代） | — |

覆盖率目标：≥ 80%（核心 agent 和 protocol 模块）。

## Boundaries

- **Always:** 构建前运行 `tsc --noEmit`；遵循已有的 TypeScript 规范；postMessage 类型安全
- **Ask first:** 新增 npm 依赖；修改 webpack 配置；改变 postMessage 协议
- **Never:** 硬编码 API Key 或 secret；在 webview 中直接调用 DeepSeek API（必须通过 extension host 代理）；在 webview 中使用 `vscode` API（webview 没有权限）

## Success Criteria

- [ ] 用户在 VS Code 中打开 chat panel，看到完整的对话界面（消息列表 + 输入框）
- [ ] 输入消息并发送后，extension host 调用 DeepSeek API 并流式返回
- [ ] Webview 中 Agent 回复逐 token 出现，带光标闪烁动画
- [ ] Agent 能读取工作区文件并在 prompt 中引用（通过对话可验证）
- [ ] 多轮对话在同一会话内保持上下文记忆
- [ ] API Key 未配置时，界面显示配置提示
- [ ] API 错误时，界面显示友好错误信息（不崩溃）
- [ ] `pnpm compile` 构建成功，产出可用的 .vsix 包

## Open Questions

暂无——所有关键决策已在 Interview 阶段确认。
