import * as vscode from 'vscode';
import { ChatViewProvider } from './chatViewProvider';

let _viewPlaced = false;

export function activate(context: vscode.ExtensionContext) {
  console.log('mini-claude is now active');

  const chatViewProvider = new ChatViewProvider(context.extensionUri);
  const chatViewRegistration = vscode.window.registerWebviewViewProvider(
    ChatViewProvider.viewType,
    chatViewProvider,
    { webviewOptions: { retainContextWhenHidden: true } },
  );

  const openChat = vscode.commands.registerCommand('mini-claude.openChat', async () => {
    // Step 1: focus the chat view (opens the primary sidebar if needed)
    try {
      await vscode.commands.executeCommand('mini-claude.chatView.focus');
    } catch (e) {
      console.warn('mini-claude: chatView.focus failed:', e);
    }

    // Step 2: prompt to move the view to the secondary sidebar (first time only).
    // Must run while the view is still focused (before toggleAuxiliaryBar),
    // otherwise moveFocusedView reports "There is no view currently focused."
    if (!_viewPlaced) {
      try {
        await vscode.commands.executeCommand('workbench.action.moveFocusedView');
        _viewPlaced = true;
      } catch (e) {
        console.warn('mini-claude: moveFocusedView failed:', e);
      }
    }

    // Step 3: toggle the auxiliary bar (right sidebar) open/closed
    try {
      await vscode.commands.executeCommand('workbench.action.toggleAuxiliaryBar');
    } catch (e) {
      console.warn('mini-claude: toggleAuxiliaryBar failed:', e);
    }
  });

  context.subscriptions.push(chatViewRegistration, openChat);
}

export function deactivate() {}
