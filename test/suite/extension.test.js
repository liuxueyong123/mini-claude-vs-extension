const vscode = require('vscode');
const { expect } = require('chai');

describe('extension', () => {
  it('should activate', async () => {
    const ext = vscode.extensions.getExtension('mini-claude-dev.mini-claude');
    expect(ext).to.not.be.undefined;
    if (ext) {
      await ext.activate();
      expect(ext.isActive).to.be.true;
    }
  });

  it('should register openChat command', async () => {
    const commands = await vscode.commands.getCommands();
    expect(commands).to.include('mini-claude.openChat');
  });

  it('should execute openChat without throwing', async () => {
    // openChat wraps internal VS Code commands in try-catch, so it
    // should never throw even when the auxiliary bar is unavailable.
    await vscode.commands.executeCommand('mini-claude.openChat');
  });
});
