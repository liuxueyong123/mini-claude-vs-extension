const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const extPath = path.resolve(__dirname, '../../dist/extension.js');

describe('System Prompt Context', () => {
  let workspaceRoot;
  let buildSystemPrompt;
  let scanProject;

  before(() => {
    ({ buildSystemPrompt, scanProject } = require(extPath));
  });

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-claude-prompt-'));
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it('builds a stable four-section system prompt', () => {
    const prompt = buildSystemPrompt({
      workspaceRoot: '/test/workspace',
      projectType: 'Node.js',
      description: 'AI coding assistant in VS Code sidebar',
      techStack: ['TypeScript', 'LangGraph'],
      directoryTree: 'src/\n  agent.ts',
      gitHistory: ['abc1234 feat: add scanner'],
      gitStatus: 'Branch: main\nStatus: clean',
      userInstructions: 'Use pnpm only.',
    });

    expect(prompt).to.contain('# Role Definition');
    expect(prompt).to.contain('# General Rules');
    expect(prompt).to.contain('# Project Status');
    expect(prompt).to.contain('Workspace: /test/workspace');
    expect(prompt).to.contain('# User Instructions');
    expect(prompt.indexOf('# Role Definition')).to.be.lessThan(prompt.indexOf('# General Rules'));
    expect(prompt.indexOf('# General Rules')).to.be.lessThan(prompt.indexOf('# Project Status'));
    expect(prompt.indexOf('# Project Status')).to.be.lessThan(
      prompt.indexOf('# User Instructions'),
    );
  });

  it('scans package metadata, root AGENTS.md, and a depth-limited tree', async () => {
    fs.writeFileSync(
      path.join(workspaceRoot, 'package.json'),
      JSON.stringify({
        description: 'AI coding assistant in VS Code sidebar',
        engines: { vscode: '^1.93.0' },
        dependencies: { '@langchain/langgraph': '^1.0.0', react: '^18.0.0' },
        devDependencies: { typescript: '^5.0.0', webpack: '^5.0.0' },
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), 'Root instruction', 'utf8');
    fs.mkdirSync(path.join(workspaceRoot, '.vscode'), { recursive: true });
    fs.writeFileSync(path.join(workspaceRoot, '.vscode', 'settings.json'), '{}', 'utf8');
    fs.mkdirSync(path.join(workspaceRoot, 'src/agent/deep/ignored'), { recursive: true });
    fs.mkdirSync(path.join(workspaceRoot, 'node_modules/pkg'), { recursive: true });
    fs.writeFileSync(path.join(workspaceRoot, 'src/agent/tools.ts'), 'export {};', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'src/agent/deep/file.ts'), 'export {};', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'node_modules/pkg/index.js'), '', 'utf8');

    const snapshot = await scanProject(workspaceRoot);

    expect(snapshot.description).to.equal('AI coding assistant in VS Code sidebar');
    expect(snapshot.projectType).to.equal('Node.js');
    expect(snapshot.techStack).to.include('TypeScript');
    expect(snapshot.techStack).to.include('React');
    expect(snapshot.techStack).to.include('Webpack');
    expect(snapshot.techStack).to.have.lengthOf(3);
    expect(snapshot.userInstructions).to.equal('Root instruction');
    expect(snapshot.directoryTree).to.contain('src/');
    expect(snapshot.directoryTree).to.contain('agent/');
    expect(snapshot.directoryTree).to.contain('tools.ts');
    expect(snapshot.directoryTree).to.not.contain('node_modules');
    expect(snapshot.directoryTree).to.not.contain('.vscode');
    expect(snapshot.directoryTree).to.not.contain('ignored');
    // new tree format: branch characters + file sizes
    expect(snapshot.directoryTree).to.match(/^[^ ]/m); // root line has no prefix
    expect(snapshot.directoryTree).to.contain('(');
    expect(snapshot.directoryTree).to.contain(')');
  });

  it('degrades when AGENTS.md and git metadata are unavailable', async () => {
    fs.writeFileSync(path.join(workspaceRoot, 'package.json'), '{}', 'utf8');

    const snapshot = await scanProject(workspaceRoot);

    expect(snapshot.projectType).to.equal('Node.js');
    expect(snapshot.description).to.equal('A Node.js project.');
    expect(snapshot.techStack).to.deep.equal([]);
    expect(snapshot.userInstructions).to.equal('');
    expect(snapshot.gitHistory[0]).to.contain('Git history unavailable');
    expect(snapshot.gitStatus).to.contain('Git status unavailable');
  });
});
