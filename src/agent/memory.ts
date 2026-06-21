import * as fsAsync from 'fs/promises';
import * as path from 'path';

// ============================================================
// 常量
// ============================================================
export const MEMORY_DIR = '.mini-claude/memory';
const MEMORY_INDEX = 'MEMORY.md';
const MAX_CONTENT_LENGTH = 2000;
const MAX_NAME_LENGTH = 64;
const VALID_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ============================================================
// 类型
// ============================================================
export type MemoryType = 'user' | 'feedback' | 'project' | 'reference';

export interface SaveMemoryParams {
  name: string;
  description: string;
  content: string;
  type: MemoryType;
  why?: string;
  howToApply?: string;
}

// ============================================================
// 校验
// ============================================================
function validateMemoryParams(params: SaveMemoryParams): string | null {
  if (
    !params.name ||
    params.name.length > MAX_NAME_LENGTH ||
    !VALID_NAME_PATTERN.test(params.name)
  ) {
    return `Invalid memory name "${params.name}". Use kebab-case, max ${MAX_NAME_LENGTH} chars (e.g. "no-console-log").`;
  }
  if (!params.description || params.description.trim().length === 0) {
    return 'Memory description is required.';
  }
  if (!params.content || params.content.trim().length === 0) {
    return 'Memory content is required.';
  }
  if (params.content.length > MAX_CONTENT_LENGTH) {
    return `Memory content too long (${params.content.length} chars). Maximum is ${MAX_CONTENT_LENGTH}.`;
  }
  const validTypes: MemoryType[] = ['user', 'feedback', 'project', 'reference'];
  if (!validTypes.includes(params.type)) {
    return `Invalid type "${params.type}". Use one of: ${validTypes.join(', ')}.`;
  }
  return null;
}

// ============================================================
// 文件组装
// ============================================================
function escapeYamlValue(value: string): string {
  // Replace newlines with spaces to prevent YAML structure breakage
  return value.replace(/\n/g, ' ');
}

function assembleMemoryFile(params: SaveMemoryParams): string {
  const frontmatter = [
    '---',
    `name: ${escapeYamlValue(params.name)}`,
    `description: ${escapeYamlValue(params.description)}`,
    'metadata:',
    `  type: ${params.type}`,
    '---',
  ].join('\n');

  const parts = [frontmatter, '', params.content];
  if (params.why) {
    parts.push('', `**Why:** ${params.why}`);
  }
  if (params.howToApply) {
    parts.push('', `**How to apply:** ${params.howToApply}`);
  }
  return parts.join('\n') + '\n';
}

// ============================================================
// INDEX 维护
// ============================================================
async function updateIndexFile(
  memoryDir: string,
  name: string,
  description: string,
): Promise<void> {
  const indexPath = path.join(memoryDir, MEMORY_INDEX);
  const newEntry = `- [${name}](${name}.md) — ${description}`;

  let lines: string[] = [];
  try {
    const existing = await fsAsync.readFile(indexPath, 'utf-8');
    lines = existing.split('\n');
  } catch {
    // MEMORY.md 尚不存在，从空开始
  }

  const linkMarker = `(${name}.md)`;
  const idx = lines.findIndex((l) => l.startsWith('- [') && l.includes(linkMarker));

  if (idx >= 0) {
    lines[idx] = newEntry;
  } else {
    lines.push(newEntry);
  }

  await fsAsync.writeFile(indexPath, lines.join('\n') + '\n', 'utf-8');
}

// ============================================================
// 公开 API
// ============================================================
export async function saveMemory(workspaceRoot: string, params: SaveMemoryParams): Promise<string> {
  const error = validateMemoryParams(params);
  if (error) return error;

  const memoryDir = path.join(workspaceRoot, MEMORY_DIR);
  await fsAsync.mkdir(memoryDir, { recursive: true });

  const fileContent = assembleMemoryFile(params);
  await fsAsync.writeFile(path.join(memoryDir, `${params.name}.md`), fileContent, 'utf-8');
  await updateIndexFile(memoryDir, params.name, params.description);

  return `Memory saved: ${params.name}.md (${params.content.length} chars)`;
}

const MEMORY_SECTION_HEADER = '# Cross-Session Memory';
const EMPTY_MEMORY_SECTION = [
  MEMORY_SECTION_HEADER,
  '',
  'No memories saved yet.',
  'Use the `save_memory` tool to persist important facts, preferences, and conventions across sessions.',
  'Memories will appear here automatically when this session restarts.',
].join('\n');

export async function loadMemories(workspaceRoot: string): Promise<string> {
  const memoryDir = path.join(workspaceRoot, MEMORY_DIR);

  let entries: string[];
  try {
    entries = await fsAsync.readdir(memoryDir);
  } catch {
    return EMPTY_MEMORY_SECTION;
  }

  const memoryFiles = entries.filter((f) => f.endsWith('.md') && f !== MEMORY_INDEX);

  if (memoryFiles.length === 0) {
    return EMPTY_MEMORY_SECTION;
  }

  const results = await Promise.allSettled(
    memoryFiles.sort().map((file) => fsAsync.readFile(path.join(memoryDir, file), 'utf-8')),
  );

  const contents: string[] = [];
  for (const result of results) {
    if (result.status === 'fulfilled') {
      contents.push(result.value.trim());
    }
    // rejected → 文件不可读时跳过，不阻塞 agent 启动
  }

  if (contents.length === 0) {
    return EMPTY_MEMORY_SECTION;
  }

  return [MEMORY_SECTION_HEADER, '', ...contents].join('\n\n');
}
