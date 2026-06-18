import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext) {
  console.log('mini-claude is now active');

  const disposable = vscode.commands.registerCommand('mini-claude.helloWorld', () => {
    vscode.window.showInformationMessage('Hello from mini-claude!');
  });

  context.subscriptions.push(disposable);
}

export function deactivate() {}
