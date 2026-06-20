# Spec: mini-claude System Prompt Context Builder

## Objective

把 mini-claude 的 system prompt 从单句描述升级为结构化 prompt，固定包含四块：

1. 角色定义
2. 通用规则
3. 项目状态
4. 用户指令

目标是让 Agent 每次对话都带着稳定的项目上下文和根目录指令工作。

## Tech Stack

| 层面 | 选择 | 说明 |
|------|------|------|
| Extension Host | TypeScript + VS Code API | system prompt 构建只发生在扩展宿主侧 |
| Agent | LangGraph + ChatOpenAI/DeepSeek | 继续使用现有 `ChatAgent` 消息构建流程 |
| 文件系统 | Node.js `fs/promises` | 扫描 workspace root 内文件 |
| Git 信息 | Node.js `child_process` | 执行只读 git 命令并限制输出 |
| 测试 | Mocha + Chai | 复用现有 `test/suite/` 测试结构 |

## Commands

```bash
pnpm compile
pnpm lint
pnpm test
pnpm package
```

## Project Structure

```text
src/agent/agent.ts           # LangGraph 和消息构建入口
src/agent/systemPrompt.ts    # 四段式 system prompt 构建
src/agent/projectScanner.ts  # 项目状态首次扫描
test/suite/agent.test.js     # ChatAgent 相关覆盖
test/suite/*.test.js         # 可新增 scanner/prompt 单元测试
docs/system-prompt/          # 本功能设计文档
```

## Prompt Sections

### 角色定义

- mini-claude 是运行在 VS Code 扩展中的 AI coding assistant。
- 回答应基于代码库事实、用户请求和工具结果。
- 不编造文件内容或执行结果。

### 通用规则

- 修改代码前先理解现有结构。
- 遵守 workspace 边界和项目约束。
- 不泄露 secrets、API keys、tokens。
- 需要写入或执行命令时继续遵守现有工具确认机制。

### 项目状态

项目状态在 Agent 初始化后的首次使用中扫描并缓存：

- 项目类型：从 `package.json`、关键目录和依赖推断。
- 项目描述：优先使用 `package.json.description`。
- 技术栈：从 dependencies、devDependencies 和关键配置文件推断。
- 目录结构：最多 3 层。
- Git 历史：最近 5 次提交，格式为短 hash + subject。
- Git 状态：当前分支 + `git status --short`；干净时标记 clean。

目录扫描排除：

- `.git`
- `node_modules`
- `dist`
- `out`
- `coverage`
- `.vscode-test`
- `.DS_Store`

### 用户指令

- 只读取 workspace root 下的 `AGENTS.md`。
- 不向父目录查找。
- 文件缺失时不报错，区块内明确标记未找到项目根指令。

## Code Style

```typescript
export interface ProjectSnapshot {
  description: string;
  techStack: string[];
  tree: string;
  git: GitSnapshot;
  instructions: string;
}

export function buildSystemPrompt(snapshot: ProjectSnapshot): string {
  return [
    buildRoleSection(),
    buildGeneralRulesSection(),
    buildProjectStatusSection(snapshot),
    buildUserInstructionsSection(snapshot.instructions),
  ].join('\n\n');
}
```

- 保持函数小而纯，扫描 I/O 与 prompt 格式化分离。
- Git 和文件读取失败时返回降级文本，不抛出到对话主流程。
- 不新增运行时依赖。

## Testing Strategy

- Prompt builder 单元测试：确认四个区块存在且顺序稳定。
- Project scanner 单元测试：用临时目录覆盖 `package.json`、`AGENTS.md`、目录过滤和深度限制。
- Git 降级测试：非 Git 仓库或 git 命令失败时仍返回可用 snapshot。
- ChatAgent 集成测试：确认第一条 API message 使用新 system prompt。

## Boundaries

### Always

- 首次扫描并缓存项目上下文。
- Git 命令只读，且失败时降级。
- 目录扫描限制深度并过滤大型目录。
- 只读取 workspace root 内的 `AGENTS.md`。

### Ask first

- 新增第三方依赖。
- 改 webview postMessage 协议。
- 读取 workspace root 外的文件。
- 把完整 diff 或文件内容加入 system prompt。

### Never

- 读取父目录 `AGENTS.md`。
- 把完整 git diff 塞进 system prompt。
- 硬编码 secrets。
- 在 webview 中执行文件扫描或 git 命令。

## Success Criteria

- `buildApiMessages()` 生成的第一条消息是四段式 system prompt。
- system prompt 包含项目描述、技术栈摘要、3 层目录结构、最近 5 次 commit、当前分支和短状态。
- 根目录 `AGENTS.md` 被纳入“用户指令”块。
- 非 Git 项目、缺失 `AGENTS.md`、目录读取失败都能优雅降级。
- `pnpm compile`、`pnpm lint` 和相关测试通过。
