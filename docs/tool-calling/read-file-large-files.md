# read_file 大文件读取策略

## 目标

`read_file` 面向 AI 上下文读取，不面向完整文件传输。策略目标是让 agent 能安全浏览代码，同时避免超大文件占满上下文、拖慢 Extension Host，或误读二进制内容。

## 默认行为

- `offset` 是 0-based 行偏移，默认 `0`。
- `limit` 默认 `1000` 行。
- `limit` 单次硬上限是 `2000` 行。
- 返回内容始终带 1-based 行号。
- 返回末尾附带当前读取范围，例如 `Showing lines 1-1000 of 12000.`。

即使调用方不传 `limit`，`read_file` 也不会无限读取完整文件。

## 截断规则

`read_file` 同时使用行数和字节数限制：

| 限制 | 值 | 行为 |
|------|----|------|
| 默认行数 | `1000` | 未传 `limit` 时最多返回 1000 行 |
| 最大行数 | `2000` | 传入更大的 `limit` 会被压到 2000 |
| 最大返回字节 | `1MB` | 单次输出超过 1MB 时按 UTF-8 字节截断 |

发生截断时，返回末尾会包含：

```text
... (truncated)
Showing lines 1-1000 of 12000.
Use offset=1000 limit=1000 to continue.
```

## 二进制文件

读取前会采样文件前 `8KB`。如果采样内容包含 NUL byte，认为文件是二进制文件，并返回：

```text
Error: file appears to be binary and cannot be read as text.
```

这避免把图片、压缩包、可执行文件等内容送入 LLM 上下文。

## 大文件提示

满足以下任一条件时，`read_file` 会在 metadata 中追加大文件提示：

- 文件大小超过 `1MB`
- 文件行数超过 `5000`

提示内容：

```text
Large file detected. Consider grep with fileGlob before reading more.
```

## 推荐工作流

处理大文件时，agent 应优先使用搜索定位，再分页精读：

1. 用 `glob` 找到候选文件。
2. 用 `grep` 搭配 `fileGlob` 搜索关键词。
3. 根据 `grep` 返回的行号，调用 `read_file` 的 `offset` / `limit` 读取附近片段。
4. 如需继续阅读，使用返回的 `Use offset=... limit=... to continue.` 建议读取下一页。

示例：

```text
grep({ contentPattern: "createTools", fileGlob: "src/**/*.ts" })
read_file({ filePath: "src/agent/tools.ts", offset: 250, limit: 120 })
```

## 设计取舍

- 不默认读取完整文件，是为了保护 LLM 上下文和 extension 性能。
- 保留 `offset` / `limit`，让调用方可以显式分页读取。
- 字节硬上限用于处理超长单行文件，补足行数限制的盲区。
- 对二进制文件直接拒绝，比返回乱码更可控。
