# Spec: Think 组件与时间分块展示

## 1. 数据模型

### 1.1 ContentBlock 类型

UIMessage 新增 `blocks: ContentBlock[]`，按时间顺序排列：

- `ThinkBlock`: `{ type: 'think', thinkBlockId, content, isStreaming }`
- `TextBlock`: `{ type: 'text', content, isStreaming }`
- `ToolCallBlock`: `{ type: 'tool-call', toolCallId, toolName, args, result, status }`

旧的 `reasoning` / `toolCalls` 字段保留但标记 deprecated。

### 1.2 事件协议

`ReasoningDeltaEvent` 新增 `thinkBlockId: string` 字段。agent 每轮推理生成新 ID（block-0, block-1, ...）。

## 2. Agent 行为

- 维护 `thinkBlockIndex` 计数器，初始值 0
- 每次 `on_tool_end` 后自增 1
- 新一轮 reasoning 使用新的 `thinkBlockId`

事件顺序保证：
```
[reasoning block-0] → [tool-start] → [tool-result] → [reasoning block-1] → [token] → [complete]
```

## 3. Webview 事件处理

- `ReasoningDelta`: 按 `thinkBlockId` 查找/创建 ThinkBlock，追加 token
- `ToolCallStart/Result/Confirm`: 追加/更新 ToolCallBlock
- `TokenDelta`: 追加到 TextBlock

## 4. UI 渲染

- **ThinkBlock** → antd/X `<Think>` 组件，`defaultExpanded={false}`，流式中 `loading + blink`
- **ToolCallBlock** → antd/X `<ThoughtChain>` 组件
- **TextBlock** → antd/X `<Bubble>` 组件
- 按 `blocks` 数组顺序渲染

## 5. 关键行为

- Think 默认折叠
- 流式传输中的 Think 自动展开
- 每个 Think block 独立折叠状态
- 工具确认交互保持不变
