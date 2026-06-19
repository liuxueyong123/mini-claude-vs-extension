import React, { useRef, useEffect } from 'react';
import type { UIMessage } from '../types';
import MessageBubble from './MessageBubble';

interface MessageListProps {
  messages: UIMessage[];
  isAgentThinking: boolean;
  onToolConfirm: (toolCallId: string, approved: boolean) => void;
}

const MessageList: React.FC<MessageListProps> = ({ messages, onToolConfirm }) => {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  if (messages.length === 0) {
    return (
      <div className="message-list">
        <div className="message-list__empty">
          <p style={{ fontSize: 15, fontWeight: 600, color: '#8b949e' }}>mini-claude</p>
          <span style={{ fontSize: 13, color: '#636d7a' }}>Ask anything about your code.</span>
        </div>
        <div ref={bottomRef} />
      </div>
    );
  }

  return (
    <div className="message-list">
      {messages.map((msg) => (
        <MessageBubble key={msg.id} message={msg} onToolConfirm={onToolConfirm} />
      ))}
      <div ref={bottomRef} />
    </div>
  );
};

export default MessageList;
