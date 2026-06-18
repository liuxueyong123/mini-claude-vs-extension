const vscode = require('vscode');
const { expect } = require('chai');

describe('ChatAgent Integration', () => {
  it('should have configuration section registered', () => {
    const config = vscode.workspace.getConfiguration('mini-claude');
    expect(config).to.not.be.undefined;
  });

  it('should have deepseekApiKey setting', () => {
    const config = vscode.workspace.getConfiguration('mini-claude');
    const apiKey = config.get('deepseekApiKey');
    expect(typeof apiKey).to.equal('string');
  });

  it('should have deepseekBaseURL setting', () => {
    const config = vscode.workspace.getConfiguration('mini-claude');
    const baseURL = config.get('deepseekBaseURL');
    expect(typeof baseURL).to.equal('string');
  });
});
