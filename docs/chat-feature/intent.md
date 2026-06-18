# Intent: mini-claude 对话功能

## Outcome

在 mini-claude VS Code 扩展中实现可用的 AI 对话功能——用户在侧边栏 chat panel 中与 DeepSeek 对话，agent 能读取当前工作区代码提供上下文感知的回答，回复以流式方式逐 token 渲染，带打字动画效果。

## User

安装 mini-claude 扩展的 VS Code 开发者（最终发布为 .vsix 分发给他人使用）。

## Why Now

当前扩展只有一个占位 HTML，没有任何实际对话能力，这是核心功能缺失。

## Success

用户打开 chat panel → 输入消息 → 看到流式打字回复（逐 token 出现 + 光标动画）→ agent 能引用工作区文件内容作为上下文 → 对话在本次会话内保持多轮记忆。

## Constraint

必须自包含可分发（.vsix 打包），不能依赖外部服务。实现"最简可用"——不要过度设计。

## Out of Scope

Tool calling / function calling、多模型切换、对话历史持久化（重启即清）、用户认证系统、多会话管理。
