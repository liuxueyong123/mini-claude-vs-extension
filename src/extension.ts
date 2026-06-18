import * as vscode from 'vscode';

let _panel: vscode.WebviewPanel | undefined;

export function activate(context: vscode.ExtensionContext) {
  console.log('mini-claude is now active');

  const openChat = vscode.commands.registerCommand('mini-claude.openChat', () => {
    if (_panel) {
      // Toggle: close the panel if already open
      _panel.dispose();
      _panel = undefined;
      return;
    }

    _panel = vscode.window.createWebviewPanel(
      'mini-claude.chat',
      'mini-claude Chat',
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      },
    );

    _panel.webview.html = getChatHtml();

    _panel.onDidDispose(() => {
      _panel = undefined;
    });
  });

  context.subscriptions.push(openChat);
}

function getChatHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>mini-claude Chat</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background-color: var(--vscode-editor-background);
      padding: 16px;
      margin: 0;
    }
    .placeholder {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100vh;
      text-align: center;
      opacity: 0.7;
    }
    .placeholder h2 {
      font-size: 14px;
      font-weight: 600;
      margin-bottom: 8px;
    }
    .placeholder p {
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
    }
  </style>
</head>
<body>
  <div class="placeholder">
    <h2>mini-claude</h2>
    <p>AI coding assistant — ready when you are.</p>
  </div>
</body>
</html>`;
}

export function deactivate() {}
