import * as vscode from 'vscode';
import * as path from 'path';

// ============================================================
// 类型
// ============================================================
export type ContextReader = (fileRefs: string[]) => Promise<string>;

// ============================================================
// 默认实现：按需读取 @filepath 引用的文件
// ============================================================

const MAX_LINES_PER_FILE = 200;
const MAX_FILE_REFS = 10;
const MAX_BYTES_PER_FILE = 100 * 1024; // 100KB

/**
 * 解析用户消息中的 @filepath 引用。
 * 只匹配包含文件扩展名或路径分隔符的引用。
 */
export function parseFileReferences(text: string): string[] {
  // 匹配 @path/to/file.ext 或 @file.ext 模式
  const matches = text.match(/@([^\s]*[/.][^\s]+)/g);
  if (!matches) return [];
  return matches.map((m) => m.slice(1));
}

/**
 * 按需读取工作区中被 @filepath 引用的文件。
 * 包含路径遍历保护、文件大小限制和引用数量上限。
 */
export async function readReferencedFiles(fileRefs: string[]): Promise<string> {
  if (fileRefs.length === 0) return '';

  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceFolders) return '';

  const contexts: string[] = [];
  const limitedRefs = fileRefs.slice(0, MAX_FILE_REFS);

  for (const ref of limitedRefs) {
    try {
      // 拒绝包含路径遍历的引用
      if (ref.includes('..') || path.isAbsolute(ref)) continue;

      const uris = await vscode.workspace.findFiles(`**/${ref}`, '**/node_modules/**', 1);

      if (uris.length === 0) continue;

      const fileUri = uris[0];

      // 验证文件在工作区范围内
      const withinWorkspace = workspaceFolders.some((folder) =>
        fileUri.fsPath.startsWith(folder.uri.fsPath + path.sep),
      );
      if (!withinWorkspace) continue;

      const document = await vscode.workspace.openTextDocument(fileUri);

      // 只读取前 MAX_LINES_PER_FILE 行（避免加载超大文件）
      const maxLine = Math.min(document.lineCount - 1, MAX_LINES_PER_FILE - 1);
      if (maxLine < 0) continue;

      const range = new vscode.Range(0, 0, maxLine, document.lineAt(maxLine).text.length);
      const preview = document.getText(range);
      const truncated =
        document.lineCount > MAX_LINES_PER_FILE
          ? `\n... (${document.lineCount - MAX_LINES_PER_FILE} more lines)`
          : '';

      // 截断超大内容
      const safePreview =
        preview.length > MAX_BYTES_PER_FILE
          ? preview.slice(0, MAX_BYTES_PER_FILE) + '\n... (truncated)'
          : preview;

      const relativePath = vscode.workspace.asRelativePath(fileUri);

      contexts.push(
        `### ${relativePath}\n\`\`\`${document.languageId}\n${safePreview}${truncated}\n\`\`\``,
      );
    } catch (error: unknown) {
      console.error(
        `[ContextReader] Failed to read "${ref}":`,
        error instanceof Error ? error.message : String(error),
      );
      continue;
    }
  }

  return contexts.length > 0 ? contexts.join('\n\n') : '';
}
