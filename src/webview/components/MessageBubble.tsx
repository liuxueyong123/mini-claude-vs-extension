import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { Bubble, ThoughtChain } from '@ant-design/x';
import { XMarkdown } from '@ant-design/x-markdown';
import { Button, Space } from 'antd';
import type { UIMessage, ThinkBlock, ToolCallBlock, PermissionConfirmBlock } from '../types';
import { UserOutlined, CodeOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import type { ContentBlock } from '../types';

interface MessageBubbleProps {
  message: UIMessage;
  onToolConfirm: (toolCallId: string, approved: boolean) => void;
}

function mapToolStatus(status: ToolCallBlock['status']): 'loading' | 'success' | 'error' {
  switch (status) {
    case 'running':
    case 'pending':
      return 'loading';
    case 'done':
      return 'success';
    case 'error':
      return 'error';
  }
}

function mapPermissionStatus(
  status: PermissionConfirmBlock['status'],
): 'loading' | 'success' | 'error' {
  switch (status) {
    case 'awaiting_confirm':
      return 'loading';
    case 'approved':
      return 'success';
    case 'denied':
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
  if (b.type === 'permission-confirm') return `${msgId}-permission-${b.toolCallId}`;
  return `${msgId}-text-${idx}`;
}

const MessageBubble: React.FC<MessageBubbleProps> = ({ message, onToolConfirm }) => {
  const isError = message.isError === true;
  const isUser = message.role === 'user';
  const blocks = message.blocks;
  const prevBlocksRef = useRef(blocks);

  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);

  // Sync expandedKeys when blocks change:
  // - text blocks and awaiting permission blocks → always expanded
  // - awaiting_confirm → approved/denied → auto-collapse
  // - manually expanded blocks are untouched
  useEffect(() => {
    const prev = prevBlocksRef.current;
    const toRemove: string[] = [];
    const toAdd: string[] = [];

    blocks.forEach((b, i) => {
      const key = blockKey(b, i, message.id);
      if (b.type === 'text') toAdd.push(key);
      if (b.type === 'permission-confirm') {
        if (b.status === 'awaiting_confirm') toAdd.push(key);
        const p = prev[i];
        if (
          p?.type === 'permission-confirm' &&
          p.status === 'awaiting_confirm' &&
          b.status !== 'awaiting_confirm'
        ) {
          toRemove.push(key);
        }
      }
    });

    prevBlocksRef.current = blocks;

    if (toRemove.length === 0 && toAdd.length === 0) return;
    setExpandedKeys((prev) => {
      const next = prev.filter((k) => !toRemove.includes(k));
      for (const k of toAdd) {
        if (!next.includes(k)) next.push(k);
      }
      return next;
    });
  }, [blocks, message.id]);

  // Streaming think blocks stay expanded while streaming
  const streamingThinkIds = useMemo(
    () =>
      new Set(
        blocks
          .filter((b): b is ThinkBlock => b.type === 'think' && b.isStreaming)
          .map((b) => `${message.id}-${b.thinkBlockId}`),
      ),
    [blocks, message.id],
  );

  const effectiveExpandedKeys = useMemo(() => {
    const merged = new Set(expandedKeys);
    streamingThinkIds.forEach((id) => merged.add(id));
    return [...merged];
  }, [expandedKeys, streamingThinkIds]);

  const handleExpand = useCallback((keys: string[]) => setExpandedKeys(keys), []);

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

  const thoughtItems = useMemo(() => {
    if (blocks.length === 0) return [];

    return blocks.map((b, idx) => {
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
        return {
          key: blockKey(b, idx, message.id),
          title: b.toolName,
          description: formatArgs(b.args),
          status: mapToolStatus(b.status),
          content: b.result || '',
          collapsible: true,
          blink: b.status === 'running',
        };
      }
      if (b.type === 'permission-confirm') {
        const isAwaiting = b.status === 'awaiting_confirm';
        return {
          key: blockKey(b, idx, message.id),
          title: `Permission required: ${b.toolName}`,
          icon: <SafetyCertificateOutlined />,
          description: formatArgs(b.args),
          status: mapPermissionStatus(b.status),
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
            b.status === 'approved' ? 'Permission approved.' : 'Permission denied.'
          ),
          collapsible: true,
          blink: isAwaiting,
        };
      }
      return {
        key: blockKey(b, idx, message.id),
        title: 'Output',
        icon: <CodeOutlined />,
        content: <XMarkdown content={b.content} />,
        collapsible: false,
        blink: b.isStreaming,
      };
    });
  }, [blocks, onToolConfirm, message.id]);

  return (
    <div style={containerStyle} className={isError ? 'message-bubble--error' : undefined}>
      {avatarEl}
      <div style={bubbleWrapperStyle}>
        {thoughtItems.length > 0 ? (
          <ThoughtChain
            items={thoughtItems}
            expandedKeys={effectiveExpandedKeys}
            onExpand={handleExpand}
          />
        ) : (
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
