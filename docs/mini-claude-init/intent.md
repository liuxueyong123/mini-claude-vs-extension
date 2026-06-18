# mini-claude VS Code 插件 — 意图总结

## 目标结果
在 `/Users/lxy/Documents/mini-claude` 下初始化一个 VS Code 插件项目骨架，具备完整的开发工具链配置，为后续实现 mini-claude 侧边栏聊天面板编码助手做准备。

## 使用者
开发者自己，后续在此项目基础上开发 mini-claude。

## 交互形态
侧边栏聊天面板（webview-based chat panel）—— 类似 GitHub Copilot Chat。

## 技术栈
- TypeScript + webpack（VS Code 官方 Yeoman generator 标准）
- 测试框架：@vscode/test-electron + Mocha
- Lint/Format：ESLint + Prettier

## 成功标准
在 VS Code 中按 F5 启动 Extension Development Host，看到插件被激活并注册的命令可用。

## 绑定约束
- 使用 VS Code 官方标准技术栈，不做自定义改造
- 当前只搭骨架，不写任何业务代码

## 明确不做
- 不实现 AI 调用、聊天界面、LLM 集成、侧边栏 webview 等 mini-claude 功能代码
- 不配置 CI/CD
- 不做 git init、commit、push

## 归档日期
2026-06-18
