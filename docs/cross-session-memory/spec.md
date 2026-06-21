# Spec: Cross-Session Memory

## Intent Recap

跨会话记忆功能。项目内 `.mini-claude/memory/` 目录存储，每条记忆一个 frontmatter markdown 文件，`MEMORY.md` 索引。首轮一次性全量注入 system prompt。单一 `save_memory` 工具 upsert 语义。LLM 自主调用。

## Objective

让 mini-claude 在 VS Code 会话之间保持上下文记忆。用户纠正过的偏好、项目约定、重要决策等在下次打开 mini-claude 时自动生效。

### User Stories

- 用户说"不要用 console.log，用 OutputChannel" → LLM 调用 `save_memory` 记录约定 → 下次新会话自动遵循
- 用户表达命名偏好 → LLM 记录 → 后续对话一致应用

## Storage Structure

```
.mini-claude/memory/
├── MEMORY.md          # Index, one link per line
└── <slug>.md          # Single memory file (kebab-case name)
```

### Memory File Format

```markdown
---
name: <kebab-case-slug>
description: <one-line summary>
metadata:
  type: user | feedback | project | reference
---

<memory body>

**Why:** <reason>
**How to apply:** <application guidance>
```

### MEMORY.md Format

```markdown
- [Title](<slug>.md) — One-line description
```

One line per memory. No frontmatter, no body content.

## System Prompt Injection

### Timing

First turn only — when `ChatAgent` has zero messages (`this.messages.length === 0`).

### Mechanism

1. Scan `.mini-claude/memory/` directory
2. Read `MEMORY.md` to confirm valid memory list
3. Read each `<slug>.md` full content
4. Concatenate into a `# Cross-Session Memory` section
5. Append to system prompt

### Edge Cases

| Scenario | Behavior |
|----------|----------|
| Directory doesn't exist | Inject empty section + encourage `save_memory` usage |
| `MEMORY.md` empty/missing | Same as no memories |
| A `<slug>.md` read fails | Skip that file, log to OutputChannel, continue |
| Corrupted frontmatter | Skip, log, continue |

## `save_memory` Tool

### Name

`save_memory`

### Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `name` | string | yes | kebab-case slug, used as filename |
| `description` | string | yes | One-line summary for MEMORY.md index |
| `content` | string | yes | Memory body (without frontmatter or Why/How sections) |
| `type` | enum | yes | `user` \| `feedback` \| `project` \| `reference` |
| `why` | string | no | Why this memory matters |
| `howToApply` | string | no | How to apply this memory |

### Behavior (Upsert)

1. Validate required fields; content ≤ 2000 chars
2. Resolve `.mini-claude/memory/` path under workspace root
3. Ensure directory exists
4. Assemble frontmatter + body markdown
5. Write `<name>.md`
6. Update `MEMORY.md` index (update existing line or append new)
7. Return success with file path

### Permission

Write operation. Goes through existing `decideFilePermission` flow. `.mini-claude/` should be added to `PROTECTED_PREFIXES`.

## System Prompt Memory Guidance

追加到 system prompt 的 General Rules 部分：

- 告知 LLM 记忆系统的存在和 `.mini-claude/memory/` 路径
- 何时使用：用户纠正行为、偏好表达、项目约定发现、重要决策
- 何时不用：临时操作信息、代码结构（应存于 CLAUDE.md）、仅当前会话有效的上下文
- `save_memory` 工具说明

## Error Handling

| Scenario | Behavior |
|----------|----------|
| `.mini-claude/memory/` doesn't exist | Skip injection, empty section |
| Memory file read failure | Skip file, log, continue |
| `save_memory` write failure | Return error to LLM |
| Content > 2000 chars | Return validation error |
| Invalid name (non-kebab-case) | Return validation error |
| Path traversal attempt | Reuse existing protection, reject |

## Out of Scope

- ❌ Vector retrieval / embedding filtering
- ❌ Auto-summarization after conversation
- ❌ `delete_memory` tool (v1)
- ❌ Global cross-project memory
- ❌ Cross-reference `[[link]]` syntax
- ❌ Memory expiration / auto-cleanup
- ❌ Webview memory management UI

## Success Criteria

- [ ] LLM autonomously calls `save_memory` to create memories
- [ ] Existing memories appear in system prompt on new `ChatAgent` instance
- [ ] Same-name `save_memory` calls upsert (update existing)
- [ ] Corrupted memory files don't block agent startup
- [ ] Path traversal protection applies to `.mini-claude/memory/` paths
- [ ] Existing tests still pass
