import { tool } from '@langchain/core/tools';
import type { RunnableConfig } from '@langchain/core/runnables';
import { z } from 'zod';
import * as path from 'path';
import * as fsAsync from 'fs/promises';
import * as fsSync from 'fs';
import { exec, execFile } from 'child_process';
import { glob as globFiles } from 'glob';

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

function formatLinesWithNumbers(content: string, offset = 0, limit?: number): string {
  const lines = content.split(/\r?\n/);
  const selectedLines =
    limit === undefined ? lines.slice(offset) : lines.slice(offset, offset + limit);
  return selectedLines.map((line, index) => `${offset + index + 1}: ${line}`).join('\n');
}

type EditFileArgs = {
  filePath: string;
  oldString: string;
  newString: string;
  replaceAll?: boolean;
};

type FileEditPlan =
  | { canEdit: true; updatedContent: string; replacements: number }
  | { canEdit: false; message: string };

function countOccurrences(content: string, search: string): number {
  return content.split(search).length - 1;
}

function planFileEdit(
  content: string,
  oldString: string,
  newString: string,
  replaceAll = false,
): FileEditPlan {
  const replacements = countOccurrences(content, oldString);
  if (replacements === 0) {
    const hint = replaceAll ? '' : ' Consider using write_file instead.';
    return { canEdit: false, message: `Error: old_string not found in file.${hint}` };
  }

  if (!replaceAll && replacements > 1) {
    return {
      canEdit: false,
      message: `Error: old_string is not unique (${replacements} occurrences). Use replace_all option or provide a more specific string.`,
    };
  }

  return {
    canEdit: true,
    updatedContent: replaceAll
      ? content.split(oldString).join(newString)
      : content.replace(oldString, newString),
    replacements: replaceAll ? replacements : 1,
  };
}

function getEditConfirmArgs(args: EditFileArgs): Record<string, unknown> {
  return {
    filePath: args.filePath,
    oldString: args.oldString.slice(0, 200),
    newString: args.newString.slice(0, 200),
    replaceAll: args.replaceAll || false,
  };
}

function formatReplacementCount(count: number): string {
  return `${count} ${count === 1 ? 'replacement' : 'replacements'}`;
}

type GlobArgs = {
  fileGlob?: string;
  searchPath?: string;
  maxResults?: number;
};

type GrepArgs = {
  contentPattern: string;
  fileGlob?: string;
  searchPath?: string;
  maxResults?: number;
};

const SKIPPED_DIRS = new Set(['.git', 'node_modules']);

function normalizeRelativePath(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function applyResultLimit(results: string[], maxResults: number): string[] {
  const selected = results.slice(0, maxResults);
  if (results.length > maxResults) {
    selected.push(`... (${results.length - maxResults} more results)`);
  }
  return selected;
}

async function findFilesByGlob(
  workspaceRoot: string,
  searchPath: string | undefined,
  fileGlob: string | undefined,
): Promise<string[]> {
  const baseDir = searchPath ? validatePath(workspaceRoot, searchPath) : workspaceRoot;
  const basePrefix = normalizeRelativePath(path.relative(workspaceRoot, baseDir));
  const files = await globFiles(fileGlob || '**/*', {
    cwd: baseDir,
    nodir: true,
    ignore: [...SKIPPED_DIRS].map((dir) => `${dir}/**`),
  });

  return files
    .map((file) => normalizeRelativePath(basePrefix ? path.join(basePrefix, file) : file))
    .sort();
}

function grepFiles(
  workspaceRoot: string,
  contentPattern: string,
  files: string[],
): Promise<string> {
  if (files.length === 0) return Promise.resolve('No matches found.');

  return new Promise((resolve) => {
    execFile(
      'grep',
      ['-n', '-H', '-F', contentPattern, ...files],
      { cwd: workspaceRoot, maxBuffer: 1024 * 1024, timeout: 10000 },
      (error, stdout) => {
        if (error && error.code === 1) return resolve('No matches found.');
        if (error) return resolve(`Search error: ${error.message}`);
        resolve(truncate(stdout.trim(), 8000));
      },
    );
  });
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
    async ({ filePath, offset, limit }: { filePath: string; offset?: number; limit?: number }) => {
      const resolved = validatePath(workspaceRoot, filePath);
      const content = await fsAsync.readFile(resolved, 'utf-8');
      return formatLinesWithNumbers(content, offset, limit);
    },
    {
      name: 'read_file',
      description:
        'Read a file from the workspace. Returns line-numbered content. Use offset and limit to read a line range.',
      schema: z.object({
        filePath: z.string().describe('Path to the file'),
        offset: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe('0-based line offset to start from'),
        limit: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe('Maximum number of lines to return. Omit to read all remaining lines'),
      }),
    },
  );

  const glob = tool(
    async ({ fileGlob, searchPath, maxResults }: GlobArgs) => {
      const limit = maxResults || 200;
      const files = await findFilesByGlob(workspaceRoot, searchPath, fileGlob);
      return applyResultLimit(files, limit).join('\n') || 'No files found.';
    },
    {
      name: 'glob',
      description: 'List workspace files matching a file glob pattern.',
      schema: z.object({
        fileGlob: z
          .string()
          .optional()
          .describe('File glob filter, e.g. "src/**/*.ts". Defaults to all workspace files'),
        searchPath: z
          .string()
          .optional()
          .describe('Subdirectory to search, defaults to workspace root'),
        maxResults: z
          .number()
          .int()
          .positive()
          .max(1000)
          .optional()
          .describe('Maximum results, default 200'),
      }),
    },
  );

  const grep = tool(
    async ({ contentPattern, fileGlob, searchPath, maxResults }: GrepArgs) => {
      const limit = maxResults || 200;
      const files = await findFilesByGlob(workspaceRoot, searchPath, fileGlob);
      const result = await grepFiles(workspaceRoot, contentPattern, files);
      if (result === 'No matches found.' || result.startsWith('Search error:')) return result;
      return applyResultLimit(result.split('\n'), limit).join('\n');
    },
    {
      name: 'grep',
      description:
        'Search literal text content inside workspace files, optionally filtered by fileGlob.',
      schema: z.object({
        contentPattern: z.string().min(1).describe('Literal text to search for'),
        fileGlob: z.string().optional().describe('Optional file glob filter, e.g. "src/**/*.ts"'),
        searchPath: z
          .string()
          .optional()
          .describe('Subdirectory to search, defaults to workspace root'),
        maxResults: z
          .number()
          .int()
          .positive()
          .max(1000)
          .optional()
          .describe('Maximum results, default 200'),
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
      description: 'List files and directories at the given path (non-recursive).',
      schema: z.object({
        dirPath: z.string().optional().describe('Directory path, defaults to root'),
      }),
    },
  );

  const listFiles = tool(
    async ({
      dirPath,
      pattern,
      maxDepth,
    }: {
      dirPath?: string;
      pattern?: string;
      maxDepth?: number;
    }) => {
      const target = dirPath ? validatePath(workspaceRoot, dirPath) : workspaceRoot;
      const depthFlag = maxDepth !== undefined ? `-maxdepth ${maxDepth}` : '-maxdepth 3';
      const nameFlag = pattern ? `-name '${pattern.replace(/'/g, "'\\''")}'` : '';
      const command = `find '${target}' ${depthFlag} -not -path '*/node_modules/*' -not -path '*/.git/*' ${nameFlag} -type f -exec ls -lh {} + 2>/dev/null | head -200`;

      return new Promise<string>((resolve) => {
        exec(
          command,
          { maxBuffer: 512 * 1024, timeout: 5000, cwd: workspaceRoot },
          (error, stdout) => {
            if (error && error.code === 1) return resolve('No files found.');
            if (error) return resolve(`List error: ${error.message}`);
            resolve(stdout.trim() || 'No files found.');
          },
        );
      });
    },
    {
      name: 'list_files',
      description:
        'Recursively list files in the workspace. Excludes node_modules and .git. Default max depth is 3.',
      schema: z.object({
        dirPath: z.string().optional().describe('Directory path, defaults to workspace root'),
        pattern: z.string().optional().describe('File name glob pattern, e.g. "*.ts"'),
        maxDepth: z.number().optional().describe('Maximum recursion depth (default: 3)'),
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
      await fsAsync.mkdir(path.dirname(resolved), { recursive: true });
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
    async (args: EditFileArgs, config: RunnableConfig) => {
      const { filePath, oldString, newString, replaceAll } = args;
      const resolved = validatePath(workspaceRoot, filePath);

      if (onConfirm) {
        const approved = await onConfirm(config.runId || '', 'edit_file', getEditConfirmArgs(args));
        if (!approved) return 'User rejected this operation.';
      }

      const content = await fsAsync.readFile(resolved, 'utf-8');
      const editPlan = planFileEdit(content, oldString, newString, replaceAll);

      if (!editPlan.canEdit) return editPlan.message;

      await fsAsync.writeFile(resolved, editPlan.updatedContent, 'utf-8');
      return `File edited: ${path.relative(workspaceRoot, resolved)} (${formatReplacementCount(
        editPlan.replacements,
      )})`;
    },
    {
      name: 'edit_file',
      description:
        'Replace a specific string in a file. The old_string must be unique in the file unless replace_all is set. Requires user confirmation.',
      schema: z.object({
        filePath: z.string().describe('Path to the file to edit'),
        oldString: z.string().min(1).describe('Exact non-empty string to find and replace'),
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

  return { readFile, grep, glob, listDirectory, listFiles, writeFile, editFile, executeCommand };
}

// ============================================================
// 类型
// ============================================================

export type ToolName =
  | 'read_file'
  | 'grep'
  | 'glob'
  | 'list_directory'
  | 'list_files'
  | 'write_file'
  | 'edit_file'
  | 'execute_command';

export const WRITE_TOOLS: ToolName[] = ['write_file', 'edit_file', 'execute_command'];
