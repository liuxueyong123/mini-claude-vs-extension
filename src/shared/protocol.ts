// ============================================================
// Event Type 枚举
// ============================================================
export enum ExtensionEventType {
  TokenDelta = 'token-delta',
  ReasoningDelta = 'reasoning-delta',
  MessageComplete = 'message-complete',
  AgentError = 'agent-error',
  AgentStatus = 'agent-status',
  ToolCallStart = 'tool-call-start',
  ToolCallResult = 'tool-call-result',
  ToolCallConfirm = 'tool-call-confirm',
}

export enum WebviewCommandType {
  UserMessage = 'user-message',
  ToolConfirmResponse = 'tool-confirm-response',
}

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
  type: WebviewCommandType.UserMessage;
  text: string;
}

export interface ToolCallConfirmCommand {
  type: WebviewCommandType.ToolConfirmResponse;
  toolCallId: string;
  approved: boolean;
}

export type WebviewCommand = UserMessageCommand | ToolCallConfirmCommand;

// ============================================================
// Extension Host → Webview
// ============================================================
export interface TokenDeltaEvent {
  type: ExtensionEventType.TokenDelta;
  messageId: string;
  token: string;
}

export interface ReasoningDeltaEvent {
  type: ExtensionEventType.ReasoningDelta;
  messageId: string;
  token: string;
  thinkBlockId: string;
}

export interface MessageCompleteEvent {
  type: ExtensionEventType.MessageComplete;
  messageId: string;
  fullText: string;
}

export interface AgentErrorEvent {
  type: ExtensionEventType.AgentError;
  message: string;
}

export interface AgentStatusEvent {
  type: ExtensionEventType.AgentStatus;
  status: 'thinking' | 'idle';
}

export interface ToolCallStartEvent {
  type: ExtensionEventType.ToolCallStart;
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
}

export interface ToolCallResultEvent {
  type: ExtensionEventType.ToolCallResult;
  toolCallId: string;
  toolName: string;
  result: string;
  success: boolean;
}

export interface ToolCallConfirmEvent {
  type: ExtensionEventType.ToolCallConfirm;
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
