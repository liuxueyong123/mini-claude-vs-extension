// ============================================================
// 消息角色
// ============================================================
export type MessageRole = 'user' | 'assistant';

// ============================================================
// 对话消息（agent 内部使用）
// ============================================================
export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  timestamp: number;
}

// ============================================================
// Webview → Extension Host
// ============================================================
export interface UserMessageCommand {
  type: 'user-message';
  text: string;
}

export interface ToolCallConfirmCommand {
  type: 'tool-confirm-response';
  toolCallId: string;
  approved: boolean;
}

export type WebviewCommand = UserMessageCommand | ToolCallConfirmCommand;

// ============================================================
// Extension Host → Webview
// ============================================================
export interface TokenDeltaEvent {
  type: 'token-delta';
  messageId: string;
  token: string;
}

export interface ReasoningDeltaEvent {
  type: 'reasoning-delta';
  messageId: string;
  token: string;
}

export interface MessageCompleteEvent {
  type: 'message-complete';
  messageId: string;
  fullText: string;
}

export interface AgentErrorEvent {
  type: 'agent-error';
  message: string;
}

export interface AgentStatusEvent {
  type: 'agent-status';
  status: 'thinking' | 'idle';
}

export interface ToolCallStartEvent {
  type: 'tool-call-start';
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
}

export interface ToolCallResultEvent {
  type: 'tool-call-result';
  toolCallId: string;
  toolName: string;
  result: string;
  success: boolean;
}

export interface ToolCallConfirmEvent {
  type: 'tool-call-confirm';
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  message: string;
}

export type ExtensionEvent =
  | TokenDeltaEvent
  | ReasoningDeltaEvent
  | MessageCompleteEvent
  | AgentErrorEvent
  | AgentStatusEvent
  | ToolCallStartEvent
  | ToolCallResultEvent
  | ToolCallConfirmEvent;

// ============================================================
// 工具函数
// ============================================================
export function generateId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createUserMessage(text: string): ChatMessage {
  return {
    id: generateId(),
    role: 'user',
    content: text,
    timestamp: Date.now(),
  };
}

export function createAssistantMessage(text: string): ChatMessage {
  return {
    id: generateId(),
    role: 'assistant',
    content: text,
    timestamp: Date.now(),
  };
}
