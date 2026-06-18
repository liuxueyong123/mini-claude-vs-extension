import * as vscode from 'vscode';
import { ChatViewProvider } from './chatViewProvider';

export function activate(context: vscode.ExtensionContext) {
  console.log('mini-claude is now active');

  const disposable = vscode.commands.registerCommand('mini-claude.helloWorld', () => {
    vscode.window.showInformationMessage('Hello from mini-claude!');
  });

  const chatViewProvider = new ChatViewProvider(context.extensionUri);
  const chatViewRegistration = vscode.window.registerWebviewViewProvider(
    ChatViewProvider.viewType,
    chatViewProvider,
  );

  context.subscriptions.push(disposable, chatViewRegistration);
}

export function deactivate() {}
