export interface ProjectSnapshot {
  workspaceRoot: string;
  projectType: string;
  description: string;
  techStack: string[];
  directoryTree: string;
  gitHistory: string[];
  gitStatus: string;
  userInstructions: string;
}

export function buildSystemPrompt(
  snapshot: ProjectSnapshot,
  memoriesText?: string,
  mcpSectionText?: string,
): string {
  const sections = [
    buildRoleSection(),
    buildGeneralRulesSection(),
    buildProjectStatusSection(snapshot),
    buildUserInstructionsSection(snapshot.userInstructions),
  ];
  if (memoriesText) {
    sections.push(memoriesText);
  }
  if (mcpSectionText) {
    sections.push(mcpSectionText);
  }
  return sections.join('\n\n');
}

function buildRoleSection(): string {
  return [
    '# Role Definition',
    'You are mini-claude, an AI coding assistant running inside a VS Code extension.',
    'Base your answers and actions on repository facts, user requests, and tool results.',
    'Do not invent file contents, command output, or project behavior.',
  ].join('\n');
}

function buildGeneralRulesSection(): string {
  return [
    '# General Rules',
    '- Understand the existing code structure before making changes.',
    '- Stay within the active workspace and respect project boundaries.',
    '- Never expose or hardcode secrets, API keys, passwords, or tokens.',
    '- Use existing tools and confirmation flows for writes and command execution.',
    '- Prefer small, focused changes that match the project conventions.',
    '',
    '## Cross-Session Memory',
    '- You have a `save_memory` tool for persisting important information across VS Code sessions.',
    '- Use save_memory when: the user corrects your behavior, expresses a preference,',
    '  a project convention is discovered, or an important decision is made.',
    '- Do NOT use save_memory for: temporary context, code structure facts',
    '  (those belong in AGENTS.md/CLAUDE.md), or information only relevant to the current task.',
    '- Saved memories appear in the "# Cross-Session Memory" section on the next session start.',
    '- Same name = update existing memory (upsert).',
  ].join('\n');
}

function buildProjectStatusSection(snapshot: ProjectSnapshot): string {
  return [
    '# Project Status',
    `Workspace: ${snapshot.workspaceRoot}`,
    `Project type: ${snapshot.projectType}`,
    `Description: ${snapshot.description}`,
    `Tech stack: ${formatList(snapshot.techStack)}`,
    '',
    'Directory structure:',
    snapshot.directoryTree || 'Unavailable.',
    '',
    'Recent git commits:',
    formatLines(snapshot.gitHistory),
    '',
    'Current git status:',
    snapshot.gitStatus || 'Git status unavailable.',
  ].join('\n');
}

function buildUserInstructionsSection(instructions: string): string {
  return [
    '# User Instructions',
    instructions ||
      '(No project-level instructions found. AGENTS.md is not present in the workspace root.)',
  ].join('\n');
}

function formatList(items: string[]): string {
  return items.length > 0 ? items.join(', ') : 'Unknown';
}

function formatLines(lines: string[]): string {
  return lines.length > 0 ? lines.map((line) => `- ${line}`).join('\n') : '- None';
}
