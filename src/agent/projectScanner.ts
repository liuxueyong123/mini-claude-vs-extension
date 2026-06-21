import * as fs from 'fs/promises';
import type { Dirent } from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import type { ProjectSnapshot } from './systemPrompt';

const MAX_TREE_DEPTH = 3;
const SKIPPED_NAMES = new Set([
  '.DS_Store',
  '.git',
  '.vscode',
  '.vscode-test',
  'coverage',
  'dist',
  'node_modules',
  'out',
]);

// ============================================================
// Language definitions (uniform detection + keyword extraction)
// ============================================================

interface LanguageDef {
  language: string;
  indicator: string; // file that signals this language
  keywords: string[]; // well-known tech keywords to look for in config
  extractDescription(content: string): string;
}

const LANGUAGES: LanguageDef[] = [
  {
    language: 'Node.js',
    indicator: 'package.json',
    keywords: [
      'TypeScript',
      'React',
      'Vue',
      'Next.js',
      'Express',
      'Koa',
      'NestJS',
      'Webpack',
      'Vite',
      'Jest',
      'Mocha',
    ],
    extractDescription(content: string): string {
      try {
        const desc = JSON.parse(content).description;
        return desc || '';
      } catch {
        return '';
      }
    },
  },
  {
    language: 'Go',
    indicator: 'go.mod',
    keywords: ['Gin', 'Echo', 'Fiber', 'Chi', 'GORM', 'sqlx', 'pgx', 'gRPC', 'Protobuf'],
    extractDescription(_content: string): string {
      return '';
    },
  },
  {
    language: 'Python',
    indicator: 'pyproject.toml',
    keywords: [
      'Django',
      'Flask',
      'FastAPI',
      'SQLAlchemy',
      'Pydantic',
      'pytest',
      'Celery',
      'NumPy',
      'Pandas',
    ],
    extractDescription(_content: string): string {
      return '';
    },
  },
  {
    language: 'Rust',
    indicator: 'Cargo.toml',
    keywords: ['Serde', 'Tokio', 'Actix', 'Rocket', 'Diesel', 'Axum', 'Clap'],
    extractDescription(_content: string): string {
      return '';
    },
  },
];

// ============================================================
// Scanner
// ============================================================

export async function scanProject(workspaceRoot: string): Promise<ProjectSnapshot> {
  const root = path.resolve(workspaceRoot);
  const lang = await detectLanguage(root);
  const configContent = lang ? await readIndicatorFile(root, lang.indicator) : '';

  return {
    workspaceRoot: root,
    projectType: lang?.language || 'Unknown',
    description: lang ? extractDescription(lang, configContent) : 'No project description found.',
    techStack: lang ? extractKeywords(lang, configContent) : [],
    directoryTree: await safeDirectoryTree(root),
    gitHistory: await getGitHistory(root),
    gitStatus: await getGitStatus(root),
    userInstructions: await readRootInstructions(root),
  };
}

// ============================================================
// Language detection (uniform for all languages)
// ============================================================

async function detectLanguage(root: string): Promise<LanguageDef | null> {
  for (const lang of LANGUAGES) {
    try {
      await fs.access(path.join(root, lang.indicator));
      return lang;
    } catch {
      // indicator file not found, try next language
    }
  }
  return null;
}

async function readIndicatorFile(root: string, indicator: string): Promise<string> {
  try {
    return await fs.readFile(path.join(root, indicator), 'utf8');
  } catch {
    return '';
  }
}

// ============================================================
// Description / tech stack extraction (uniform for all languages)
// ============================================================

function extractDescription(lang: LanguageDef, configContent: string): string {
  const desc = lang.extractDescription(configContent);
  return desc || `A ${lang.language} project.`;
}

function extractKeywords(lang: LanguageDef, configContent: string): string[] {
  const lower = configContent.toLowerCase();
  return lang.keywords.filter((kw) => lower.includes(kw.toLowerCase())).sort();
}

// ============================================================
// AGENTS.md
// ============================================================

async function readRootInstructions(root: string): Promise<string> {
  try {
    return (await fs.readFile(path.join(root, 'AGENTS.md'), 'utf8')).trim();
  } catch {
    return '';
  }
}

// ============================================================
// Directory tree
// ============================================================

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function safeDirectoryTree(root: string): Promise<string> {
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const visible = entries
      .filter((e) => !SKIPPED_NAMES.has(e.name))
      .sort((a, b) => a.name.localeCompare(b.name));

    const lines: string[] = [path.basename(root) + '/'];
    for (let i = 0; i < visible.length; i++) {
      const entry = visible[i];
      const last = i === visible.length - 1;
      const subtree = await buildTree(path.join(root, entry.name), entry, '', last, 1);
      lines.push(...subtree);
    }
    return lines.join('\n') || 'No files found.';
  } catch {
    return 'Directory structure unavailable.';
  }
}

async function buildTree(
  fullPath: string,
  entry: Dirent,
  prefix: string,
  isLast: boolean,
  depth: number,
): Promise<string[]> {
  const branch = isLast ? '└── ' : '├── ';
  const lines: string[] = [];

  if (entry.isDirectory()) {
    lines.push(`${prefix}${branch}${entry.name}/`);

    const children = await fs.readdir(fullPath, { withFileTypes: true });
    const visible = children
      .filter((c) => !SKIPPED_NAMES.has(c.name))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (depth >= MAX_TREE_DEPTH) {
      if (visible.length > 0) {
        lines.push(`${prefix}${isLast ? '    ' : '│   '}(...)`);
      }
      return lines;
    }

    const childPrefix = prefix + (isLast ? '    ' : '│   ');
    for (let i = 0; i < visible.length; i++) {
      const child = visible[i];
      const childLast = i === visible.length - 1;
      const subtree = await buildTree(
        path.join(fullPath, child.name),
        child,
        childPrefix,
        childLast,
        depth + 1,
      );
      lines.push(...subtree);
    }
  } else {
    let size = '';
    try {
      const stat = await fs.stat(fullPath);
      size = ` (${formatSize(stat.size)})`;
    } catch {
      // stat failed, omit size
    }
    lines.push(`${prefix}${branch}${entry.name}${size}`);
  }

  return lines;
}

// ============================================================
// Git
// ============================================================

async function getGitHistory(root: string): Promise<string[]> {
  const result = await execGit(root, ['log', '-5', '--pretty=format:%h %s']);
  if (!result.ok || !result.stdout.trim()) return ['Git history unavailable.'];
  return result.stdout.trim().split('\n');
}

async function getGitStatus(root: string): Promise<string> {
  const branch = await execGit(root, ['branch', '--show-current']);
  const status = await execGit(root, ['status', '--short']);
  if (!branch.ok || !status.ok) return 'Git status unavailable.';

  const branchName = branch.stdout.trim() || 'unknown';
  const shortStatus = status.stdout.trim() || 'clean';
  return `Branch: ${branchName}\nStatus: ${shortStatus}`;
}

function execGit(root: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: root, timeout: 5000, maxBuffer: 128 * 1024 }, (error, stdout) => {
      resolve({ ok: !error, stdout: stdout.toString() });
    });
  });
}
