# Spec: 长对话压缩

## 1. 配置

新增 VS Code 配置项：

| 配置 key | 类型 | 默认值 | 说明 |
|----------|------|--------|------|
| `mini-claude.compressionTurns` | number | `5` | 压缩后保留的最近完整轮次数。最小 1，最大 20 |

## 2. 触发条件

- 每轮对话结束后，从 checkpointer 获取完整状态消息
- 估算消息总 token 数（`charCount / 1.8`）
- 扣除 SystemMessage（首轮注入的那条）
- 当总 token 超过 `MAX_TOKENS_ESTIMATE * 0.8` 时触发压缩
- 如果当前轮数 ≤ `compressionTurns`，不触发（没有可压缩的旧轮次）

## 3. "一轮"的定义

从一条 HumanMessage（用户输入）开始，到该轮产生的最后一条 AIMessage（不含 tool_calls 的那个最终回复）结束。中间包含：
- HumanMessage（本轮用户消息）
- 该轮中 AI 发出的 AIMessage（含 tool_calls 的 + 最终无 tool_calls 的）
- 该轮中的 ToolMessages（工具执行结果）

被压缩的是**完整轮次**——不会把一轮拆开。

## 4. 压缩行为

1. 从消息列表中定位轮次边界（按 HumanMessage 出现的位置划分轮次）
2. 保留最近 N 轮（`compressionTurns` 值），其余轮次标记为"待压缩"
3. 检查是否已有旧摘要：如果消息列表中已存在一条 CompressionSummary，将其内容作为"旧摘要"一起送入压缩模型
4. 调用 `deepseek-v4-flash`（无 thinking 模式）生成摘要
5. 将新生成的摘要作为一条消息插入 checkpointer 状态，替换被压缩的旧轮次

被替换后的消息列表结构：
```
[CompressionSummary(摘要内容), HumanMessage(N-2轮), AIMessage(...), ToolMessage(...), AIMessage(...), HumanMessage(当前轮), ...]
```

### 摘要 Prompt 模板

```
你将收到一段对话历史（可能包含已有的旧摘要）。请将这段历史压缩成一段简洁的摘要。

摘要必须包含以下信息：
- 用户的核心请求和意图（按时间顺序）
- AI 做出的关键决策及其原因
- 被修改/创建/删除的文件列表
- 未解决或待跟进的问题
- 重要的技术约束或决策

不要包含：
- 具体的代码内容（除非是关键的接口定义）
- 工具调用的详细参数和返回内容
- 重复的信息

格式要求：使用中文，分点列出，不超过 1000 字。

---

已有的旧摘要（如有）：
{previous_summary_or_none}

需要压缩的对话历史：
{messages_to_compress}
```

## 5. CompressionSummary 消息

使用 HumanMessage + 特殊前缀标记：

```
[压缩摘要 — 覆盖第 1 轮至第 X 轮]

<摘要文本>
```

- 前缀标记用于后续识别
- 下次压缩时检测到此消息即视为"旧摘要"

## 6. 轮次边界识别

从消息列表开头（跳过 SystemMessage）开始扫描：
1. 遇到第一个 HumanMessage → 第 1 轮开始
2. 持续收集后续消息，直到遇到下一个 HumanMessage → 第 1 轮结束，第 2 轮开始
3. 直到所有消息扫描完毕

## 7. 状态更新流程

压缩发生在 `streamResponse` 结尾（yield complete 之后、状态提取之前）：

```
streamResponse 流程:
1. buildApiMessages → 构造本轮输入
2. streamEvents → 执行 graph
3. yield 各类事件 (token, tool-start, tool-result)
4. yield complete + status idle
5. [新增] 检测 token 是否超限 → 超限则压缩
6. 从 checkpointer 提取状态 → 存入 this.messages
```

压缩需要直接更新 checkpointer 状态（替换被压缩的消息）。

## 8. 摘要模型

- 模型：`deepseek-v4-flash`
- 配置：`temperature: 0.3`，`maxTokens: 2048`，thinking: disabled
- 不绑定 tool（纯文本补全）
- 独立的 ChatOpenAI 实例

## 9. 错误处理

- 摘要生成失败（API 错误/超时）：跳过压缩，回退到裁剪旧消息
- 摘要内容为空：同上回退
- `compressionTurns` 配置值无效：使用默认值 5

## 10. 不做的事

- 不做增量摘要
- 不改变前端 UI
- 不将摘要持久化到文件系统
- 不改变现有的 `streamResponse` 事件类型
