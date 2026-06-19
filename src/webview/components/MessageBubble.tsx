import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Bubble, ThoughtChain } from '@ant-design/x';
import { Button, Space } from 'antd';
import type { UIMessage, ThinkBlock, TextBlock, ToolCallBlock } from '../types';
import { UserOutlined, RobotOutlined } from '@ant-design/icons';

interface MessageBubbleProps {
  message: UIMessage;
  onToolConfirm: (toolCallId: string, approved: boolean) => void;
}

function mapToolStatus(status: ToolCallBlock['status']): 'loading' | 'success' | 'error' {
  switch (status) {
    case 'running':
    case 'pending':
    case 'awaiting_confirm':
      return 'loading';
    case 'done':
      return 'success';
    case 'error':
      return 'error';
  }
}

function formatArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args);
  if (entries.length === 0) return '';
  return entries
    .map(([k, v]) => {
      const text = typeof v === 'string' ? v : JSON.stringify(v);
      return `${k}: ${text.slice(0, 80)}`;
    })
    .join(', ');
}

const MessageBubble: React.FC<MessageBubbleProps> = ({ message, onToolConfirm }) => {
  const isError = message.isError === true;
  const isUser = message.role === 'user';
  const blocks = message.blocks;
  const hasBlocks = blocks.length > 0;

  // expandedKeys: tool-call items expanded by default
  const [expandedKeys, setExpandedKeys] = useState<string[]>(() =>
    blocks.filter((b) => b.type === 'tool-call').map((b) => b.toolCallId),
  );

  // Sync new tool-call block IDs into expandedKeys as they arrive
  useEffect(() => {
    const toolIds = blocks.filter((b) => b.type === 'tool-call').map((b) => b.toolCallId);
    setExpandedKeys((prev) => {
      const missing = toolIds.filter((id) => !prev.includes(id));
      return missing.length > 0 ? [...prev, ...missing] : prev;
    });
  }, [blocks]);

  // Auto-expand streaming think blocks
  const streamingThinkIds = useMemo(
    () =>
      blocks
        .filter((b): b is ThinkBlock => b.type === 'think' && b.isStreaming)
        .map((b) => b.thinkBlockId),
    [blocks],
  );

  const effectiveExpandedKeys = useMemo(() => {
    const merged = new Set(expandedKeys);
    streamingThinkIds.forEach((id) => merged.add(id));
    return Array.from(merged);
  }, [expandedKeys, streamingThinkIds]);

  const handleExpand = useCallback(
    (keys: string[]) => {
      const streamingSet = new Set(streamingThinkIds);
      const userControlled = keys.filter((k) => !streamingSet.has(k));
      setExpandedKeys(userControlled);
    },
    [streamingThinkIds],
  );

  const avatarEl = (
    <div
      style={{
        width: 28,
        height: 28,
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        background: isUser ? 'rgba(56,139,253,0.18)' : '#1a2030',
        color: isUser ? '#58a6ff' : '#8b949e',
        fontSize: 14,
        border: isUser ? '1px solid rgba(56,139,253,0.3)' : '1px solid #21262d',
      }}
    >
      {isUser ? <UserOutlined /> : <RobotOutlined />}
    </div>
  );

  const containerStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: isUser ? 'row-reverse' : 'row',
    gap: 10,
    alignItems: 'flex-start',
    maxWidth: '88%',
    alignSelf: isUser ? 'flex-end' : 'flex-start',
    animation: 'messageIn 250ms cubic-bezier(0.16, 1, 0.3, 1)',
  };

  const bubbleWrapperStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    alignItems: isUser ? 'flex-end' : 'flex-start',
    maxWidth: '100%',
  };

  // Build ThoughtChain items from think + tool-call blocks
  const thoughtItems = useMemo(() => {
    if (!hasBlocks) return [];

    return blocks
      .filter((b): b is ThinkBlock | ToolCallBlock => b.type === 'think' || b.type === 'tool-call')
      .map((b) => {
        if (b.type === 'think') {
          return {
            key: b.thinkBlockId,
            title: 'Thinking...',
            status: (b.isStreaming ? 'loading' : 'success') as 'loading' | 'success',
            content: b.content,
            collapsible: true,
            blink: b.isStreaming,
          };
        }
        // tool-call
        const isAwaiting = b.status === 'awaiting_confirm';
        return {
          key: b.toolCallId,
          title: b.toolName,
          description: formatArgs(b.args),
          status: mapToolStatus(b.status),
          content: isAwaiting ? (
            <Space style={{ padding: '4px 0' }}>
              <Button size="small" type="primary" onClick={() => onToolConfirm(b.toolCallId, true)}>
                Allow
              </Button>
              <Button size="small" danger onClick={() => onToolConfirm(b.toolCallId, false)}>
                Deny
              </Button>
            </Space>
          ) : (
            b.result || ''
          ),
          collapsible: true,
          blink: b.status === 'running',
        };
      });
  }, [blocks, hasBlocks, onToolConfirm]);

  // Extract text content from TextBlock
  const textContent = useMemo(() => {
    const textBlock = blocks.find((b): b is TextBlock => b.type === 'text');
    return textBlock?.content || '';
  }, [blocks]);

  const showTextBubble =
    (!hasBlocks && !isError && message.content) || !!textContent || (isError && !hasBlocks);

  return (
    <div style={containerStyle} className={isError ? 'message-bubble--error' : undefined}>
      {avatarEl}
      <div style={bubbleWrapperStyle}>
        {/* ThoughtChain: think + tool-call blocks */}
        {thoughtItems.length > 0 && (
          <ThoughtChain
            items={thoughtItems}
            expandedKeys={effectiveExpandedKeys}
            onExpand={handleExpand}
          />
        )}

        {/* Text bubble */}
        {showTextBubble && (
          <Bubble
            placement={isUser ? 'end' : 'start'}
            shape="corner"
            streaming={message.isStreaming}
            content={textContent || message.content || ''}
            style={{ maxWidth: '100%' }}
          />
        )}
      </div>
    </div>
  );
};

export default MessageBubble;
