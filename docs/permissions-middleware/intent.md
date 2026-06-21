# Intent: 权限中间件

## 核心目标

设计并实现一个统一的权限中间件，让所有 agent 工具调用先经过同一套权限决策，输出 `deny | ask | allow`，再决定拒绝、请求确认或直接执行。

## 用户场景

AI 读写普通工作区文件时不要频繁打断用户；遇到 shell 命令、项目规则/配置文件修改、受保护路径时要可控；遇到越界、路径穿越、secret 类文件时必须硬拒绝。

## 边界约束

- 文件路径必须限定在 workspace 内。
- 工作区外、`..` 路径穿越、敏感 secret 文件读写走 `deny`。
- 普通文件读写走 `allow`。
- `execute_command` 默认走 `ask`，危险命令走 `deny`。

## 受保护路径

配置/规则类路径写入走 `ask`，读取可 `allow`，例如 `.vscode/**`、`package.json`、lockfile、`AGENTS.md`、`CLAUDE.md` 等；具体列表在 spec 中固定。

## 非目标

- 不改变 webview 直接执行工具的边界。
- 不新增远程权限系统或用户角色系统。
- 不绕过现有 VS Code extension host 代理。
- 不做提交、推送、发布。

