# Spec: 权限中间件

## 意图回顾

为 mini-claude 的 agent 工具调用建立统一权限中间件，所有工具执行前统一得到 `allow | ask | deny` 决策。普通工作区文件读写自动允许；命令默认确认；越界、路径穿越、secret 类文件硬拒绝；受保护配置/规则文件写入需确认。

## Objective

构建一个集中式权限判断层，替代散落在工具实现中的路径边界检查、危险命令检查和确认逻辑。成功后，每个工具调用在真正读、写、搜索、列目录或执行命令前，都经过同一套权限规则，并返回一致的拒绝/确认/放行行为。

## Tech Stack

沿用现有栈：TypeScript、VS Code Extension Host、LangGraph tools、Node.js `fs/promises`、现有 postMessage 确认机制。不得把权限判断移动到 webview；webview 只负责展示确认请求和收集用户响应。

## Commands

- 构建：`pnpm compile`
- 测试：`pnpm test`
- 如项目脚本缺失或名称不同，以 `package.json` 中现有脚本为准，但验证时必须报告实际执行命令。

## Project Structure

- `src/agent/tools.ts`：工具定义和工具执行入口，调用权限中间件。
- `src/agent/permissions.ts`：新增权限中间件、策略类型、路径分类、命令分类。
- `test/suite/tools.test.js`：覆盖工具执行后的权限行为。
- 可选新增 `test/suite/permissions.test.js`：覆盖纯权限决策函数。若新增，需通过 `dist/extension.js` 暴露或采用现有测试可访问方式。

## Permission Decisions

权限中间件对每次工具调用返回以下三类之一：

- `allow`：工具直接执行。
- `ask`：通过现有确认回调请求用户确认；用户同意后执行，拒绝后返回 `User rejected this operation.` 或等价稳定消息。
- `deny`：工具不执行，直接返回稳定错误消息，说明被拒绝的类别，但不泄露敏感内容。

## File Boundary Rules

- 所有文件相关工具必须先进行工作区边界检测。
- `..` 路径穿越直接 `deny`。
- 工作区外绝对路径直接 `deny`。
- 工作区内路径解析为规范化绝对路径后才能分类。
- 符号链接不得逃逸工作区。若实现检测到真实路径不在 workspace 内，必须 `deny`。
- 文件不存在时，仍应对目标路径做边界与受保护路径判断；普通工作区路径可被 `write_file` 创建。

## Protected Path Rules

读取行为：

- 普通工作区文件：`allow`。
- 受保护配置/规则文件：`allow`。
- secret 类文件：`deny`。
- 工作区外、路径穿越、符号链接逃逸：`deny`。

写入行为：

- 普通工作区文件：`allow`。
- 受保护配置/规则文件：`ask`。
- secret 类文件：`deny`。
- 工作区外、路径穿越、符号链接逃逸：`deny`。

受保护配置/规则文件至少包括：

- `.vscode/**`
- `.codex/**`
- `.agents/**`
- `AGENTS.md`
- `CLAUDE.md`
- `package.json`
- `pnpm-lock.yaml`
- `package-lock.json`
- `yarn.lock`
- `webpack.config.js`
- `tsconfig.json`

secret 类路径至少包括：

- `.env`
- `.env.*`
- `*.pem`
- `*.key`
- `id_rsa`
- `id_ed25519`
- 包含路径段 `.ssh`

## Tool Behavior

- `read_file`：按文件读取规则决策。普通和受保护配置文件读取 `allow`；secret/越界/path traversal `deny`。
- `glob`、`grep`、`list_files`：搜索根路径必须通过边界检测。结果不得包含 `.git/**`、`node_modules/**`、secret 类路径内容；若搜索目标本身命中 secret/越界则 `deny`。
- `write_file`：普通工作区文件 `allow`；受保护配置/规则文件 `ask`；secret/越界/path traversal `deny`。
- `edit_file`：同 `write_file`。权限拒绝或确认拒绝时不得读原文件、不得写入。
- `execute_command`：默认 `ask`；危险命令 `deny`；用户拒绝则不执行。
- `execute_command` 的 `cwd` 必须在 workspace 内；越界/path traversal `deny`。
- 危险命令至少包括现有拒绝列表：`rm -rf /`、`sudo`、`chmod 777`、写 `/dev/`、`mkfs`、`dd if=`、fork bomb。可在计划阶段扩展，但不能弱化现有拒绝能力。

## Confirmation Behavior

- `ask` 继续复用现有 `onConfirm(toolCallId, toolName, args)` 机制。
- 确认弹窗/卡片中的参数必须裁剪长内容，避免把完整大文件或敏感内容推到 UI。
- `write_file`/`edit_file` 普通文件不再默认确认。
- `execute_command` 仍默认确认。
- 受保护路径写入确认消息应能让用户看出风险类别，例如“protected path”。

## Error Handling

- `deny` 返回稳定、可测试的错误字符串，例如 `Permission denied: <reason>.`
- 错误消息不得包含 secret 文件内容、完整环境变量值或不必要的绝对系统路径。
- 工具层不得静默吞错；权限拒绝必须作为工具结果返回给 LLM/UI。

## Testing Strategy

- 单元测试覆盖纯权限决策：普通文件 allow、受保护写 ask、secret 读写 deny、路径穿越 deny、工作区外 deny、命令 ask、危险命令 deny。
- 工具集成测试覆盖：普通 `write_file` 无确认直接写入；受保护 `write_file` 触发确认；确认拒绝不写入；secret 文件读取被拒绝；`execute_command` 默认确认；危险命令不触发确认且不执行。
- 现有工具行为不得回退：`read_file` 行号、limit、binary 检测、`grep/glob` 基本功能继续通过。
- 目标覆盖率遵循项目要求 80%+；如果当前测试框架无法直接出覆盖率，至少保证相关新旧测试全部通过，并报告限制。

## Boundaries

- Always：所有工具执行前先过权限中间件；普通工作区文件读写 `allow`；命令默认 `ask`；危险/越界/secret `deny`；确认和拒绝路径必须可测试。
- Ask first：新增依赖、改变 postMessage 协议、改变 UI 确认卡片结构、扩大 secret/受保护路径默认列表到可能影响大量普通开发文件。
- Never：webview 直接执行工具；硬编码 secret；绕过 workspace 边界；读取或写入 secret 类文件；弱化现有危险命令拒绝；修改 `src/shared/protocol.ts` 事件常量值。

## Success Criteria

- 普通 `write_file` 和 `edit_file` 不再要求用户确认，且测试验证不会调用确认回调。
- `execute_command` 默认要求用户确认，危险命令直接拒绝且不会调用确认回调。
- 受保护配置/规则文件写入触发确认，读取允许。
- `.env`、`.env.local`、`.ssh/id_rsa`、`*.pem`、`*.key` 等 secret 类路径读写直接拒绝。
- 路径穿越和工作区外路径直接拒绝。
- 现有工具测试继续通过，新权限测试通过。

## Open Questions

无未决问题；若后续调整受保护/secret 路径列表，需先更新本 spec。

