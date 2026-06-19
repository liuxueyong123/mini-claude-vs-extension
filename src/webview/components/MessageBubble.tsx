import React, { useState } from 'react';
import { Bubble } from '@ant-design/x';
import type { UIMessage, ToolCallUI } from '../App';
import { UserOutlined, RobotOutlined } from '@ant-design/icons';
import ToolCallCard from './ToolCallCard';

interface MessageBubbleProps {
  message: UIMessage;
  onToolConfirm: (toolCallId: string, approved: boolean) => void;
}

const MessageBubble: React.FC<MessageBubbleProps> = ({ message, onToolConfirm }) => {
  const isError = message.isError === true;
  const hasReasoning = !!message.reasoning;
  const isUser = message.role === 'user';
  const [thinkOpen, setThinkOpen] = useState(true);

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

  return (
    <div style={containerStyle} className={isError ? 'message-bubble--error' : undefined}>
      {avatarEl}
      <div style={bubbleWrapperStyle}>
        {/* Custom Thinking Panel */}
        {(hasReasoning || (message.isStreaming && !message.content)) && (
          <div
            style={{
              marginBottom: 6,
              border: '1px solid #21262d',
              borderRadius: 6,
              background: '#0d1117',
              overflow: 'hidden',
              maxWidth: '100%',
            }}
          >
            <button
              onClick={() => setThinkOpen(!thinkOpen)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 10px',
                border: 'none',
                background: 'transparent',
                color: '#8b949e',
                fontFamily: 'inherit',
                fontSize: 11,
                fontWeight: 500,
                cursor: 'pointer',
                textTransform: 'uppercase',
                letterSpacing: 0.5,
              }}
            >
              <span style={{ fontSize: 10 }}>{thinkOpen ? '▾' : '▸'}</span>
              Thinking
              {message.isStreaming && !message.content && (
                <span
                  style={{
                    display: 'inline-flex',
                    gap: 2,
                    marginLeft: 4,
                  }}
                >
                  <span className="think-dot" style={{ animationDelay: '0s' }}>
                    .
                  </span>
                  <span className="think-dot" style={{ animationDelay: '0.2s' }}>
                    .
                  </span>
                  <span className="think-dot" style={{ animationDelay: '0.4s' }}>
                    .
                  </span>
                </span>
              )}
            </button>
            {thinkOpen && hasReasoning && (
              <div
                style={{
                  padding: '6px 10px 10px',
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: '#8b949e',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  borderTop: '1px solid #21262d',
                  fontFamily: 'inherit',
                }}
              >
                {message.reasoning}
              </div>
            )}
          </div>
        )}

        {/* Tool Call Cards — between thinking and bubble */}
        {message.toolCalls && message.toolCalls.length > 0 && (
          <div className="tool-calls-container">
            {message.toolCalls.map((tc: ToolCallUI) => (
              <ToolCallCard
                key={tc.toolCallId}
                toolCall={tc}
                onConfirm={
                  tc.status === 'awaiting_confirm'
                    ? (approved: boolean) => onToolConfirm(tc.toolCallId, approved)
                    : undefined
                }
              />
            ))}
          </div>
        )}

        {/* Content Bubble */}
        {message.content && (
          <Bubble
            placement={isUser ? 'end' : 'start'}
            shape="corner"
            streaming={message.isStreaming}
            content={message.content || (message.isStreaming ? '' : undefined)}
            style={{ maxWidth: '100%' }}
          />
        )}
      </div>
    </div>
  );
};

export default MessageBubble;
