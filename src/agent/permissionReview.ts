import { ToolMessage } from '@langchain/core/messages';
import {
  decideCommandPermission,
  decideFilePermission,
  formatPermissionDenied,
} from './permissions';
import type { PermissionDecision } from './permissions';

export type ReviewToolCall = {
  id?: string;
  name: string;
  args: Record<string, unknown>;
};

export type PendingToolApproval = {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  reason: string;
};

export type ToolReviewResult = {
  allowedToolCalls: ReviewToolCall[];
  deniedMessages: ToolMessage[];
  pendingApprovals: PendingToolApproval[];
};

export type ToolApprovalResult = { approved?: boolean };

export type ToolExecutionReview = {
  executableToolCalls: ReviewToolCall[];
  deniedMessages: ToolMessage[];
};

const ARG_PREVIEW_LENGTH = 200;

function getToolCallId(toolCall: ReviewToolCall): string {
  return toolCall.id || `${toolCall.name}-missing-id`;
}

function truncateValue(value: unknown): unknown {
  if (typeof value === 'string') return value.slice(0, ARG_PREVIEW_LENGTH);
  return value;
}

function truncateArgs(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => [key, truncateValue(value)]),
  );
}

export function createDeniedToolMessage(toolCall: ReviewToolCall, message: string): ToolMessage {
  return new ToolMessage({
    content: message,
    name: toolCall.name,
    tool_call_id: getToolCallId(toolCall),
    status: 'error',
  });
}

export async function decideToolPermission(
  workspaceRoot: string,
  toolCall: ReviewToolCall,
): Promise<PermissionDecision> {
  const args = toolCall.args;

  // MCP tools (prefix mcp_): require user confirmation
  if (toolCall.name.startsWith('mcp_')) {
    return {
      action: 'ask',
      reason: `MCP tool: ${toolCall.name}`,
      confirmArgs: truncateArgs(args),
    };
  }

  switch (toolCall.name) {
    case 'read_file':
      return decideFilePermission(workspaceRoot, 'read', String(args.filePath || ''));
    case 'write_file':
      return decideFilePermission(
        workspaceRoot,
        'write',
        String(args.filePath || ''),
        truncateArgs(args),
      );
    case 'edit_file':
      return decideFilePermission(
        workspaceRoot,
        'write',
        String(args.filePath || ''),
        truncateArgs(args),
      );
    case 'glob':
      return args.searchPath
        ? decideFilePermission(workspaceRoot, 'search', String(args.searchPath))
        : { action: 'allow' };
    case 'grep':
      return args.searchPath
        ? decideFilePermission(workspaceRoot, 'search', String(args.searchPath))
        : { action: 'allow' };
    case 'list_files':
      return args.dirPath
        ? decideFilePermission(workspaceRoot, 'search', String(args.dirPath))
        : { action: 'allow' };
    case 'execute_command':
      return decideCommandPermission(
        workspaceRoot,
        String(args.command || ''),
        typeof args.cwd === 'string' ? args.cwd : undefined,
      );
    case 'save_memory':
      // Always writes to .mini-claude/memory/ — path is not user-controlled
      return decideFilePermission(
        workspaceRoot,
        'write',
        '.mini-claude/memory/',
        truncateArgs(args),
      );
    case 'read_mcp_resource':
      return { action: 'allow' };
    default:
      return { action: 'allow' };
  }
}

export function createPendingApproval(
  toolCall: ReviewToolCall,
  decision: Extract<PermissionDecision, { action: 'ask' }>,
): PendingToolApproval {
  return {
    toolCallId: getToolCallId(toolCall),
    toolName: toolCall.name,
    args: truncateArgs(decision.confirmArgs),
    reason: decision.reason,
  };
}

export async function reviewToolCalls(
  workspaceRoot: string,
  toolCalls: ReviewToolCall[],
): Promise<ToolReviewResult> {
  const allowedToolCalls: ReviewToolCall[] = [];
  const deniedMessages: ToolMessage[] = [];
  const pendingApprovals: PendingToolApproval[] = [];

  for (const toolCall of toolCalls) {
    const decision = await decideToolPermission(workspaceRoot, toolCall);
    if (decision.action === 'allow') {
      allowedToolCalls.push(toolCall);
      continue;
    }

    if (decision.action === 'deny') {
      deniedMessages.push(
        createDeniedToolMessage(toolCall, formatPermissionDenied(decision.reason)),
      );
      continue;
    }

    pendingApprovals.push(createPendingApproval(toolCall, decision));
  }

  return { allowedToolCalls, deniedMessages, pendingApprovals };
}

export async function resolveToolCallsForExecution(
  workspaceRoot: string,
  toolCalls: ReviewToolCall[],
  requestApproval: (approval: PendingToolApproval) => ToolApprovalResult | undefined,
): Promise<ToolExecutionReview> {
  const executableToolCalls: ReviewToolCall[] = [];
  const deniedMessages: ToolMessage[] = [];

  for (const toolCall of toolCalls) {
    const decision = await decideToolPermission(workspaceRoot, toolCall);
    if (decision.action === 'allow') {
      executableToolCalls.push(toolCall);
      continue;
    }

    if (decision.action === 'deny') {
      deniedMessages.push(
        createDeniedToolMessage(toolCall, formatPermissionDenied(decision.reason)),
      );
      continue;
    }

    const approval = requestApproval(createPendingApproval(toolCall, decision));
    if (approval?.approved) {
      executableToolCalls.push(toolCall);
    } else {
      deniedMessages.push(createDeniedToolMessage(toolCall, 'User rejected this operation.'));
    }
  }

  return { executableToolCalls, deniedMessages };
}
