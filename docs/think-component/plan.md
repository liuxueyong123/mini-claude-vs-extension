# Plan: Think 组件与时间分块展示

## 架构决策

| 决策 | 结论 |
|------|------|
| 类型定义位置 | 提取到 `src/webview/types.ts` |
| 旧字段兼容 | 不保留，直接替换为 blocks |
| Think + ToolCall 渲染 | 统一放入单个 `ThoughtChain` items |
| 确认交互 | ThoughtChain content 中嵌入按钮，status='loading' |
| Think 折叠 | expandedKeys 初始不含 think，流式中自动加入 |
| TextBlock 渲染 | ThoughtChain 之后单独用 `<Bubble>` |

## 任务列表

### Task 1: protocol.ts — ReasoningDeltaEvent 增加 thinkBlockId
- 文件: `src/shared/protocol.ts`

### Task 2: agent.ts — 按轮次管理 thinkBlockId
- 文件: `src/agent/agent.ts`
- 新增 `thinkBlockIndex = 0`
- `on_tool_end` / `on_tool_error` 后自增

### Task 3: extension.ts — 透传 thinkBlockId
- 文件: `src/extension.ts`

### Task 4: types.ts + App.tsx — blocks 数据模型
- 新建: `src/webview/types.ts`
- 文件: `src/webview/App.tsx`
- 移除旧的 reasoning/toolCalls 字段
- UIMessage.blocks: ContentBlock[]

### Task 5: MessageBubble.tsx — ThoughtChain + Bubble 渲染
- 文件: `src/webview/components/MessageBubble.tsx`
- 导入 ThoughtChain from @ant-design/x
- 管理 expandedKeys state

### Task 6: chat.css — 样式微调
- 文件: `src/webview/styles/chat.css`

## 变更总结
1. 新增 types.ts
2. 完全移除旧字段
3. Think + ToolCall 统一为一个 ThoughtChain
4. expandedKeys 控制折叠
