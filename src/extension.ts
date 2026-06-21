import * as vscode from 'vscode';
import { ChatAgent } from './agent/agent';
import type { DeepSeekConfig } from './agent/deepseek';
import { configureLangSmith } from './agent/deepseek';
import type { WebviewCommand, ExtensionEvent } from './shared/protocol';
import { ExtensionEventType, WebviewCommandType } from './shared/protocol';

export {
  decideFilePermission,
  decideCommandPermission,
  isSecretPath,
  isProtectedPath,
  isDangerousCommand,
} from './agent/permissions';
export {
  reviewToolCalls,
  createDeniedToolMessage,
  resolveToolCallsForExecution,
} from './agent/permissionReview';
export { buildSystemPrompt } from './agent/systemPrompt';
export { scanProject } from './agent/projectScanner';
export {
  splitTurns,
  isSummaryMessage,
  isOverBudget,
  estimateTokens,
  buildCompressionPrompt,
} from './agent/compression';

const MAX_MESSAGE_LENGTH = 10000;
const CONFIRM_TIMEOUT_MS = 60_000;

let panel: vscode.WebviewPanel | undefined;
let agent: ChatAgent | undefined;
let outputChannel: vscode.OutputChannel | undefined;
const pendingConfirms: Map<string, { timeout: ReturnType<typeof setTimeout> }> = new Map();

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
    agent = createAgent();
  } catch (error: unknown) {
    outputChannel?.appendLine(
      `[ERROR] createAgent: ${error instanceof Error ? error.message : String(error)}`,
    );
    post(newPanel.webview, {
      type: ExtensionEventType.AgentError,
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
      if (
        e.affectsConfiguration('mini-claude.deepseekApiKey') ||
        e.affectsConfiguration('mini-claude.langsmithApiKey')
      ) {
        try {
          agent = createAgent();
        } catch (error: unknown) {
          outputChannel?.appendLine(
            `[ERROR] config change createAgent: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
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

function createAgent(): ChatAgent {
  const config = vscode.workspace.getConfiguration('mini-claude');
  const apiKey = config.get<string>('deepseekApiKey', '');
  const agentConfig: DeepSeekConfig = { apiKey };
  const baseURL = config.get<string>('deepseekBaseURL', '');
  if (baseURL) agentConfig.baseURL = baseURL;

  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();

  configureLangSmith({
    apiKey: config.get<string>('langsmithApiKey', ''),
    project: config.get<string>('langsmithProject', 'mini-claude'),
    endpoint: config.get<string>('langsmithEndpoint', ''),
  });

  return new ChatAgent(agentConfig, workspaceRoot);
}

async function handleMessage(message: WebviewCommand, webview: vscode.Webview): Promise<void> {
  if (message.type === WebviewCommandType.ToolConfirmResponse) {
    const entry = pendingConfirms.get(message.toolCallId);
    if (entry) {
      clearTimeout(entry.timeout);
      pendingConfirms.delete(message.toolCallId);
      const currentAgent = agent;
      if (currentAgent) {
        await forwardAgentEvents(currentAgent.resumeToolConfirm({ approved: message.approved }), webview);
      }
    }
    return;
  }

  if (message.type !== WebviewCommandType.UserMessage) return;

  const text = message.text?.trim();
  if (!text) {
    post(webview, { type: ExtensionEventType.AgentError, message: 'Message cannot be empty.' });
    return;
  }

  if (text.length > MAX_MESSAGE_LENGTH) {
    post(webview, {
      type: ExtensionEventType.AgentError,
      message: `Message too long. Maximum ${MAX_MESSAGE_LENGTH} characters.`,
    });
    return;
  }

  const currentAgent = agent;
  if (!currentAgent) {
    post(webview, {
      type: ExtensionEventType.AgentError,
      message: 'Agent not initialized. Check API key configuration.',
    });
    return;
  }

  const config = vscode.workspace.getConfiguration('mini-claude');
  const apiKey = config.get<string>('deepseekApiKey', '');
  if (!apiKey) {
    post(webview, {
      type: ExtensionEventType.AgentError,
      message: 'DeepSeek API Key not configured.',
    });
    return;
  }

  try {
    await forwardAgentEvents(currentAgent.streamResponse(text), webview);
  } catch (error: unknown) {
    outputChannel?.appendLine(
      `[ERROR] Agent stream: ${error instanceof Error ? error.message : String(error)}`,
    );
    post(webview, {
      type: ExtensionEventType.AgentError,
      message: 'An error occurred while processing your request.',
    });
  }
}

async function forwardAgentEvents(
  events: AsyncGenerator<import('./agent/agent').StreamEvent>,
  webview: vscode.Webview,
): Promise<void> {
  for await (const event of events) {
    switch (event.type) {
      case 'token':
        post(webview, {
          type: ExtensionEventType.TokenDelta,
          messageId: 'current',
          token: event.token!,
        });
        break;
      case 'reasoning':
        post(webview, {
          type: ExtensionEventType.ReasoningDelta,
          messageId: 'current',
          token: event.token!,
          thinkBlockId: event.thinkBlockId || 'block-0',
        });
        break;
      case 'complete':
        post(webview, {
          type: ExtensionEventType.MessageComplete,
          messageId: event.messageId!,
          fullText: event.fullText!,
        });
        break;
      case 'status':
        post(webview, { type: ExtensionEventType.AgentStatus, status: event.status! });
        break;
      case 'tool-start':
        post(webview, {
          type: ExtensionEventType.ToolCallStart,
          toolCallId: event.toolCallId!,
          toolName: event.toolName!,
          args: event.toolArgs || {},
        });
        break;
      case 'tool-result':
        post(webview, {
          type: ExtensionEventType.ToolCallResult,
          toolCallId: event.toolCallId!,
          toolName: event.toolName!,
          result: event.toolResult || '',
          success: event.toolSuccess || false,
        });
        break;
      case 'tool-confirm':
        postToolConfirm(webview, event);
        break;
    }
  }
}

function postToolConfirm(
  webview: vscode.Webview,
  event: import('./agent/agent').StreamEvent,
): void {
  const toolCallId = event.toolCallId!;
  const toolName = event.toolName!;
  post(webview, {
    type: ExtensionEventType.ToolCallConfirm,
    toolCallId,
    toolName,
    args: event.toolArgs || {},
    message: `Allow ${toolName}?`,
  });

  const existing = pendingConfirms.get(toolCallId);
  if (existing) clearTimeout(existing.timeout);

  const timeout = setTimeout(() => {
    pendingConfirms.delete(toolCallId);
    outputChannel?.appendLine(`[WARN] Tool confirm timeout: ${toolName} ${toolCallId}`);
    const currentAgent = agent;
    if (!currentAgent) return;
    forwardAgentEvents(currentAgent.resumeToolConfirm({ approved: false }), webview).catch(
      (error: unknown) => {
        outputChannel?.appendLine(
          `[ERROR] resume timeout: ${error instanceof Error ? error.message : String(error)}`,
        );
      },
    );
  }, CONFIRM_TIMEOUT_MS);
  pendingConfirms.set(toolCallId, { timeout });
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
