import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext) {
  console.log('mini-claude is now active');

  const helloWorld = vscode.commands.registerCommand('mini-claude.helloWorld', () => {
    vscode.window.showInformationMessage('Hello from mini-claude!');
  });

  const openChat = vscode.commands.registerCommand('mini-claude.openChat', () => {
    const panel = vscode.window.createWebviewPanel(
      'mini-claude.chat',
      'mini-claude Chat',
      vscode.ViewColumn.Two,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      },
    );

    panel.webview.html = getChatHtml();
  });

  context.subscriptions.push(helloWorld, openChat);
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
