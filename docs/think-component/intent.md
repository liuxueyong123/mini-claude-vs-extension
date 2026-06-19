# Intent: Think 组件与时间分块展示

## 核心目标

使用 antd/X 的 `Think` 组件展示 AI 推理过程，默认折叠；think 块与工具调用按时间顺序交错展示（非全部 think 在前）。

## 用户场景

- 用户在聊天中看到助手回复时，可以展开查看思考过程
- 当助手进行多轮"思考→工具调用→思考→回复"时，UI 按实际时间线展示，而非将所有思考合并到最前面

## 边界约束

- 使用 antd/X 的 `Think` 和 `ThoughtChain` 组件（不自定义）
- 方案 A：后端 agent.ts 通过 `thinkBlockId` 管理 think 块边界
- 不新增 postMessage 事件类型（仅在 ReasoningDeltaEvent 中增加 thinkBlockId 字段）

## 非目标

- 不改变消息在 agent 侧的处理逻辑（仅增加 think 块标记）
- 不改变工具调用的确认流程
