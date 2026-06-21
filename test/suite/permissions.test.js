const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const extPath = path.resolve(__dirname, '../../dist/extension.js');

describe('Permission Middleware', () => {
  let workspaceRoot;
  let decideFilePermission;
  let decideCommandPermission;
  let isSecretPath;

  before(() => {
    ({ decideFilePermission, decideCommandPermission, isSecretPath } = require(extPath));
  });

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-claude-permissions-'));
    fs.writeFileSync(path.join(workspaceRoot, 'sample.txt'), 'sample', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'package.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, '.env'), 'TOKEN=secret', 'utf8');
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it('allows ordinary workspace file reads and writes', async () => {
    const readDecision = await decideFilePermission(workspaceRoot, 'read', 'sample.txt');
    const writeDecision = await decideFilePermission(workspaceRoot, 'write', 'src/new.ts');

    expect(readDecision).to.deep.equal({ action: 'allow' });
    expect(writeDecision).to.deep.equal({ action: 'allow' });
  });

  it('asks before protected path writes but allows protected path reads', async () => {
    const readDecision = await decideFilePermission(workspaceRoot, 'read', 'package.json');
    const writeDecision = await decideFilePermission(workspaceRoot, 'write', 'package.json');

    expect(readDecision).to.deep.equal({ action: 'allow' });
    expect(writeDecision.action).to.equal('ask');
    expect(writeDecision.reason).to.equal('protected path');
  });

  it('denies secret path reads and writes', async () => {
    const readDecision = await decideFilePermission(workspaceRoot, 'read', '.env');
    const writeDecision = await decideFilePermission(workspaceRoot, 'write', '.ssh/id_rsa');

    expect(readDecision).to.deep.equal({ action: 'deny', reason: 'secret path' });
    expect(writeDecision).to.deep.equal({ action: 'deny', reason: 'secret path' });
  });

  it('denies path traversal and paths outside the workspace', async () => {
    const traversalDecision = await decideFilePermission(workspaceRoot, 'read', '../outside.txt');
    const outsideDecision = await decideFilePermission(workspaceRoot, 'read', '/etc/passwd');

    expect(traversalDecision).to.deep.equal({ action: 'deny', reason: 'path traversal' });
    expect(outsideDecision).to.deep.equal({ action: 'deny', reason: 'outside workspace' });
  });

  it('denies writes through a symlinked parent outside the workspace', async () => {
    const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-claude-outside-'));
    fs.symlinkSync(outsideRoot, path.join(workspaceRoot, 'linked-outside'), 'dir');

    try {
      const decision = await decideFilePermission(
        workspaceRoot,
        'write',
        'linked-outside/created.txt',
      );

      expect(decision).to.deep.equal({ action: 'deny', reason: 'outside workspace' });
    } finally {
      fs.rmSync(outsideRoot, { recursive: true, force: true });
    }
  });

  it('asks for ordinary commands and denies dangerous commands', async () => {
    const ordinaryDecision = await decideCommandPermission(workspaceRoot, 'pwd');
    const dangerousDecision = await decideCommandPermission(workspaceRoot, 'sudo rm -rf /');

    expect(ordinaryDecision.action).to.equal('ask');
    expect(ordinaryDecision.reason).to.equal('command execution');
    expect(dangerousDecision).to.deep.equal({ action: 'deny', reason: 'dangerous command' });
  });

  it('identifies secret paths for result filtering', () => {
    expect(isSecretPath('.env.local')).to.be.true;
    expect(isSecretPath('nested/.ssh/id_ed25519')).to.be.true;
    expect(isSecretPath('certs/dev.pem')).to.be.true;
    expect(isSecretPath('src/app.ts')).to.be.false;
  });
});

