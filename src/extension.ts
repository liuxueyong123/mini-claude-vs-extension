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
    // Step 1: focus the chat view
    try {
      await vscode.commands.executeCommand('mini-claude.chatView.focus');
    } catch {
      // View focus failed
    }

    // Step 2: toggle the auxiliary bar (right sidebar) open/closed
    try {
      await vscode.commands.executeCommand('workbench.action.toggleAuxiliaryBar');
    } catch {
      // Auxiliary bar not available in this VS Code version
    }

    // Step 3: prompt to move the view to the secondary sidebar
    // (First-time: user picks "Secondary Side Bar"; subsequent: quick no-op)
    try {
      await vscode.commands.executeCommand('workbench.action.moveFocusedView');
    } catch {
      // Move command not available
    }
  });

  context.subscriptions.push(chatViewRegistration, openChat);
}

export function deactivate() {}
