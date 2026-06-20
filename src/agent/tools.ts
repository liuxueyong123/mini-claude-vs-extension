import { tool } from '@langchain/core/tools';
import type { RunnableConfig } from '@langchain/core/runnables';
import { z } from 'zod';
import * as path from 'path';
import * as fsAsync from 'fs/promises';
import * as fsSync from 'fs';
import { exec } from 'child_process';

// ============================================================
// 安全校验
// ============================================================

function validatePath(workspaceRoot: string, targetPath: string): string {
  const normalized = path.normalize(targetPath);
  if (normalized.includes('..')) {
    throw new Error(`Path traversal rejected: ${targetPath}`);
  }
  const resolved = path.isAbsolute(normalized)
    ? normalized
    : path.resolve(workspaceRoot, normalized);
  if (
    resolved !== path.resolve(workspaceRoot) &&
    !resolved.startsWith(path.resolve(workspaceRoot) + path.sep)
  ) {
    throw new Error(`Path outside workspace: ${targetPath}`);
  }
  return resolved;
}

const DANGEROUS_PATTERNS: RegExp[] = [
  /rm\s+-rf\s+\//,
  /sudo\b/,
  /chmod\s+777/,
  />\s*\/dev\//,
  /mkfs/,
  /dd\s+if=/,
  /:\(\)\s*\{/, // fork bomb
];

function validateCommand(command: string): void {
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.test(command)) {
      throw new Error(`Dangerous command rejected: ${command.slice(0, 60)}`);
    }
  }
}

function truncate(text: string, maxLen: number): string {
  return text.length > maxLen ? text.slice(0, maxLen) + '\n... (truncated)' : text;
}

// ============================================================
// 工具工厂
// ============================================================

export type ToolConfirmFn = (
  toolCallId: string,
  toolName: string,
  args: Record<string, unknown>,
) => Promise<boolean>;

export function createTools(workspaceRoot: string, onConfirm?: ToolConfirmFn) {
  const readFile = tool(
    async ({ filePath }: { filePath: string }) => {
      const resolved = validatePath(workspaceRoot, filePath);
      const content = await fsAsync.readFile(resolved, 'utf-8');
      const lines = content.split('\n');
      if (lines.length > 2000) {
        return lines.slice(0, 2000).join('\n') + `\n... (${lines.length - 2000} more lines)`;
      }
      return content;
    },
    {
      name: 'read_file',
      description: 'Read a file from the workspace. Returns content (truncated at 2000 lines).',
      schema: z.object({ filePath: z.string().describe('Path to the file') }),
    },
  );

  const searchCode = tool(
    async ({ pattern, searchPath }: { pattern: string; searchPath?: string }) => {
      const baseDir = searchPath ? validatePath(workspaceRoot, searchPath) : workspaceRoot;
      const includes = ['*.ts', '*.tsx', '*.js', '*.jsx', '*.json', '*.css', '*.md']
        .map((t) => `--include="${t}"`)
        .join(' ');
      const safePattern = pattern.replace(/'/g, "'\"'\"'");

      return new Promise<string>((resolve) => {
        exec(
          `grep -rn ${includes} '${safePattern}' "${baseDir}"`,
          { maxBuffer: 1024 * 1024, timeout: 10000, cwd: workspaceRoot },
          (error, stdout) => {
            if (error && error.code === 1) return resolve('No matches found.');
            if (error) return resolve(`Search error: ${error.message}`);
            resolve(truncate(stdout, 8000));
          },
        );
      });
    },
    {
      name: 'search_code',
      description: 'Search for a pattern in workspace code files using grep.',
      schema: z.object({
        pattern: z.string().describe('Search pattern'),
        searchPath: z
          .string()
          .optional()
          .describe('Subdirectory to search, defaults to workspace root'),
      }),
    },
  );

  const listDirectory = tool(
    async ({ dirPath }: { dirPath?: string }) => {
      const target = dirPath ? validatePath(workspaceRoot, dirPath) : workspaceRoot;
      const entries = fsSync.readdirSync(target, { withFileTypes: true });
      return entries
        .map((e: fsSync.Dirent) => `${e.isDirectory() ? '📁' : '📄'} ${e.name}`)
        .join('\n');
    },
    {
      name: 'list_directory',
      description: 'List files and directories at the given path.',
      schema: z.object({
        dirPath: z.string().optional().describe('Directory path, defaults to root'),
      }),
    },
  );

  const writeFile = tool(
    async (
      { filePath, content }: { filePath: string; content: string },
      config: RunnableConfig,
    ) => {
      if (onConfirm) {
        const approved = await onConfirm(config.runId || '', 'write_file', { filePath, content });
        if (!approved) return 'User rejected this operation.';
      }
      const resolved = validatePath(workspaceRoot, filePath);
      await fsAsync.writeFile(resolved, content, 'utf-8');
      return `File written: ${path.relative(workspaceRoot, resolved)} (${content.length} chars)`;
    },
    {
      name: 'write_file',
      description: 'Create or overwrite a file. Requires user confirmation.',
      schema: z.object({
        filePath: z.string().describe('Path to write'),
        content: z.string().describe('File content'),
      }),
    },
  );

  const editFile = tool(
    async (
      {
        filePath,
        oldString,
        newString,
        replaceAll,
      }: { filePath: string; oldString: string; newString: string; replaceAll?: boolean },
      config: RunnableConfig,
    ) => {
      if (onConfirm) {
        const approved = await onConfirm(config.runId || '', 'edit_file', {
          filePath,
          oldString: oldString.slice(0, 200),
          newString: newString.slice(0, 200),
          replaceAll: replaceAll || false,
        });
        if (!approved) return 'User rejected this operation.';
      }
      const resolved = validatePath(workspaceRoot, filePath);
      const content = await fsAsync.readFile(resolved, 'utf-8');

      if (replaceAll) {
        if (!content.includes(oldString)) {
          return `Error: old_string not found in file.`;
        }
        const count = content.split(oldString).length - 1;
        const updated = content.split(oldString).join(newString);
        await fsAsync.writeFile(resolved, updated, 'utf-8');
        return `File edited: ${path.relative(workspaceRoot, resolved)} (${count} replacements)`;
      }

      if (!content.includes(oldString)) {
        return `Error: old_string not found in file. Consider using write_file instead.`;
      }
      const occurrences = content.split(oldString).length - 1;
      if (occurrences > 1) {
        return `Error: old_string is not unique (${occurrences} occurrences). Use replace_all option or provide a more specific string.`;
      }
      const updated = content.replace(oldString, newString);
      await fsAsync.writeFile(resolved, updated, 'utf-8');
      return `File edited: ${path.relative(workspaceRoot, resolved)} (1 replacement)`;
    },
    {
      name: 'edit_file',
      description:
        'Replace a specific string in a file. The old_string must be unique in the file unless replace_all is set. Requires user confirmation.',
      schema: z.object({
        filePath: z.string().describe('Path to the file to edit'),
        oldString: z.string().describe('Exact string to find and replace'),
        newString: z.string().describe('String to replace with'),
        replaceAll: z
          .boolean()
          .optional()
          .describe('Replace all occurrences of old_string (default: false)'),
      }),
    },
  );

  const executeCommand = tool(
    async ({ command, cwd }: { command: string; cwd?: string }, config: RunnableConfig) => {
      if (onConfirm) {
        const approved = await onConfirm(config.runId || '', 'execute_command', {
          command,
          cwd: cwd || '',
        });
        if (!approved) return 'User rejected this operation.';
      }
      validateCommand(command);
      const workDir = cwd ? validatePath(workspaceRoot, cwd) : workspaceRoot;
      return new Promise<string>((resolve) => {
        exec(
          command,
          { cwd: workDir, timeout: 30000, maxBuffer: 1024 * 1024 },
          (error, stdout, stderr) => {
            if (error) {
              resolve(
                `Exit code: ${error.code}\n${truncate(stdout, 4000)}\n${truncate(stderr, 4000)}`,
              );
              return;
            }
            resolve(truncate(stdout + stderr, 8000));
          },
        );
      });
    },
    {
      name: 'execute_command',
      description: 'Execute a shell command. Requires user confirmation. Timeout: 30s.',
      schema: z.object({
        command: z.string().describe('Shell command to run'),
        cwd: z.string().optional().describe('Working directory, defaults to workspace root'),
      }),
    },
  );

  return { readFile, searchCode, listDirectory, writeFile, editFile, executeCommand };
}

// ============================================================
// 类型
// ============================================================

export type ToolName =
  | 'read_file'
  | 'search_code'
  | 'list_directory'
  | 'write_file'
  | 'edit_file'
  | 'execute_command';

export const WRITE_TOOLS: ToolName[] = ['write_file', 'edit_file', 'execute_command'];
