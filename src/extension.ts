import * as vscode from 'vscode';
import { ChatViewProvider } from './chatViewProvider';

export function activate(context: vscode.ExtensionContext) {
  console.log('mini-claude is now active');

  const helloWorld = vscode.commands.registerCommand('mini-claude.helloWorld', () => {
    vscode.window.showInformationMessage('Hello from mini-claude!');
  });

  const chatViewProvider = new ChatViewProvider(context.extensionUri);
  const chatViewRegistration = vscode.window.registerWebviewViewProvider(
    ChatViewProvider.viewType,
    chatViewProvider,
    { webviewOptions: { retainContextWhenHidden: true } },
  );

  const openChat = vscode.commands.registerCommand('mini-claude.openChat', async () => {
    // Focus the chat view (opens in whichever sidebar the user has placed it)
    await vscode.commands.executeCommand('mini-claude.chatView.focus');
  });

  context.subscriptions.push(helloWorld, chatViewRegistration, openChat);
}

export function deactivate() {}
