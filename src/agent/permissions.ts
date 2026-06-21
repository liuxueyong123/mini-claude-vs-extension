import * as fsAsync from 'fs/promises';
import * as path from 'path';

export type FileOperation = 'read' | 'write' | 'search';

export type PermissionDecision =
  | { action: 'allow' }
  | { action: 'ask'; reason: string; confirmArgs: Record<string, unknown> }
  | { action: 'deny'; reason: string };

const PROTECTED_EXACT = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  'package.json',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'webpack.config.js',
  'tsconfig.json',
]);

const PROTECTED_PREFIXES = [
  '.git/',
  '.vscode/',
  '.codex/',
  '.claude/',
  '.agents/',
  '.mini-claude/',
];

const DANGEROUS_PATTERNS: RegExp[] = [
  /rm\s+-rf\s+\//,
  /sudo\b/,
  /chmod\s+777/,
  />\s*\/dev\//,
  /mkfs/,
  /dd\s+if=/,
  /:\(\)\s*\{/, // fork bomb
];

function normalizeForMatch(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function hasPathTraversal(targetPath: string): boolean {
  return targetPath.split(/[\\/]+/).includes('..');
}

function isWithinWorkspace(workspaceRoot: string, targetPath: string): boolean {
  const root = path.resolve(workspaceRoot);
  return targetPath === root || targetPath.startsWith(root + path.sep);
}

export function resolveWorkspacePath(workspaceRoot: string, targetPath: string): string {
  if (hasPathTraversal(targetPath)) {
    throw new Error(`Path traversal rejected: ${targetPath}`);
  }

  const root = path.resolve(workspaceRoot);
  const resolved = path.isAbsolute(targetPath)
    ? path.normalize(targetPath)
    : path.resolve(root, targetPath);
  if (!isWithinWorkspace(root, resolved)) {
    throw new Error(`Path outside workspace: ${targetPath}`);
  }
  return resolved;
}

async function findExistingAncestor(targetPath: string): Promise<string | undefined> {
  let current = targetPath;
  while (current !== path.dirname(current)) {
    try {
      await fsAsync.access(current);
      return current;
    } catch {
      current = path.dirname(current);
    }
  }
  return undefined;
}

async function resolvesInsideWorkspace(
  workspaceRoot: string,
  resolvedPath: string,
): Promise<boolean> {
  const existing = await findExistingAncestor(resolvedPath);
  if (!existing) return false;

  const realRoot = await fsAsync.realpath(workspaceRoot);
  const realExisting = await fsAsync.realpath(existing);
  return isWithinWorkspace(realRoot, realExisting);
}

export function isSecretPath(filePath: string): boolean {
  const normalized = normalizeForMatch(filePath);
  const segments = normalized.split('/');
  const basename = segments.at(-1) || '';

  return (
    segments.includes('.ssh') ||
    basename === '.env' ||
    basename.startsWith('.env.') ||
    basename === 'id_rsa' ||
    basename === 'id_ed25519' ||
    basename.endsWith('.pem') ||
    basename.endsWith('.key')
  );
}

export function isProtectedPath(filePath: string): boolean {
  const normalized = normalizeForMatch(filePath);
  return (
    PROTECTED_EXACT.has(normalized) ||
    PROTECTED_PREFIXES.some(
      (prefix) => normalized === prefix.slice(0, -1) || normalized.startsWith(prefix),
    )
  );
}

export function isDangerousCommand(command: string): boolean {
  return DANGEROUS_PATTERNS.some((pattern) => pattern.test(command));
}

export async function decideFilePermission(
  workspaceRoot: string,
  operation: FileOperation,
  filePath: string,
  confirmArgs: Record<string, unknown> = { filePath },
): Promise<PermissionDecision> {
  if (hasPathTraversal(filePath)) {
    return { action: 'deny', reason: 'path traversal' };
  }

  let resolved: string;
  try {
    resolved = resolveWorkspacePath(workspaceRoot, filePath);
  } catch {
    return { action: 'deny', reason: 'outside workspace' };
  }

  const root = path.resolve(workspaceRoot);
  const relativePath = normalizeForMatch(path.relative(root, resolved));
  if (isSecretPath(relativePath)) {
    return { action: 'deny', reason: 'secret path' };
  }

  if (!(await resolvesInsideWorkspace(root, resolved))) {
    return { action: 'deny', reason: 'outside workspace' };
  }

  if (operation === 'write' && isProtectedPath(relativePath)) {
    return { action: 'ask', reason: 'protected path', confirmArgs };
  }

  return { action: 'allow' };
}

export async function decideCommandPermission(
  workspaceRoot: string,
  command: string,
  cwd?: string,
): Promise<PermissionDecision> {
  if (isDangerousCommand(command)) {
    return { action: 'deny', reason: 'dangerous command' };
  }

  if (cwd) {
    const cwdDecision = await decideFilePermission(workspaceRoot, 'search', cwd, { cwd });
    if (cwdDecision.action === 'deny') return cwdDecision;
  }

  return {
    action: 'ask',
    reason: 'command execution',
    confirmArgs: { command, cwd: cwd || '' },
  };
}

export function formatPermissionDenied(reason: string): string {
  return `Permission denied: ${reason}.`;
}
