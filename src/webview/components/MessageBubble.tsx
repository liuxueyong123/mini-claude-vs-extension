import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { Bubble, ThoughtChain } from '@ant-design/x';
import { XMarkdown } from '@ant-design/x-markdown';
import { Button, Space } from 'antd';
import type { UIMessage, ThinkBlock, ToolCallBlock } from '../types';
import { UserOutlined, CodeOutlined } from '@ant-design/icons';
import type { ContentBlock } from '../types';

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

function blockKey(b: ContentBlock, idx: number, msgId: string): string {
  if (b.type === 'think') return `${msgId}-${b.thinkBlockId}`;
  if (b.type === 'tool-call') return `${msgId}-${b.toolCallId}`;
  return `${msgId}-text-${idx}`;
}

const MessageBubble: React.FC<MessageBubbleProps> = ({ message, onToolConfirm }) => {
  const isError = message.isError === true;
  const isUser = message.role === 'user';
  const blocks = message.blocks;

  // Text blocks and awaiting-confirm tool blocks always expanded;
  // other tool-call blocks default collapsed.
  const alwaysExpandedKeys = useMemo(
    () =>
      blocks
        .map((b, i) => {
          if (b.type === 'text') return blockKey(b, i, message.id);
          if (b.type === 'tool-call' && b.status === 'awaiting_confirm')
            return blockKey(b, i, message.id);
          return null;
        })
        .filter((k): k is string => k !== null),
    [blocks, message.id],
  );

  const [expandedKeys, setExpandedKeys] = useState<string[]>(alwaysExpandedKeys);

  // Sync auto-expanded keys on change (text blocks + awaiting confirm)
  useEffect(() => {
    setExpandedKeys((prev) => {
      const missing = alwaysExpandedKeys.filter((k) => !prev.includes(k));
      return missing.length > 0 ? [...prev, ...missing] : prev;
    });
  }, [alwaysExpandedKeys]);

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
      setExpandedKeys(keys.filter((k) => !streamingSet.has(k)));
    },
    [streamingThinkIds],
  );

  const avatarEl = isUser ? (
    <div
      style={{
        width: 28,
        height: 28,
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        background: 'rgba(56,139,253,0.18)',
        color: '#58a6ff',
        fontSize: 14,
        border: '1px solid rgba(56,139,253,0.3)',
      }}
    >
      <UserOutlined />
    </div>
  ) : null;

  const containerStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: isUser ? 'row-reverse' : 'row',
    gap: isUser ? 10 : 0,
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

  // Index of the last text block (excluded from chain when message is done)
  const lastTextIdx = useMemo(() => {
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (blocks[i].type === 'text') return i;
    }
    return -1;
  }, [blocks]);

  // Content for XMarkdown: only when done streaming and last block is text
  const lastMarkdownContent = useMemo(() => {
    if (message.isStreaming || lastTextIdx < 0) return null;
    const b = blocks[lastTextIdx];
    return b.type === 'text' ? b.content : null;
  }, [blocks, message.isStreaming, lastTextIdx]);

  // Build ThoughtChain items: think + tool-call + text blocks (except the
  // last text when message is done — it renders as XMarkdown below).
  const thoughtItems = useMemo(() => {
    if (blocks.length === 0) return [];

    return blocks
      .map((b, idx) => {
        // When done streaming, skip the last text block (it goes to XMarkdown)
        if (!message.isStreaming && b.type === 'text' && idx === lastTextIdx) return null;

        if (b.type === 'think') {
          return {
            key: blockKey(b, idx, message.id),
            title: 'Thinking...',
            status: (b.isStreaming ? 'loading' : 'success') as 'loading' | 'success',
            content: b.content,
            collapsible: true,
            blink: b.isStreaming,
          };
        }
        if (b.type === 'tool-call') {
          const isAwaiting = b.status === 'awaiting_confirm';
          return {
            key: blockKey(b, idx, message.id),
            title: b.toolName,
            description: formatArgs(b.args),
            status: mapToolStatus(b.status),
            content: isAwaiting ? (
              <Space style={{ padding: '4px 0' }}>
                <Button
                  size="small"
                  type="primary"
                  onClick={() => onToolConfirm(b.toolCallId, true)}
                >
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
        }
        // text block — plain text
        return {
          key: blockKey(b, idx, message.id),
          title: 'Output',
          icon: <CodeOutlined />,
          content: b.content,
          collapsible: false,
          blink: b.isStreaming,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [blocks, onToolConfirm, message.isStreaming, message.id, lastTextIdx]);

  return (
    <div style={containerStyle} className={isError ? 'message-bubble--error' : undefined}>
      {avatarEl}
      <div style={bubbleWrapperStyle}>
        {thoughtItems.length > 0 ? (
          <>
            <ThoughtChain
              items={thoughtItems}
              expandedKeys={effectiveExpandedKeys}
              onExpand={handleExpand}
            />
            {/* After streaming completes, render the last text block as
                static XMarkdown below the chain. */}
            {lastMarkdownContent && (
              <XMarkdown key={`${message.id}-md`} content={lastMarkdownContent} />
            )}
          </>
        ) : (
          /* User message or error with no blocks */
          <Bubble
            placement={isUser ? 'end' : 'start'}
            shape="corner"
            content={message.content}
            style={{ maxWidth: '100%' }}
          />
        )}
      </div>
    </div>
  );
};

export default MessageBubble;
