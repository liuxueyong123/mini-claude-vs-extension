import * as vscode from 'vscode';
import { ChatAgent } from './agent/agent';
import type { ToolConfirmCallback } from './agent/agent';
import type { DeepSeekConfig } from './agent/deepseek';
import { readReferencedFiles } from './agent/context';
import type { WebviewCommand, ExtensionEvent } from './shared/protocol';

const MAX_MESSAGE_LENGTH = 10000;
const CONFIRM_TIMEOUT_MS = 60_000;

let panel: vscode.WebviewPanel | undefined;
let agent: ChatAgent | undefined;
let outputChannel: vscode.OutputChannel | undefined;
const pendingConfirms: Map<string, { resolve: (v: boolean) => void; timeout: NodeJS.Timeout }> =
  new Map();

export function activate(context: vscode.ExtensionContext): void {
  outputChannel = vscode.window.createOutputChannel('mini-claude');
  outputChannel.appendLine('mini-claude activated');

  const openChat = vscode.commands.registerCommand('mini-claude.openChat', () => {
    if (panel) {
      panel.dispose();
      panel = undefined;
      return;
    }
    panel = createChatPanel(context);
  });

  context.subscriptions.push(openChat);
}

function createChatPanel(context: vscode.ExtensionContext): vscode.WebviewPanel {
  const newPanel = vscode.window.createWebviewPanel(
    'mini-claude.chat',
    'mini-claude Chat',
    vscode.ViewColumn.Beside,
    { enableScripts: true, retainContextWhenHidden: true },
  );

  newPanel.webview.html = getWebviewHtml(newPanel.webview, context);

  try {
    agent = createAgent(newPanel.webview);
  } catch (error: unknown) {
    outputChannel?.appendLine(
      `[ERROR] createAgent: ${error instanceof Error ? error.message : String(error)}`,
    );
    post(newPanel.webview, {
      type: 'agent-error',
      message: 'Failed to initialize agent. Check mini-claude Output panel for details.',
    });
  }

  newPanel.webview.onDidReceiveMessage(
    (message: WebviewCommand) => {
      handleMessage(message, newPanel.webview).catch((error: unknown) => {
        outputChannel?.appendLine(
          `[ERROR] handleMessage: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    },
    undefined,
    context.subscriptions,
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('mini-claude.deepseekApiKey')) {
        agent = createAgent(newPanel.webview);
      }
    }),
  );

  newPanel.onDidDispose(() => {
    panel = undefined;
    agent?.clear();
    agent = undefined;
  });

  return newPanel;
}

function createAgent(webview: vscode.Webview): ChatAgent {
  const config = vscode.workspace.getConfiguration('mini-claude');
  const apiKey = config.get<string>('deepseekApiKey', '');
  const agentConfig: DeepSeekConfig = { apiKey };
  const baseURL = config.get<string>('deepseekBaseURL', '');
  if (baseURL) agentConfig.baseURL = baseURL;

  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();

  const onToolConfirm: ToolConfirmCallback = (toolCallId, toolName, args) => {
    post(webview, {
      type: 'tool-call-confirm',
      toolCallId,
      toolName,
      args,
      message: `Allow ${toolName}?`,
    });

    return new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => {
        pendingConfirms.delete(toolCallId);
        outputChannel?.appendLine(`[WARN] Tool confirm timeout: ${toolName} ${toolCallId}`);
        resolve(false);
      }, CONFIRM_TIMEOUT_MS);
      pendingConfirms.set(toolCallId, { resolve, timeout });
    });
  };

  return new ChatAgent(agentConfig, readReferencedFiles, workspaceRoot, onToolConfirm);
}

async function handleMessage(message: WebviewCommand, webview: vscode.Webview): Promise<void> {
  // 工具确认响应：resolved promise to unblock agent
  if (message.type === 'tool-confirm-response') {
    const entry = pendingConfirms.get(message.toolCallId);
    if (entry) {
      clearTimeout(entry.timeout);
      pendingConfirms.delete(message.toolCallId);
      entry.resolve(message.approved);
    }
    return;
  }

  if (message.type !== 'user-message') return;

  const text = message.text?.trim();
  if (!text) {
    post(webview, { type: 'agent-error', message: 'Message cannot be empty.' });
    return;
  }

  if (text.length > MAX_MESSAGE_LENGTH) {
    post(webview, {
      type: 'agent-error',
      message: `Message too long. Maximum ${MAX_MESSAGE_LENGTH} characters.`,
    });
    return;
  }

  const currentAgent = agent;
  if (!currentAgent) {
    post(webview, {
      type: 'agent-error',
      message: 'Agent not initialized. Check API key configuration.',
    });
    return;
  }

  const config = vscode.workspace.getConfiguration('mini-claude');
  const apiKey = config.get<string>('deepseekApiKey', '');
  if (!apiKey) {
    post(webview, {
      type: 'agent-error',
      message: 'DeepSeek API Key not configured.',
    });
    return;
  }

  try {
    for await (const event of currentAgent.streamResponse(text)) {
      switch (event.type) {
        case 'token':
          post(webview, { type: 'token-delta', messageId: 'current', token: event.token! });
          break;
        case 'reasoning':
          post(webview, { type: 'reasoning-delta', messageId: 'current', token: event.token! });
          break;
        case 'complete':
          post(webview, {
            type: 'message-complete',
            messageId: event.messageId!,
            fullText: event.fullText!,
          });
          break;
        case 'status':
          post(webview, { type: 'agent-status', status: event.status! });
          break;
        case 'tool-start':
          post(webview, {
            type: 'tool-call-start',
            toolCallId: event.toolCallId!,
            toolName: event.toolName!,
            args: event.toolArgs || {},
          });
          break;
        case 'tool-result':
          post(webview, {
            type: 'tool-call-result',
            toolCallId: event.toolCallId!,
            toolName: event.toolName!,
            result: event.toolResult || '',
            success: event.toolSuccess || false,
          });
          break;
        case 'tool-confirm':
          post(webview, {
            type: 'tool-call-confirm',
            toolCallId: event.toolCallId!,
            toolName: event.toolName!,
            args: event.toolArgs || {},
            message: `Allow ${event.toolName}?`,
          });
          break;
      }
    }
  } catch (error: unknown) {
    outputChannel?.appendLine(
      `[ERROR] Agent stream: ${error instanceof Error ? error.message : String(error)}`,
    );
    post(webview, {
      type: 'agent-error',
      message: 'An error occurred while processing your request.',
    });
  }
}

function post(webview: vscode.Webview, event: ExtensionEvent): void {
  webview.postMessage(event).then(
    () => {},
    (err: unknown) =>
      outputChannel?.appendLine(
        `[ERROR] postMessage: ${err instanceof Error ? err.message : String(err)}`,
      ),
  );
}

function getWebviewHtml(webview: vscode.Webview, context: vscode.ExtensionContext): string {
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview', 'bundle.js'),
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none';
             style-src ${webview.cspSource} 'unsafe-inline';
             script-src ${webview.cspSource};
             img-src ${webview.cspSource} data: https:;
             font-src ${webview.cspSource};
             object-src 'none';
             base-uri 'none';" />
  <title>mini-claude Chat</title>
</head>
<body>
  <div id="root"></div>
  <script src="${scriptUri}"></script>
</body>
</html>`;
}

export function deactivate(): void {
  panel?.dispose();
  agent?.clear();
  outputChannel?.dispose();
}
