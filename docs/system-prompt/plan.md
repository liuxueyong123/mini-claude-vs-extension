# Implementation Plan: mini-claude System Prompt Context Builder

## Overview

为 `ChatAgent` 增加首次扫描并缓存的 system prompt 上下文。prompt 固定分为角色定义、通用规则、项目状态、用户指令四块，项目状态来自 workspace root 的只读扫描。

## Architecture Decisions

- 扫描 I/O 与 prompt 格式化分离：`projectScanner.ts` 负责读取项目快照，`systemPrompt.ts` 负责纯字符串构建。
- `ChatAgent` 首次构建 API messages 时懒加载并缓存 system prompt，避免构造函数变成 async。
- 只读取 workspace root 下的 `AGENTS.md`，不向父目录查找。
- Git 信息只读且可降级，不让 git 失败阻塞对话。

## Task List

### Phase 1: Foundation

- [ ] Task 1: 新增 prompt/scanner 测试
  - Acceptance: 测试描述四段式 prompt、根 `AGENTS.md`、目录深度过滤和 Git 降级行为
  - Verify: 新测试在实现前失败
  - Files: `test/suite/systemPrompt.test.js`, `test/suite/index.js`

- [ ] Task 2: 实现项目扫描
  - Acceptance: 读取 `package.json`、根 `AGENTS.md`、3 层目录结构、Git 历史和 Git 状态
  - Verify: scanner 相关测试通过
  - Files: `src/agent/projectScanner.ts`, `src/extension.ts`

### Checkpoint: Foundation

- [ ] 新增 scanner/prompt 测试通过
- [ ] `pnpm compile` 通过

### Phase 2: Agent Integration

- [ ] Task 3: 实现四段式 system prompt builder
  - Acceptance: 输出区块顺序稳定，缺失信息有明确降级文本
  - Verify: prompt builder 测试通过
  - Files: `src/agent/systemPrompt.ts`

- [ ] Task 4: 接入 `ChatAgent`
  - Acceptance: 首次使用时构建并缓存 system prompt，后续消息复用缓存
  - Verify: agent 相关测试通过
  - Files: `src/agent/agent.ts`

### Checkpoint: Integration

- [ ] `pnpm compile` 通过
- [ ] `pnpm lint` 通过
- [ ] 相关测试通过

### Phase 3: Review

- [ ] Task 5: 安全与简化复核
  - Acceptance: 不读取 workspace 外文件、不采集完整 diff、不新增依赖，代码保持小函数
  - Verify: `git diff` 人工复核

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Git 命令在非 Git workspace 失败 | Agent 初始化失败 | 捕获错误并输出降级文本 |
| 目录扫描过大 | prompt 膨胀或变慢 | 限制 3 层并过滤大型目录 |
| `AGENTS.md` 含敏感内容 | 内容进入模型上下文 | 只读取项目根文件，避免父目录个人指令；不额外读取其他文件 |
| 全量 VS Code 测试慢或环境敏感 | 验证耗时 | 优先跑新增测试与 compile/lint；全量失败时说明原因 |

## Open Questions

- 无。当前 scope 已确认。
