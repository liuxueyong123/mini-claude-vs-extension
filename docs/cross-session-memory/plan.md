# Plan: Cross-Session Memory

## Raw Plan Draft

### 文件结构
| 文件 | 操作 | 职责 |
|------|------|------|
| src/agent/memory.ts | 新建 | 记忆文件读写、MEMORY.md 索引维护 |
| src/agent/systemPrompt.ts | 修改 | 接受 memoriesText、添加记忆指引 |
| src/agent/agent.ts | 修改 | getSystemPrompt() 并行加载记忆 |
| src/agent/tools.ts | 修改 | save_memory 工具 + 类型更新 |
| src/agent/permissions.ts | 修改 | .mini-claude/ 加入 PROTECTED_PREFIXES |
| src/agent/permissionReview.ts | 修改 | decideToolPermission 添加 save_memory case |

### 任务分解

**Task 1: src/agent/memory.ts — 记忆读写模块**
- SaveMemoryParams, MemoryType 类型定义
- validateMemoryParams(): kebab-case + 内容 ≤2000 字符
- assembleMemoryFile(): frontmatter + body 组装
- updateIndexFile(): MEMORY.md 索引 upsert
- saveMemory(): 公开写入函数
- loadMemories(): 扫描目录、读取所有 .md、拼接返回

**Task 2: src/agent/systemPrompt.ts — 注入记忆段落**
- buildSystemPrompt() 接受可选 memoriesText 参数
- buildGeneralRulesSection() 添加记忆系统指引

**Task 3: src/agent/agent.ts — 并行加载记忆**
- getSystemPrompt() 改为 Promise.all([scanProject, loadMemories])
- clear() 不重置 systemPromptPromise（设计意图）

**Task 4: src/agent/tools.ts — save_memory 工具**
- 新增 saveMemoryTool、更新 ToolName 类型、更新 WRITE_TOOLS

**Task 5: src/agent/permissions.ts + permissionReview.ts**
- PROTECTED_PREFIXES 添加 .mini-claude/
- decideToolPermission 添加 save_memory case

## Grill Q&A

### Q1: save_memory 调用时弹确认框 vs 自动允许？
**A:** 始终需要确认（和其他写操作一样）。记忆写操作不频繁。

### Q2: clear() 不重置 systemPromptPromise？
**A:** 当前行为可接受——记忆只在首次加载一次。

### Q3: 所有文件读取失败是否抛错误？
**A:** 不抛错误——返回空段落，静默降级。

### Q4: decideToolPermission 硬编码路径是否正确？
**A:** 正确——工具不接受用户路径，总是写入固定目录。

## Final Plan

同原始草案。Grill 审问未触发修订，所有设计决策确认正确。

## Change Summary

无修订。
