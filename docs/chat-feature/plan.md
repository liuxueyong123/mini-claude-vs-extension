# mini-claude 对话功能实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 mini-claude VS Code 扩展中实现流式 AI 对话功能

**Architecture:** Extension Host 运行 LangGraph ChatAgent（StateGraph + ChatOpenAI + streamEvents 逐 token 捕获），通过 postMessage 将流式 token（含 reasoning + content）推送到 Webview 中的 React + antd/X UI。webpack 双入口分别构建 extension 和 webview。

**Tech Stack:** TypeScript, VS Code Extension API, @langchain/langgraph, @langchain/openai (ChatOpenAI), DeepSeek v4-pro, React 18, @ant-design/x, webpack 5

**Grilling 审查通过（2026-06-18）：**
- 使用 LangGraph StateGraph + streamEvents 捕获逐 token
- ChatOpenAI 替代原始 OpenAI SDK（兼容 DeepSeek API）
- Thinking 模式双通道流式（reasoning + content），UI 折叠展示
- 工作区文件按需读取（解析用户消息中的 @filepath 引用）
- contextReader 依赖注入，agent 层可单测

## Global Constraints

- VS Code engine ^1.93.0
- TypeScript strict mode，函数组件 + hooks
- pnpm 包管理
- API Key 从 VS Code 配置 `mini-claude.deepseekApiKey` 读取
- .vsix 自包含分发，不可变数据模式
- 对话历史仅内存保存，重启清空
- 上下文按需读取（@filepath），非每条消息自动读取

---

## File Structure

```
src/
├── extension.ts              # Modify: 集成 agent + webview 消息桥接
├── agent/
│   ├── deepseek.ts           # Create: DeepSeek SSE 流式客户端
│   ├── context.ts            # Create: 工作区文件读取
│   └── agent.ts              # Create: ChatAgent（LangGraph 状态管理 + 流式调用）
├── webview/
│   ├── index.html            # Create: webpack HTML 模板
│   ├── index.tsx             # Create: React 入口
│   ├── App.tsx               # Create: 主应用，消息状态 + postMessage 监听
│   ├── components/
│   │   ├── ChatPanel.tsx     # Create: 对话面板布局
│   │   ├── MessageList.tsx   # Create: 消息列表（自动滚动）
│   │   ├── MessageBubble.tsx # Create: 消息气泡（流式光标动画）
│   │   └── InputArea.tsx     # Create: 输入区域（antd/X Sender）
│   └── styles/
│       └── chat.css          # Create: 样式 + 动画（CSS custom properties）
├── shared/
│   └── protocol.ts           # Create: postMessage 协议类型
└── types/
    └── webview.d.ts          # Create: webview 环境类型声明
```

---

### Task 1: 安装依赖 + 配置 webpack 双入口

**Files:**
- Modify: `package.json`
- Modify: `webpack.config.js`
- Modify: `tsconfig.json`

**Interfaces:**
- Produces: webpack 双入口构建能力（`dist/extension.js` + `dist/webview/bundle.js`）

- [ ] **Step 1: 安装运行时依赖**

```bash
pnpm add react react-dom @ant-design/x antd @ant-design/icons @langchain/langgraph @langchain/core @langchain/openai
```

- [ ] **Step 2: 安装构建/类型依赖**

```bash
pnpm add -D @types/react @types/react-dom css-loader style-loader html-webpack-plugin
```

- [ ] **Step 3: 更新 tsconfig.json 添加 JSX 支持**

```json
{
  "compilerOptions": {
    "module": "commonjs",
    "target": "ES2022",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "sourceMap": true,
    "declaration": false,
    "moduleResolution": "node",
    "resolveJsonModule": true,
    "jsx": "react-jsx"
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist", "test"]
}
```

- [ ] **Step 4: 更新 webpack.config.js 为双入口配置**

```javascript
const path = require('path');
const HtmlWebpackPlugin = require('html-webpack-plugin');

module.exports = (env, argv) => {
  const mode = argv.mode || 'production';
  const isDev = mode === 'development';

  return [
    // Entry 1: Extension (Node.js / CommonJS)
    {
      target: 'node',
      mode,
      entry: './src/extension.ts',
      output: {
        path: path.resolve(__dirname, 'dist'),
        filename: 'extension.js',
        libraryTarget: 'commonjs2',
        clean: true,
      },
      externals: {
        vscode: 'commonjs vscode',
      },
      resolve: { extensions: ['.ts', '.js'] },
      module: {
        rules: [{ test: /\.ts$/, exclude: /node_modules/, use: 'ts-loader' }],
      },
      devtool: isDev ? 'eval-source-map' : 'source-map',
      infrastructureLogging: { level: 'log' },
    },
    // Entry 2: Webview (React / Browser)
    {
      target: 'web',
      mode,
      entry: './src/webview/index.tsx',
      output: {
        path: path.resolve(__dirname, 'dist', 'webview'),
        filename: 'bundle.js',
        clean: true,
      },
      resolve: { extensions: ['.tsx', '.ts', '.js', '.jsx'] },
      module: {
        rules: [
          { test: /\.tsx?$/, exclude: /node_modules/, use: 'ts-loader' },
          { test: /\.css$/, use: ['style-loader', 'css-loader'] },
        ],
      },
      plugins: [
        new HtmlWebpackPlugin({
          template: './src/webview/index.html',
          filename: 'index.html',
          inject: true,
        }),
      ],
      devtool: isDev ? 'eval-source-map' : 'source-map',
      infrastructureLogging: { level: 'log' },
    },
  ];
};
```

- [ ] **Step 5: 验证构建**

```bash
pnpm compile
```

Expected: `dist/extension.js` 生成成功。webview 构建可能因入口文件不存在失败（后续 Task 创建后通过）。

---

### Task 2: 定义 postMessage 通信协议

**Files:**
- Create: `src/shared/protocol.ts`

**Interfaces:**
- Produces: `ChatMessage`, `UserMessageCommand`, `TokenDeltaEvent`, `ReasoningDeltaEvent`, `MessageCompleteEvent`, `AgentErrorEvent`, `AgentStatusEvent`, `generateId()`, `createUserMessage()`, `createAssistantMessage()`

- [ ] **Step 1: 编写协议文件**

```typescript
// src/shared/protocol.ts

export type MessageRole = 'user' | 'assistant';

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  timestamp: number;
}

// Webview → Extension Host
export interface UserMessageCommand {
  type: 'user-message';
  text: string;
}

export type WebviewCommand = UserMessageCommand;

// Extension Host → Webview
export interface TokenDeltaEvent {
  type: 'token-delta';
  messageId: string;
  token: string;
}

export interface ReasoningDeltaEvent {
  type: 'reasoning-delta';
  messageId: string;
  token: string;
}

export interface MessageCompleteEvent {
  type: 'message-complete';
  messageId: string;
  fullText: string;
}

export interface AgentErrorEvent {
  type: 'agent-error';
  message: string;
}

export interface AgentStatusEvent {
  type: 'agent-status';
  status: 'thinking' | 'idle';
}

export type ExtensionEvent =
  | TokenDeltaEvent
  | ReasoningDeltaEvent
  | MessageCompleteEvent
  | AgentErrorEvent
  | AgentStatusEvent;

export function generateId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createUserMessage(text: string): ChatMessage {
  return { id: generateId(), role: 'user', content: text, timestamp: Date.now() };
}

export function createAssistantMessage(text: string): ChatMessage {
  return { id: generateId(), role: 'assistant', content: text, timestamp: Date.now() };
}
```

- [ ] **Step 2: 验证类型检查**

```bash
pnpm tsc --noEmit
```

Expected: 无类型错误。

---

### Task 3: 实现 DeepSeek API 流式客户端

**Files:**
- Create: `src/agent/deepseek.ts`

**Interfaces:**
- Produces: `DeepSeekConfig`, `streamChat(config, messages): AsyncGenerator<string>`

- [ ] **Step 1: 编写流式客户端**

```typescript
// src/agent/deepseek.ts

import OpenAI from 'openai';

export interface DeepSeekConfig {
  apiKey: string;
  baseURL?: string;
  model?: string;
  maxTokens?: number;
  timeout?: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export async function* streamChat(
  config: DeepSeekConfig,
  messages: ChatMessage[],
): AsyncGenerator<string> {
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseURL || 'https://api.deepseek.com',
    timeout: config.timeout || 60000,
    maxRetries: 0,
  });

  const stream = await client.chat.completions.create({
    model: config.model || 'deepseek-v4-pro',
    messages,
    stream: true,
    max_tokens: config.maxTokens || 4096,
    temperature: 0.7,
  });

  for await (const chunk of stream) {
    const token = chunk.choices[0]?.delta?.content;
    if (token) {
      yield token;
    }
  }
}
```

- [ ] **Step 2: 验证编译**

```bash
pnpm tsc --noEmit
```

---

### Task 4: 实现工作区上下文读取

**Files:**
- Create: `src/agent/context.ts`

**Interfaces:**
- Produces: `getWorkspaceContext(): Promise<string>`

- [ ] **Step 1: 编写上下文读取**

```typescript
// src/agent/context.ts

import * as vscode from 'vscode';

const MAX_FILES = 3;
const MAX_LINES = 200;

export async function getWorkspaceContext(): Promise<string> {
  const files = await vscode.workspace.findFiles('*', '**/node_modules/**', MAX_FILES);
  if (files.length === 0) return '';

  const contexts: string[] = [];
  for (const file of files.slice(0, MAX_FILES)) {
    try {
      const document = await vscode.workspace.openTextDocument(file);
      const text = document.getText();
      const lines = text.split('\n');
      const preview = lines.slice(0, MAX_LINES).join('\n');
      const relativePath = vscode.workspace.asRelativePath(file);
      const truncated = lines.length > MAX_LINES
        ? `\n... (${lines.length - MAX_LINES} more lines)`
        : '';
      contexts.push(
        `### ${relativePath}\n\`\`\`${document.languageId}\n${preview}${truncated}\n\`\`\``,
      );
    } catch {
      continue;
    }
  }

  return contexts.length > 0 ? contexts.join('\n\n') : '';
}
```

- [ ] **Step 2: 验证编译**

```bash
pnpm tsc --noEmit
```

---

### Task 5: 实现 ChatAgent

**Files:**
- Create: `src/agent/agent.ts`

**Interfaces:**
- Consumes: `DeepSeekConfig` (deepseek.ts), `ChatMessage` (protocol.ts), `getWorkspaceContext` (context.ts), `streamChat` (deepseek.ts)
- Produces: `ChatAgent` class with `streamResponse(userText): AsyncGenerator<StreamEvent>`

- [ ] **Step 1: 编写 ChatAgent**

```typescript
// src/agent/agent.ts

import { streamChat, DeepSeekConfig } from './deepseek';
import { getWorkspaceContext } from './context';
import { ChatMessage, generateId } from '../shared/protocol';

export type StreamEvent =
  | { type: 'token'; token: string }
  | { type: 'complete'; messageId: string; fullText: string }
  | { type: 'status'; status: 'thinking' | 'idle' };

export class ChatAgent {
  private messages: ChatMessage[] = [];
  private config: DeepSeekConfig;

  constructor(config: DeepSeekConfig) {
    this.config = config;
  }

  async *streamResponse(userText: string): AsyncGenerator<StreamEvent> {
    const userMsg: ChatMessage = {
      id: generateId(), role: 'user', content: userText, timestamp: Date.now(),
    };
    this.messages.push(userMsg);

    yield { type: 'status', status: 'thinking' };

    let workspaceContext = '';
    try {
      workspaceContext = await getWorkspaceContext();
    } catch {
      // 上下文读取失败不阻塞对话
    }

    const systemPrompt = workspaceContext
      ? `You are a helpful AI coding assistant inside a VS Code extension. The user is working on a project. Here is relevant workspace context:\n\n${workspaceContext}\n\nUse this context to provide better answers. Reference file names and code when relevant.`
      : 'You are a helpful AI coding assistant inside a VS Code extension. Help the user with coding questions and tasks.';

    const apiMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt },
    ];

    const recentMessages = this.messages.slice(-20);
    for (const msg of recentMessages) {
      apiMessages.push({ role: msg.role as 'user' | 'assistant', content: msg.content });
    }

    let fullText = '';
    const assistantId = generateId();

    try {
      for await (const token of streamChat(this.config, apiMessages)) {
        fullText += token;
        yield { type: 'token', token };
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      yield { type: 'complete', messageId: assistantId, fullText: `Error: ${message}` };
      yield { type: 'status', status: 'idle' };
      return;
    }

    const assistantMsg: ChatMessage = {
      id: assistantId, role: 'assistant', content: fullText, timestamp: Date.now(),
    };
    this.messages.push(assistantMsg);

    yield { type: 'complete', messageId: assistantId, fullText };
    yield { type: 'status', status: 'idle' };
  }

  clear(): void { this.messages = []; }
  get messageCount(): number { return this.messages.length; }
}
```

- [ ] **Step 2: 验证编译**

```bash
pnpm tsc --noEmit
```

---

### Task 6: 更新 extension.ts 集成 agent 和 webview 通信

**Files:**
- Modify: `src/extension.ts`
- Modify: `package.json` (添加 configuration 贡献点)

**Interfaces:**
- Consumes: `ChatAgent`, `WebviewCommand`, `ExtensionEvent`
- Produces: 完整的 VS Code 扩展激活流程

- [ ] **Step 1: 重写 extension.ts**

```typescript
// src/extension.ts

import * as vscode from 'vscode';
import { ChatAgent } from './agent/agent';
import { DeepSeekConfig } from './agent/deepseek';
import { WebviewCommand, ExtensionEvent, UserMessageCommand } from './shared/protocol';

let panel: vscode.WebviewPanel | undefined;
let agent: ChatAgent | undefined;

export function activate(context: vscode.ExtensionContext): void {
  console.log('mini-claude is now active');

  const openChat = vscode.commands.registerCommand('mini-claude.openChat', () => {
    if (panel) { panel.dispose(); panel = undefined; return; }
    panel = createChatPanel(context);
  });

  context.subscriptions.push(openChat);
}

function createChatPanel(context: vscode.ExtensionContext): vscode.WebviewPanel {
  const panel = vscode.window.createWebviewPanel(
    'mini-claude.chat', 'mini-claude Chat', vscode.ViewColumn.Beside,
    { enableScripts: true, retainContextWhenHidden: true },
  );

  panel.webview.html = getWebviewHtml(panel.webview, context);
  agent = createAgentFromConfig();

  panel.webview.onDidReceiveMessage(
    (message: WebviewCommand) => {
      handleWebviewMessage(message, panel.webview).catch((error: unknown) => {
        console.error('[mini-claude] Error handling message:', error);
      });
    },
    undefined,
    context.subscriptions,
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('mini-claude.deepseekApiKey')) {
        agent = createAgentFromConfig();
      }
    }),
  );

  panel.onDidDispose(() => { panel = undefined; agent?.clear(); agent = undefined; });

  return panel;
}

function createAgentFromConfig(): ChatAgent {
  const config = vscode.workspace.getConfiguration('mini-claude');
  const apiKey = config.get<string>('deepseekApiKey', '');
  const agentConfig: DeepSeekConfig = { apiKey };
  const baseURL = config.get<string>('deepseekBaseURL', '');
  if (baseURL) agentConfig.baseURL = baseURL;
  return new ChatAgent(agentConfig);
}

async function handleWebviewMessage(
  message: WebviewCommand, webview: vscode.Webview,
): Promise<void> {
  if (message.type !== 'user-message') return;

  const currentAgent = agent;
  if (!currentAgent) {
    postEvent(webview, { type: 'agent-error', message: 'Agent not initialized. Check your API key configuration.' });
    return;
  }

  const config = vscode.workspace.getConfiguration('mini-claude');
  const apiKey = config.get<string>('deepseekApiKey', '');
  if (!apiKey) {
    postEvent(webview, { type: 'agent-error', message: 'DeepSeek API Key not configured. Set mini-claude.deepseekApiKey in VS Code settings.' });
    return;
  }

  try {
    for await (const event of currentAgent.streamResponse(message.text)) {
      if (event.type === 'token') {
        postEvent(webview, { type: 'token-delta', messageId: 'current', token: event.token });
      } else if (event.type === 'complete') {
        postEvent(webview, { type: 'message-complete', messageId: event.messageId, fullText: event.fullText });
      } else if (event.type === 'status') {
        postEvent(webview, { type: 'agent-status', status: event.status });
      }
    }
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
    postEvent(webview, { type: 'agent-error', message: errorMessage });
  }
}

function postEvent(webview: vscode.Webview, event: ExtensionEvent): void {
  webview.postMessage(event).then(
    () => {},
    (err: unknown) => { console.error('[mini-claude] postMessage failed:', err); },
  );
}

function getWebviewHtml(webview: vscode.Webview, context: vscode.ExtensionContext): string {
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview', 'bundle.js'),
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-inline';" />
  <title>mini-claude Chat</title>
</head>
<body>
  <div id="root"></div>
  <script src="${scriptUri}"></script>
</body>
</html>`;
}

export function deactivate(): void {
  panel?.dispose();
  agent?.clear();
}
```

- [ ] **Step 2: 更新 package.json 添加配置项**

在 `package.json` 的 `contributes` 对象中添加：

```json
"configuration": {
  "title": "mini-claude",
  "properties": {
    "mini-claude.deepseekApiKey": {
      "type": "string",
      "default": "",
      "description": "DeepSeek API Key"
    },
    "mini-claude.deepseekBaseURL": {
      "type": "string",
      "default": "",
      "description": "DeepSeek API base URL (optional, defaults to https://api.deepseek.com)"
    }
  }
}
```

- [ ] **Step 3: 验证编译**

```bash
pnpm tsc --noEmit
```

---

### Task 7: 搭建 React Webview 脚手架

**Files:**
- Create: `src/webview/index.html`
- Create: `src/webview/index.tsx`
- Create: `src/webview/App.tsx`
- Create: `src/types/webview.d.ts`

- [ ] **Step 1: 创建 index.html 模板**

```html
<!-- src/webview/index.html -->
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>mini-claude Chat</title>
</head>
<body>
  <div id="root"></div>
</body>
</html>
```

- [ ] **Step 2: 创建 webview 类型声明**

```typescript
// src/types/webview.d.ts

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};
```

- [ ] **Step 3: 创建 React 入口**

```typescript
// src/webview/index.tsx

import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

const container = document.getElementById('root');
if (!container) throw new Error('Root element not found');

const root = createRoot(container);
root.render(<App />);
```

- [ ] **Step 4: 创建 App 组件**

```typescript
// src/webview/App.tsx

import React, { useState, useCallback, useEffect } from 'react';
import type { ExtensionEvent } from '../shared/protocol';
import { createUserMessage } from '../shared/protocol';
import ChatPanel from './components/ChatPanel';

export interface UIMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isStreaming: boolean;
}

const vscodeApi = acquireVsCodeApi();

const App: React.FC = () => {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [isAgentThinking, setIsAgentThinking] = useState(false);

  useEffect(() => {
    const handler = (event: MessageEvent<ExtensionEvent>): void => {
      const msg = event.data;
      switch (msg.type) {
        case 'token-delta':
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant' && last.isStreaming) {
              return [...prev.slice(0, -1), { ...last, content: last.content + msg.token }];
            }
            return [...prev, { id: msg.messageId, role: 'assistant', content: msg.token, isStreaming: true }];
          });
          break;
        case 'message-complete':
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant' && last.isStreaming) {
              return [...prev.slice(0, -1), { ...last, isStreaming: false, content: msg.fullText }];
            }
            return prev;
          });
          setIsAgentThinking(false);
          break;
        case 'agent-error':
          setMessages((prev) => [
            ...prev,
            { id: `error_${Date.now()}`, role: 'assistant', content: `❌ ${msg.message}`, isStreaming: false },
          ]);
          setIsAgentThinking(false);
          break;
        case 'agent-status':
          setIsAgentThinking(msg.status === 'thinking');
          break;
      }
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  const handleSend = useCallback((text: string) => {
    const userMsg = createUserMessage(text);
    setMessages((prev) => [...prev, { id: userMsg.id, role: 'user', content: userMsg.content, isStreaming: false }]);
    setIsAgentThinking(true);
    vscodeApi.postMessage({ type: 'user-message', text });
  }, []);

  return (
    <ChatPanel messages={messages} isAgentThinking={isAgentThinking} onSend={handleSend} />
  );
};

export default App;
```

- [ ] **Step 5: 验证构建**

```bash
pnpm compile
```

Expected: `dist/webview/bundle.js` 生成成功。

---

### Task 8: 实现 Chat UI 组件

**Files:**
- Create: `src/webview/components/ChatPanel.tsx`
- Create: `src/webview/components/MessageList.tsx`
- Create: `src/webview/components/MessageBubble.tsx`
- Create: `src/webview/components/InputArea.tsx`

- [ ] **Step 1: ChatPanel 容器**

```typescript
// src/webview/components/ChatPanel.tsx

import React from 'react';
import type { UIMessage } from '../App';
import MessageList from './MessageList';
import InputArea from './InputArea';
import '../styles/chat.css';

interface ChatPanelProps {
  messages: UIMessage[];
  isAgentThinking: boolean;
  onSend: (text: string) => void;
}

const ChatPanel: React.FC<ChatPanelProps> = ({ messages, isAgentThinking, onSend }) => (
  <div className="chat-panel">
    <MessageList messages={messages} isAgentThinking={isAgentThinking} />
    <InputArea onSend={onSend} disabled={isAgentThinking} />
  </div>
);

export default ChatPanel;
```

- [ ] **Step 2: MessageList 消息列表（自动滚动到底部）**

```typescript
// src/webview/components/MessageList.tsx

import React, { useRef, useEffect } from 'react';
import type { UIMessage } from '../App';
import MessageBubble from './MessageBubble';

interface MessageListProps {
  messages: UIMessage[];
  isAgentThinking: boolean;
}

const MessageList: React.FC<MessageListProps> = ({ messages }) => {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  if (messages.length === 0) {
    return (
      <div className="message-list">
        <div className="message-list__empty">
          <p>mini-claude</p>
          <span>Ask anything about your code.</span>
        </div>
        <div ref={bottomRef} />
      </div>
    );
  }

  return (
    <div className="message-list">
      {messages.map((msg) => (
        <MessageBubble key={msg.id} message={msg} />
      ))}
      <div ref={bottomRef} />
    </div>
  );
};

export default MessageList;
```

- [ ] **Step 3: MessageBubble 消息气泡（含流式光标）**

```typescript
// src/webview/components/MessageBubble.tsx

import React from 'react';
import type { UIMessage } from '../App';

interface MessageBubbleProps {
  message: UIMessage;
}

const MessageBubble: React.FC<MessageBubbleProps> = ({ message }) => {
  const isError = message.content.startsWith('❌');

  return (
    <div className={`message-bubble message-bubble--${message.role} ${isError ? 'message-bubble--error' : ''}`}>
      <div className="message-bubble__content">
        {message.content}
        {message.isStreaming && <span className="message-bubble__cursor">▐</span>}
      </div>
    </div>
  );
};

export default MessageBubble;
```

- [ ] **Step 4: InputArea 输入区域（antd/X Sender）**

```typescript
// src/webview/components/InputArea.tsx

import React, { useState, useCallback } from 'react';
import { Sender } from '@ant-design/x';
import { Button } from 'antd';
import { SendOutlined } from '@ant-design/icons';

interface InputAreaProps {
  onSend: (text: string) => void;
  disabled: boolean;
}

const InputArea: React.FC<InputAreaProps> = ({ onSend, disabled }) => {
  const [value, setValue] = useState('');

  const handleSubmit = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || disabled) return;
      onSend(trimmed);
      setValue('');
    },
    [onSend, disabled],
  );

  return (
    <div className="input-area">
      <Sender
        value={value}
        onChange={setValue}
        onSubmit={handleSubmit}
        placeholder="Ask mini-claude..."
        disabled={disabled}
        loading={disabled}
        style={{ flex: 1 }}
      />
      <Button
        type="primary"
        icon={<SendOutlined />}
        onClick={() => handleSubmit(value)}
        disabled={disabled || !value.trim()}
        className="input-area__send-btn"
      />
    </div>
  );
};

export default InputArea;
```

- [ ] **Step 5: 验证构建**

```bash
pnpm compile
```

---

### Task 9: 样式与动画

**Files:**
- Create: `src/webview/styles/chat.css`

- [ ] **Step 1: 编写完整样式（CSS custom properties + 动画）**

```css
/* src/webview/styles/chat.css */

:root {
  --chat-bg: var(--vscode-editor-background, #1e1e1e);
  --chat-text: var(--vscode-foreground, #cccccc);
  --chat-user-bg: #0d6efd;
  --chat-user-text: #ffffff;
  --chat-assistant-bg: var(--vscode-input-background, #2d2d2d);
  --chat-error-text: #f85149;
  --chat-border: var(--vscode-panel-border, #3c3c3c);
  --chat-font: var(--vscode-font-family, -apple-system, sans-serif);
  --chat-font-size: var(--vscode-font-size, 13px);
}

/* Layout */
.chat-panel {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--chat-bg);
  color: var(--chat-text);
  font-family: var(--chat-font);
  font-size: var(--chat-font-size);
}

/* Message List */
.message-list {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  scroll-behavior: smooth;
}

.message-list__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  opacity: 0.6;
  gap: 8px;
}

.message-list__empty p {
  font-size: 14px;
  font-weight: 600;
  margin: 0;
}

.message-list__empty span {
  font-size: 12px;
  color: var(--vscode-descriptionForeground, #999);
}

/* Message Bubble */
.message-bubble {
  display: flex;
  flex-direction: column;
  max-width: 85%;
  animation: messageIn 300ms ease-out;
}

.message-bubble--user { align-self: flex-end; }
.message-bubble--assistant { align-self: flex-start; }

.message-bubble__content {
  padding: 10px 14px;
  border-radius: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.message-bubble--user .message-bubble__content {
  background: var(--chat-user-bg);
  color: var(--chat-user-text);
  border-bottom-right-radius: 4px;
}

.message-bubble--assistant .message-bubble__content {
  background: var(--chat-assistant-bg);
  color: var(--chat-text);
  border-bottom-left-radius: 4px;
  border: 1px solid var(--chat-border);
}

.message-bubble--error .message-bubble__content {
  color: var(--chat-error-text);
  border-color: var(--chat-error-text);
}

/* Cursor Blink */
.message-bubble__cursor {
  animation: cursorBlink 1s step-end infinite;
  color: var(--chat-text);
  font-weight: 100;
}

@keyframes cursorBlink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0; }
}

/* Message In */
@keyframes messageIn {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}

/* Input Area */
.input-area {
  display: flex;
  align-items: flex-end;
  padding: 12px 16px;
  gap: 8px;
  border-top: 1px solid var(--chat-border);
  background: var(--chat-bg);
}

.input-area__send-btn { flex-shrink: 0; }

/* antd/X Sender theme adapt */
.input-area .ant-sender {
  background: var(--chat-assistant-bg);
  border-color: var(--chat-border);
  color: var(--chat-text);
}

.input-area .ant-sender textarea {
  color: var(--chat-text);
  background: transparent;
}

.input-area .ant-sender textarea::placeholder {
  color: var(--vscode-input-placeholderForeground, #888);
}
```

- [ ] **Step 2: 验证构建**

```bash
pnpm compile
```

Expected: webview bundle 包含 CSS，构建成功。

---

### Task 10: 集成测试 + 全量构建验证

**Files:**
- Create: `test/protocol.test.ts`
- Create: `test/agent.test.ts`

- [ ] **Step 1: 协议单元测试**

```typescript
// test/protocol.test.ts

import * as assert from 'assert';
import { generateId, createUserMessage, createAssistantMessage } from '../src/shared/protocol';

suite('Protocol', () => {
  test('generateId returns unique prefixed IDs', () => {
    const id1 = generateId();
    const id2 = generateId();
    assert.ok(id1.startsWith('msg_'));
    assert.notStrictEqual(id1, id2);
  });

  test('createUserMessage returns correct shape', () => {
    const msg = createUserMessage('hello');
    assert.strictEqual(msg.role, 'user');
    assert.strictEqual(msg.content, 'hello');
    assert.ok(typeof msg.timestamp === 'number');
  });

  test('createAssistantMessage returns correct shape', () => {
    const msg = createAssistantMessage('hi');
    assert.strictEqual(msg.role, 'assistant');
    assert.strictEqual(msg.content, 'hi');
  });
});
```

- [ ] **Step 2: Agent 基础测试**

```typescript
// test/agent.test.ts

import * as assert from 'assert';
import { ChatAgent } from '../src/agent/agent';

suite('ChatAgent', () => {
  test('initializes with zero messages', () => {
    const agent = new ChatAgent({ apiKey: 'test-key' });
    assert.strictEqual(agent.messageCount, 0);
  });

  test('clear resets message count', () => {
    const agent = new ChatAgent({ apiKey: 'test-key' });
    agent.clear();
    assert.strictEqual(agent.messageCount, 0);
  });
});
```

- [ ] **Step 3: 运行测试**

```bash
pnpm test
```

Expected: 所有测试通过。

- [ ] **Step 4: 最终构建 + 类型检查**

```bash
pnpm tsc --noEmit && pnpm compile
```

Expected: 无类型错误，`dist/extension.js` 和 `dist/webview/bundle.js` 生成成功。

- [ ] **Step 5: 打包 .vsix**

```bash
pnpm package
```

Expected: 生成 `mini-claude-0.0.1.vsix`。

---

## Implementation Order

```
Task 1 (deps+webpack)
  │
  ├── Task 2 (protocol types) ── shared dependency for both layers
  │
  ├── Task 3 (deepseek client) ──┐
  ├── Task 4 (workspace context) ─┤ (parallel)
  │                               │
  │   Task 5 (ChatAgent) ←───────┘
  │        │
  │   Task 6 (extension.ts update)
  │
  ├── Task 7 (React scaffold) ── parallel with agent layer
  │        │
  │   Task 8 (UI components)
  │        │
  │   Task 9 (styles + animation)
  │
  └── Task 10 (tests + build verification) ── after all
```
