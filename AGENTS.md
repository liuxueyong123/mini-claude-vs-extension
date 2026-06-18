# mini-claude 项目约束

## 项目概述

VS Code 扩展（非独立 Web 应用），AI 编程助手。Extension Host 运行 LangGraph Agent，Webview 运行 React + antd/X 聊天 UI，之间通过 postMessage 通信。

## 技术栈

| 层 | 技术 | 约束 |
|---|------|------|
| Extension Host | TypeScript, VS Code API | CommonJS 模块，禁止在 webview 中使用 `vscode` API |
| Agent | LangGraph + ChatOpenAI → DeepSeek v4-pro | `@langchain/langgraph` + `@langchain/openai`，非原始 OpenAI SDK |
| UI | React 18 + antd/X | `@ant-design/x`, `antd`，函数组件 + hooks |
| 构建 | webpack 5 双入口 | 两个 target：`node`（extension）+ `web`（webview） |
| 样式 | CSS Custom Properties | 适配 VS Code 主题变量，暗色优先 |
| 包管理 | pnpm | 不可混用 npm/yarn |

## 关键架构约束

### 进程边界

- Extension 和 Webview 是**两个独立进程**，不可共享内存
- 所有通信通过 `postMessage`，协议定义在 `src/shared/protocol.ts`
- 不要在 webview 代码中 import `vscode`（webview 无权限）
- 不要在 webview 代码中直接调用 DeepSeek API（必须通过 Extension Host 代理）

### webpack 入口隔离

- Extension 构建：`target: 'node'`, `entry: './src/extension.ts'`, `externals: { vscode: 'commonjs vscode' }`
- Webview 构建：`target: 'web'`, `entry: './src/webview/index.tsx'`
- `src/agent/` 和 `src/extension.ts` 仅被 extension 入口引用
- `src/webview/` 下的代码不能引用 `src/agent/`、`src/extension.ts`、`vscode` 模块
- `src/shared/protocol.ts` 可被双方引用（仅纯类型和纯函数）

### postMessage 消息类型

当前已定义的 ExtensionEvent 类型：`token-delta`, `reasoning-delta`, `message-complete`, `agent-error`, `agent-status`。新增类型需同时更新 `src/shared/protocol.ts`、`src/extension.ts`、`src/webview/App.tsx`。

### Agent 层

- ChatAgent 构造函数接受 `DeepSeekConfig` + 可选的 `ContextReader`
- 使用 LangGraph `streamEvents`（非 `.stream()`）捕获逐 token 事件
- `on_chat_model_stream` 事件中提取 `chunk.content` 和 `chunk.additional_kwargs.reasoning_content`
- 用户消息在 API 成功后原子保存，失败时不写入历史
- 模型实例和 StateGraph 在构造函数中预编译，不应每次请求重建

### UI 层

- 暗色主题，自定义 CSS 变量覆盖 antd/X 默认样式
- 不使用 `React.FC`，使用 `function Component(props: Props)` 或箭头函数
- 流式状态通过 `UIMessage.isStreaming` 控制
- 思考面板：自定义实现（非 antd/X 的 Think 组件），条件渲染在 Bubble 上方
- 输入框仅使用 antd/X 的 `Sender`，不额外添加发送按钮
- 消息排列：用户靠右（flex-end, row-reverse），AI 靠左（flex-start, row）

## 安全约束

- **永不硬编码** API Key、secret、token
- API Key 从 `vscode.workspace.getConfiguration('mini-claude')` 读取
- 错误信息脱敏后推送到 UI（完整错误仅记录到 OutputChannel）
- 路径穿越防护：`src/agent/context.ts` 中拒绝 `..` 和绝对路径
- CSP：script-src 不使用 `'unsafe-inline'`
- 生产构建禁用 source map

## 禁止事项

- 不在 webview 中使用 `dangerouslySetInnerHTML`
- 不在生产代码中使用 `console.log`（使用 OutputChannel）
- 不用 emoji 作为图标（使用 @ant-design/icons）
- 不改变 postMessage 协议而不更新三个关联文件
- 不在 extension 代码中 import React/antd
- 不在 webview 代码中 import vscode/langchain
- 不修改 `src/shared/protocol.ts` 中的 event type 常量值

## 测试

- Extension 集成测试使用 `@vscode/test-electron`（需要 VS Code 环境）
- Agent 层通过依赖注入 `ContextReader` 实现可单元测试
- Protocol 工具函数可纯 Node.js 测试（无 vscode 依赖）

## 文件规模

- 单个文件不超过 200 行
- 单个函数不超过 50 行
- 新增文件需遵循现有目录结构

## 文档归档

设计文档位于 `docs/<feature>/`，包含 `intent.md`、`spec.md`、`plan.md`。
