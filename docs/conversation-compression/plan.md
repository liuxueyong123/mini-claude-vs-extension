# Plan: 长对话压缩

## 架构

```
src/agent/
├── compression.ts     # 新增: 压缩核心逻辑
├── agent.ts           # 修改: 集成压缩, 移除 trimStateForBudget
├── deepseek.ts        # 修改: 新增 createFlashModel()
```

## 新增文件: src/agent/compression.ts

公开:
- `CompressionSummary` (extends HumanMessage) — 自定义消息类型, role="user"
- `splitTurns(messages)` — 按 HumanMessage 边界分轮, 跳过 CompressionSummary
- `extractSummaryContent(messages)` — 提取已有 CompressionSummary 文本
- `buildCompressionPrompt(turns, prev)` — 构造摘要 prompt
- `compressMessages(messages, flashModel, compressionTurns)` — 压缩主逻辑

## 核心流程

streamResponse 末尾:
1. graph.getState(config) → 获取完整消息
2. estimateTokens(messages) > budget?
   - 是 → splitTurns → 待压缩轮次 > 0?
     - 是 → flashModel.invoke(prompt) → 摘要文本 → RemoveMessage(old msgs) → graph.updateState(config, { messages: [..., CompressionSummary] })
     - 失败 → 回退 trimStateForBudget
   - 否 → 直接同步 this.messages
3. graph.getState(config) → 同步 this.messages (移除 SystemMessage)

## 修改: src/agent/agent.ts

- import 引入 RemoveMessage, compressMessages
- constructor 新增 this.flashModel (单例)
- streamResponse 末尾新增压缩检测+执行
- trimStateForBudget 保留为压缩失败回退

## 修改: src/agent/deepseek.ts

createFlashModel(config): ChatOpenAI
- model: "deepseek-v4-flash"
- temperature: 0.3, maxTokens: 2048
- thinking: disabled

## 新增配置: package.json

mini-claude.compressionTurns: number, default 5, min 1, max 20

## Grill 发现及修复

| 问题 | 修复 |
|------|------|
| updateState reducer 是 concat | RemoveMessage 删除旧消息 + 追加摘要 |
| 自定义类型序列化 | extend HumanMessage, role="user" |
| RemoveMessage 依赖 id | 压缩前检查, 无 id 跳过 |
| Flash 模型生命周期 | 构造函数单例 |
