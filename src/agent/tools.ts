import { tool } from '@langchain/core/tools';
import type { RunnableConfig } from '@langchain/core/runnables';
import { z } from 'zod';
import * as path from 'path';
import * as fsAsync from 'fs/promises';
import { exec, execFile } from 'child_process';
import { glob as globFiles } from 'glob';
import {
  decideCommandPermission,
  decideFilePermission,
  formatPermissionDenied,
  isSecretPath,
  resolveWorkspacePath,
} from './permissions';
import type { PermissionDecision } from './permissions';

function truncate(text: string, maxLen: number): string {
  return text.length > maxLen ? text.slice(0, maxLen) + '\n... (truncated)' : text;
}

const DEFAULT_READ_LIMIT = 1000;
const MAX_READ_LIMIT = 2000;
const MAX_READ_BYTES = 1024 * 1024;
const BINARY_SAMPLE_BYTES = 8192;
const LARGE_FILE_BYTES = 1024 * 1024;
const LARGE_FILE_LINES = 5000;

function getReadLimit(limit?: number): number {
  if (limit === undefined) return DEFAULT_READ_LIMIT;
  return Math.min(limit, MAX_READ_LIMIT);
}

async function isBinaryFile(filePath: string): Promise<boolean> {
  const handle = await fsAsync.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(BINARY_SAMPLE_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, BINARY_SAMPLE_BYTES, 0);
    return buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}

function formatLinesWithNumbers(content: string, offset = 0, limit = DEFAULT_READ_LIMIT): string {
  const lines = content.split(/\r?\n/);
  const selectedLines = lines.slice(offset, offset + limit);
  return selectedLines.map((line, index) => `${offset + index + 1}: ${line}`).join('\n');
}

function truncateToBytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, 'utf-8') <= maxBytes) return { text, truncated: false };

  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(text.slice(0, mid), 'utf-8') <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return { text: text.slice(0, low), truncated: true };
}

function getReadMetadata(
  content: string,
  offset: number,
  limit: number,
  fileSize: number,
  byteTruncated: boolean,
): string {
  const totalLines = content.split(/\r?\n/).length;
  const startLine = totalLines === 0 ? 0 : Math.min(offset + 1, totalLines);
  const endLine = Math.min(offset + limit, totalLines);
  const isTruncated = endLine < totalLines || byteTruncated;
  const nextLimit = Math.min(limit, MAX_READ_LIMIT);
  const metadata = [`Showing lines ${startLine}-${endLine} of ${totalLines}.`];

  if (isTruncated) {
    metadata.unshift('... (truncated)');
    metadata.push(`Use offset=${endLine} limit=${nextLimit} to continue.`);
  }

  if (fileSize > LARGE_FILE_BYTES || totalLines > LARGE_FILE_LINES) {
    metadata.push('Large file detected. Consider grep with fileGlob before reading more.');
  }

  return metadata.join('\n');
}

function formatReadFileResult(
  content: string,
  offset: number,
  limit: number,
  fileSize: number,
): string {
  const numbered = formatLinesWithNumbers(content, offset, limit);
  const visible = truncateToBytes(numbered, MAX_READ_BYTES);
  return `${visible.text}\n\n${getReadMetadata(
    content,
    offset,
    limit,
    fileSize,
    visible.truncated,
  )}`;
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

function getWriteConfirmArgs(filePath: string, content: string): Record<string, unknown> {
  return {
    filePath,
    content: content.slice(0, 200),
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

function getRecursiveFileGlob(pattern: string | undefined): string {
  if (!pattern) return '**/*';
  return pattern.includes('/') ? pattern : `**/${pattern}`;
}

async function findFilesByGlob(
  workspaceRoot: string,
  searchPath: string | undefined,
  fileGlob: string | undefined,
): Promise<string[]> {
  const baseDir = searchPath ? resolveWorkspacePath(workspaceRoot, searchPath) : workspaceRoot;
  const basePrefix = normalizeRelativePath(path.relative(workspaceRoot, baseDir));
  const files = await globFiles(fileGlob || '**/*', {
    cwd: baseDir,
    nodir: true,
    ignore: [...SKIPPED_DIRS].map((dir) => `${dir}/**`),
  });

  return files
    .map((file) => normalizeRelativePath(basePrefix ? path.join(basePrefix, file) : file))
    .filter((file) => !isSecretPath(file))
    .sort();
}

async function confirmPermission(
  decision: PermissionDecision,
  onConfirm: ToolConfirmFn | undefined,
  runId: string,
  toolName: ToolName,
): Promise<string | undefined> {
  if (decision.action === 'deny') return formatPermissionDenied(decision.reason);
  if (decision.action === 'allow') return undefined;
  if (!onConfirm) return formatPermissionDenied('confirmation unavailable');

  const approved = await onConfirm(runId, toolName, decision.confirmArgs);
  return approved ? undefined : 'User rejected this operation.';
}

type AuthorizationResult =
  | { ok: true; resolvedPath: string }
  | { ok: false; message: string };

async function authorizeFilePath(
  workspaceRoot: string,
  toolName: ToolName,
  onConfirm: ToolConfirmFn | undefined,
  runId: string,
  operation: 'read' | 'write' | 'search',
  filePath: string,
  confirmArgs?: Record<string, unknown>,
): Promise<AuthorizationResult> {
  const decision = await decideFilePermission(workspaceRoot, operation, filePath, confirmArgs);
  const permissionError = await confirmPermission(decision, onConfirm, runId, toolName);
  if (permissionError) return { ok: false, message: permissionError };
  return { ok: true, resolvedPath: resolveWorkspacePath(workspaceRoot, filePath) };
}

async function authorizeSearchRoot(
  workspaceRoot: string,
  toolName: ToolName,
  targetPath: string | undefined,
): Promise<AuthorizationResult> {
  if (!targetPath) return { ok: true, resolvedPath: workspaceRoot };
  return authorizeFilePath(workspaceRoot, toolName, undefined, '', 'search', targetPath);
}

async function authorizeCommandCwd(
  workspaceRoot: string,
  onConfirm: ToolConfirmFn | undefined,
  runId: string,
  command: string,
  cwd: string | undefined,
): Promise<AuthorizationResult> {
  const decision = await decideCommandPermission(workspaceRoot, command, cwd);
  const permissionError = await confirmPermission(decision, onConfirm, runId, 'execute_command');
  if (permissionError) return { ok: false, message: permissionError };
  return { ok: true, resolvedPath: cwd ? resolveWorkspacePath(workspaceRoot, cwd) : workspaceRoot };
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
      const authorized = await authorizeFilePath(
        workspaceRoot,
        'read_file',
        undefined,
        '',
        'read',
        filePath,
      );
      if (!authorized.ok) return authorized.message;

      if (await isBinaryFile(authorized.resolvedPath)) {
        return 'Error: file appears to be binary and cannot be read as text.';
      }
      const stats = await fsAsync.stat(authorized.resolvedPath);
      const content = await fsAsync.readFile(authorized.resolvedPath, 'utf-8');
      return formatReadFileResult(content, offset || 0, getReadLimit(limit), stats.size);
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
          .describe('Maximum number of lines to return. Default 1000, hard max 2000'),
      }),
    },
  );

  const glob = tool(
    async ({ fileGlob, searchPath, maxResults }: GlobArgs) => {
      const authorized = await authorizeSearchRoot(workspaceRoot, 'glob', searchPath);
      if (!authorized.ok) return authorized.message;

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
      const authorized = await authorizeSearchRoot(workspaceRoot, 'grep', searchPath);
      if (!authorized.ok) return authorized.message;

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
      const authorized = await authorizeSearchRoot(workspaceRoot, 'list_files', dirPath);
      if (!authorized.ok) return authorized.message;

      const fileGlob = getRecursiveFileGlob(pattern);
      const files = await globFiles(fileGlob, {
        cwd: authorized.resolvedPath,
        nodir: true,
        maxDepth: maxDepth ?? 3,
        ignore: [...SKIPPED_DIRS].map((dir) => `${dir}/**`),
      });
      const basePrefix = normalizeRelativePath(path.relative(workspaceRoot, authorized.resolvedPath));
      const visibleFiles = files
        .map((file) => normalizeRelativePath(basePrefix ? path.join(basePrefix, file) : file))
        .filter((file) => !isSecretPath(file))
        .sort();

      return applyResultLimit(visibleFiles, 200).join('\n') || 'No files found.';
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
      const authorized = await authorizeFilePath(
        workspaceRoot,
        'write_file',
        onConfirm,
        config.runId || '',
        'write',
        filePath,
        getWriteConfirmArgs(filePath, content),
      );
      if (!authorized.ok) return authorized.message;

      await fsAsync.mkdir(path.dirname(authorized.resolvedPath), { recursive: true });
      await fsAsync.writeFile(authorized.resolvedPath, content, 'utf-8');
      return `File written: ${path.relative(workspaceRoot, authorized.resolvedPath)} (${content.length} chars)`;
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
      const authorized = await authorizeFilePath(
        workspaceRoot,
        'edit_file',
        onConfirm,
        config.runId || '',
        'write',
        filePath,
        getEditConfirmArgs(args),
      );
      if (!authorized.ok) return authorized.message;

      const content = await fsAsync.readFile(authorized.resolvedPath, 'utf-8');
      const editPlan = planFileEdit(content, oldString, newString, replaceAll);

      if (!editPlan.canEdit) return editPlan.message;

      await fsAsync.writeFile(authorized.resolvedPath, editPlan.updatedContent, 'utf-8');
      return `File edited: ${path.relative(workspaceRoot, authorized.resolvedPath)} (${formatReplacementCount(editPlan.replacements)})`;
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
      const authorized = await authorizeCommandCwd(
        workspaceRoot,
        onConfirm,
        config.runId || '',
        command,
        cwd,
      );
      if (!authorized.ok) return authorized.message;

      return new Promise<string>((resolve) => {
        exec(
          command,
          { cwd: authorized.resolvedPath, timeout: 30000, maxBuffer: 1024 * 1024 },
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

  return { readFile, grep, glob, listFiles, writeFile, editFile, executeCommand };
}

// ============================================================
// 类型
// ============================================================

export type ToolName =
  | 'read_file'
  | 'grep'
  | 'glob'
  | 'list_files'
  | 'write_file'
  | 'edit_file'
  | 'execute_command';

export const WRITE_TOOLS: ToolName[] = ['write_file', 'edit_file', 'execute_command'];
