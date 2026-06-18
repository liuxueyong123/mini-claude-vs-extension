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

  it('should register helloWorld command', async () => {
    const commands = await vscode.commands.getCommands();
    expect(commands).to.include('mini-claude.helloWorld');
  });

  it('should register openChat command', async () => {
    const commands = await vscode.commands.getCommands();
    expect(commands).to.include('mini-claude.openChat');
  });
});
