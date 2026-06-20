import * as fs from 'fs/promises';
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

async function safeDirectoryTree(root: string): Promise<string> {
  try {
    return (await readDirectoryTree(root, 0)).join('\n') || 'No files found.';
  } catch {
    return 'Directory structure unavailable.';
  }
}

async function readDirectoryTree(dir: string, depth: number): Promise<string[]> {
  if (depth >= MAX_TREE_DEPTH) return [];

  const entries = await fs.readdir(dir, { withFileTypes: true });
  const visibleEntries = entries
    .filter((entry) => !SKIPPED_NAMES.has(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const lines: string[] = [];

  for (const entry of visibleEntries) {
    const indent = '  '.repeat(depth);
    const suffix = entry.isDirectory() ? '/' : '';
    lines.push(`${indent}${entry.name}${suffix}`);
    if (entry.isDirectory()) {
      lines.push(...(await readDirectoryTree(path.join(dir, entry.name), depth + 1)));
    }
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
