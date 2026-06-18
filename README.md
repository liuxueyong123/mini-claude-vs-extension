# mini-claude

VS Code 侧边栏 AI 编程助手，基于 DeepSeek V4 Pro，支持流式对话和工作区代码上下文感知。

## 架构总览

```
┌─ VS Code Extension Host（Node.js）────────────────────────────────┐
│                                                                    │
│  ┌─ ChatAgent（src/agent/agent.ts）────────────────────────────┐ │
│  │  LangGraph StateGraph                                         │ │
│  │    ├─ 状态：{ messages: BaseMessage[], workspaceContext }     │ │
│  │    └─ 节点：chat → ChatOpenAI.invoke(messages)               │ │
│  │                                                               │ │
│  │  依赖：                                                       │ │
│  │    ├─ deepseek.ts  → ChatOpenAI 工厂（DeepSeek API）         │ │
│  │    └─ context.ts   → 按需读取 @filepath 工作区文件           │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                              │                                     │
│              streamEvents()  │  on_chat_model_stream               │
│                              ▼                                     │
│  ┌─ extension.ts ──────────────────────────────────────────────┐ │
│  │  postMessage 桥接：StreamEvent → ExtensionEvent              │ │
│  │    ├─ token          → token-delta（正式回复逐字）           │ │
│  │    ├─ reasoning      → reasoning-delta（思考过程）           │ │
│  │    ├─ complete       → message-complete（回复完成）          │ │
│  │    └─ status         → agent-status（思考中/空闲）           │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                              │                                     │
│                    postMessage 跨进程通信                            │
└──────────────────────┬─────────────────────────────────────────────┘
                       │
┌─ Webview（React，浏览器环境）──┴──────────────────────────────────┐
│                                                                      │
│  ┌─ App.tsx ─────────────────────────────────────────────────────┐ │
│  │  ConfigProvider（暗色主题）+ XProvider                         │ │
│  │  状态：UIMessage[] + isAgentThinking                           │ │
│  │  监听：window message 事件 → ExtensionEvent                    │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                              │                                       │
│  ┌─ ChatPanel ───────────────────────────────────────────────────┐ │
│  │  ├─ MessageList（flexbox 容器，自动滚动）                      │ │
│  │  │   └─ MessageBubble（头像 + 思考面板 + 气泡）               │ │
│  │  └─ InputArea（antd/X Sender 输入框）                         │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                                                                      │
│  主题：Codex 风格暗色（底色 #0a0e17，强调色 #3fb950）              │
└──────────────────────────────────────────────────────────────────────┘
```

## 目录结构

```
src/
├── extension.ts                   # VS Code 扩展激活入口、webview 面板创建、消息桥接
├── agent/                         # Agent 层 — 运行在 Extension Host 中（Node.js）
│   ├── agent.ts                   # ChatAgent：LangGraph StateGraph + streamEvents 流式调度
│   ├── deepseek.ts                # ChatOpenAI 工厂 → DeepSeek v4-pro API
│   └── context.ts                 # @filepath 解析器 + 工作区文件按需读取
├── shared/
│   └── protocol.ts                # postMessage 类型定义（Extension 端和 Webview 端共享）
├── webview/                       # UI 层 — webpack 打包后注入 webview（浏览器环境）
│   ├── index.html                 # HTML 模板（webpack HtmlWebpackPlugin 使用）
│   ├── index.tsx                  # React 入口
│   ├── App.tsx                    # 根组件：消息状态管理 + postMessage 事件监听
│   ├── components/
│   │   ├── ChatPanel.tsx          # 布局容器：消息列表 + 输入区域
│   │   ├── MessageList.tsx        # Flexbox 消息列表，自动滚到底部
│   │   ├── MessageBubble.tsx      # 头像 + 思考面板 + 对话气泡
│   │   └── InputArea.tsx          # antd/X Sender 输入框（内置发送按钮）
│   └── styles/
│       └── chat.css               # 暗色主题、气泡样式、动画
└── types/
    └── webview.d.ts               # acquireVsCodeApi() 类型声明
```

## 数据流

### 请求方向（用户 → Agent）

```
1. 用户在 InputArea 输入消息（antd/X Sender 组件）
2. Sender.onSubmit → App.handleSend(text)
3. App 通过 postMessage 发送 { type: 'user-message', text } 到 Extension Host
4. extension.ts handleMessage():
   a. 校验：非空、不超过 10000 字符
   b. 检查：API Key 已配置
   c. 调用 agent.streamResponse(text) → AsyncGenerator<StreamEvent>
```

### 流式响应方向（Agent → UI，逐 token 推送）

```
5. ChatAgent.streamResponse():
   a. parseFileReferences(text)  → 提取消息中的 @file.ts 模式
   b. contextReader(fileRefs)    → 读取工作区文件（如有引用）
   c. 构建系统 prompt + 对话历史
   d. graph.streamEvents({ messages }, { version: 'v2' })

6. 对每个 on_chat_model_stream 事件：
   ├── chunk.additional_kwargs.reasoning_content
   │   → yield { type: 'reasoning', token }
   │   → extension 向 webview 发送 'reasoning-delta'
   │   → App 追加到 UIMessage.reasoning
   │   → 思考面板显示（可折叠，加载圆点动画）
   │
   └── chunk.content
       → yield { type: 'token', token }
       → extension 向 webview 发送 'token-delta'
       → App 追加到 UIMessage.content
       → Bubble 渲染并显示流式光标 ▍

7. 流结束时：
   → yield { type: 'complete', messageId, fullText }
   → extension 发送 'message-complete'
   → App 设置 isStreaming = false，光标消失
   → Agent 原子化保存 HumanMessage + AIMessage 消息对
```

## Agent 层

### ChatAgent（`src/agent/agent.ts`）

- **状态管理**：LangGraph `StateGraph`，使用 `messages` reducer 追加消息
- **模型**：`ChatOpenAI` 配置指向 DeepSeek API（`deepseek-v4-pro`）
- **流式输出**：`graph.streamEvents()` 捕获 `on_chat_model_stream` 事件，逐 token yield
- **思考模式**：从 chunk 的 `additional_kwargs` 中提取 `reasoning_content`，与正式回复分开推送
- **代码上下文**：`ContextReader` 通过依赖注入传入（可测试），解析用户输入中的 `@file.ts` 引用
- **Token 预算**：粗略估算（字符数/2），将历史消息控制在约 8000 token 预算的 80% 以内
- **原子性**：用户消息仅在 API 调用成功后才持久化到对话历史

### DeepSeek 客户端（`src/agent/deepseek.ts`）

```typescript
new ChatOpenAI({
  model: 'deepseek-v4-pro',
  configuration: { baseURL: 'https://api.deepseek.com' },
  streaming: true,
  modelKwargs: {
    thinking: { type: 'enabled' },    // 启用 reasoning_content 返回
    reasoning_effort: 'high',         // 推理深度
  },
})
```

### 工作区上下文（`src/agent/context.ts`）

- **parseFileReferences(text)**：正则 `@([^\s]*[/.][^\s]+)` — 仅匹配类文件路径模式
- **readReferencedFiles(refs)**：调用 `vscode.workspace.findFiles`，通过 `Range` 读取前 200 行
- **安全防护**：拒绝 `..` 路径穿越、绝对路径、验证文件在工作区范围内
- **限制**：最多 10 个文件引用、单文件最大 100KB、单文件最多 200 行

## UI 层

### 组件树

```
App（ConfigProvider + XProvider）
└── ChatPanel
    ├── MessageList（flex 纵向排列，overflow-y: auto）
    │   └── MessageBubble[]（flex row / row-reverse）
    │       ├── 头像（28×28，圆角）
    │       ├── 思考面板（可折叠，条件渲染）
    │       │   ├── 折叠按钮（▾/▸ Thinking ···）
    │       │   └── 推理内容（pre-wrap 保留换行）
    │       └── Bubble（antd/X，placement start/end 控制气泡方向）
    └── InputArea
        └── Sender（antd/X，内置发送按钮）
```

### 主题配色

Codex 风格暗色调色板：

| Token | 色值 | 用途 |
|-------|------|------|
| `--bg-deep` | `#0a0e17` | 页面背景 |
| `--bg-surface` | `#131824` | 输入框背景 |
| `--bg-elevated` | `#1a2030` | AI 消息气泡 |
| `--text-primary` | `#e6edf3` | 正文文字 |
| `--text-secondary` | `#8b949e` | 标签、思考内容 |
| `--accent` | `#3fb950` | 发送按钮、光标、聚焦环 |
| `--user-blue` | `#388bfd` | 用户头像、用户气泡边框 |
| `--error` | `#f85149` | 错误气泡边框 |

### 动画

| 元素 | 动画 | 时长 |
|------|------|------|
| 消息入场 | `opacity` + `translateY(6px→0)` | 250ms ease-out |
| 流式光标 | `opacity` blink（step-end） | 1s 周期 |
| 思考圆点 | 依次 `opacity` 弹跳 | 1.4s 循环，0.2s 间隔 |
| 输入框聚焦 | `border-color` + `box-shadow` 光晕 | 150ms ease |

## 通信协议

所有消息类型定义在 `src/shared/protocol.ts`：

### Webview → Extension Host

```typescript
interface UserMessageCommand {
  type: 'user-message';
  text: string;
}
```

### Extension Host → Webview

```typescript
type ExtensionEvent =
  | TokenDeltaEvent       // { type: 'token-delta', messageId, token }
  | ReasoningDeltaEvent   // { type: 'reasoning-delta', messageId, token }
  | MessageCompleteEvent  // { type: 'message-complete', messageId, fullText }
  | AgentErrorEvent       // { type: 'agent-error', message }
  | AgentStatusEvent;     // { type: 'agent-status', status: 'thinking' | 'idle' }
```

## 安全措施

| 关注点 | 防护方式 |
|--------|----------|
| 路径穿越（`@../../etc/passwd`） | 拒绝 `..` 段和绝对路径；验证文件在工作区根目录内 |
| 大文件 DoS | 通过 `Range` 仅读取前 200 行，100KB 字节上限，最多 10 个文件引用 |
| API Key 泄露 | 存储在 VS Code 配置中；不记录到日志；错误信息在推送 UI 前脱敏 |
| CSP 策略 | `script-src` 限制为 `vscode.cspSource`（不使用 `'unsafe-inline'`） |
| 输入校验 | 最大 10000 字符，空消息检查，消息事件类型校验 |
| 错误信息泄露 | 完整错误记录到 OutputChannel，UI 仅显示通用提示 |
| 提示注入 | 文件内容用 `--- BEGIN/END FILE CONTENT ---` 标记包裹 |
| Source Map | 生产构建禁用 source map |

## 配置

在 VS Code `settings.json` 中设置：

```json
{
  "mini-claude.deepseekApiKey": "sk-...",
  "mini-claude.deepseekBaseURL": "https://api.deepseek.com"
}
```

- `deepseekApiKey` — **必填**。DeepSeek API 密钥
- `deepseekBaseURL` — 可选。自定义 API 地址（默认使用官方 API）

## 开发指南

### 环境要求

- Node.js >= 18
- pnpm >= 10
- VS Code >= 1.93.0

### 常用命令

```bash
pnpm install      # 安装依赖
pnpm compile      # 生产构建（extension + webview 双入口）
pnpm watch        # 开发 watch 模式
pnpm tsc --noEmit # TypeScript 类型检查
pnpm test         # 运行扩展测试（需要 VS Code 环境）
pnpm lint         # ESLint 检查
pnpm package      # 打包 .vsix 分发文件
```

### 构建产物

```
dist/
├── extension.js          # Extension 构建产物（Node.js，CommonJS）
└── webview/
    ├── bundle.js          # React 应用构建产物（浏览器环境）
    └── index.html         # HTML 模板
```

### 调试

在 VS Code 中按 `F5` 启动扩展开发宿主。打开对话面板的方式：

- 命令面板：`mini-claude: Open Chat`
- 编辑器工具栏图标：💬
- 编辑器右键菜单：`Chat with mini-claude`

### 使用 @filepath 引用代码

在消息中输入 `@` 后跟文件路径，即可将工作区文件作为上下文发送给 AI：

```
解释一下 @src/agent/agent.ts 这个文件做了什么
@src/webview/App.tsx 中的流式处理是怎么实现的？
```
