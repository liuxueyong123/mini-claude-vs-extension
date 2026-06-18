import * as vscode from 'vscode';
import { ChatViewProvider } from './chatViewProvider';

export function activate(context: vscode.ExtensionContext) {
  console.log('mini-claude is now active');

  const chatViewProvider = new ChatViewProvider(context.extensionUri);
  const chatViewRegistration = vscode.window.registerWebviewViewProvider(
    ChatViewProvider.viewType,
    chatViewProvider,
    { webviewOptions: { retainContextWhenHidden: true } },
  );

  const openChat = vscode.commands.registerCommand('mini-claude.openChat', async () => {
    await vscode.commands.executeCommand('mini-claude.chatView.focus');
  });

  context.subscriptions.push(chatViewRegistration, openChat);
}

export function deactivate() {}
