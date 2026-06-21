# Intent: Cross-Session Memory

## Outcome

mini-claude supports cross-session memory — the LLM autonomously decides when and what to remember during conversation. When a new session starts, previously saved memories are automatically injected into the system prompt.

## User

mini-claude VS Code extension users who want the assistant to remember preferences, conventions, decisions, and feedback across sessions.

## Why Now

Without memory, users must re-state preferences and conventions every time they open mini-claude. This is the top missing capability for making mini-claude feel like a persistent coding partner rather than a stateless chat tool.

## Success

- LLM independently calls `save_memory` during conversation to persist important facts
- On next session start, existing memories appear in the system prompt and influence behavior
- Memory files are human-readable markdown with frontmatter, stored in `.mini-claude/memory/`

## Constraint

- First version: single `save_memory` tool, upsert semantics, full injection at session start
- No vector search, no auto-summarization, no delete tool, no cross-project memory

## Out of Scope

- Embedding / vector retrieval
- Automatic post-conversation summarization
- `delete_memory` tool
- Global cross-project memory
- Memory cross-reference syntax (`[[link]]`)
- Memory expiration / auto-cleanup
- Memory management UI in webview
