# mini-claude System Prompt 优化 — 意图总结

## 目标结果

将 mini-claude 的 system prompt 从单句描述升级为结构化上下文，固定分为「角色定义」「通用规则」「项目状态」「用户指令」四块。

## 使用者

mini-claude Extension Host 内部的 LangGraph Agent。目标是让 Agent 在回答和执行编码任务时稳定理解当前项目，而不是只依赖用户每轮手动描述。

## 交互形态

Agent 初始化后首次扫描项目并缓存 system prompt 上下文。后续同一个 Agent 会话复用这份上下文，不在每轮用户消息前重新扫描。

## 项目状态来源

- `package.json`：项目描述、依赖、脚本和技术栈线索
- 目录结构：workspace root 下最多 3 层，排除依赖、构建产物、测试产物和 Git 内部目录
- Git 历史：最近 5 次提交
- Git 状态：当前分支和 `git status --short`

## 用户指令来源

只读取 workspace root 下的 `AGENTS.md`。不向父目录查找，避免把 workspace 外的个人或全局指令带入模型上下文。

## 成功标准

- system prompt 以四个明确区块输出
- 项目状态包含项目类型、描述、技术栈、目录结构、Git 历史和当前 Git 状态
- 缺失 `AGENTS.md`、非 Git 仓库或 Git 命令失败时不会阻塞对话
- 不把完整 diff 放进 system prompt

## 明确不做

- 不做每轮动态刷新
- 不读取父目录 `AGENTS.md`
- 不采集完整 git diff
- 不改 webview 协议
- 不新增第三方依赖

## 归档日期

2026-06-21
