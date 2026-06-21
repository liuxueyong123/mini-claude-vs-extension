// ============================================================
// ContentBlock 类型 — UI 层消息块
// ============================================================
export interface ThinkBlock {
  type: 'think';
  thinkBlockId: string;
  content: string;
  isStreaming: boolean;
}

export interface TextBlock {
  type: 'text';
  content: string;
  isStreaming: boolean;
}

export interface ToolCallBlock {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  result?: string;
  status: 'pending' | 'running' | 'done' | 'error';
}

export interface PermissionConfirmBlock {
  type: 'permission-confirm';
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  status: 'awaiting_confirm' | 'approved' | 'denied';
}

export type ContentBlock = ThinkBlock | TextBlock | ToolCallBlock | PermissionConfirmBlock;

// ============================================================
// UIMessage — UI 层消息
// ============================================================
export interface UIMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  blocks: ContentBlock[];
  isStreaming: boolean;
  isError?: boolean;
}
