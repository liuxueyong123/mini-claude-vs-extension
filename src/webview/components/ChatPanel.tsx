import React from 'react';
import type { UIMessage } from '../types';
import MessageList from './MessageList';
import InputArea from './InputArea';
import '../styles/chat.css';

interface ChatPanelProps {
  messages: UIMessage[];
  isAgentThinking: boolean;
  onSend: (text: string) => void;
  onToolConfirm: (toolCallId: string, approved: boolean) => void;
}

const ChatPanel: React.FC<ChatPanelProps> = ({
  messages,
  isAgentThinking,
  onSend,
  onToolConfirm,
}) => (
  <div className="chat-panel">
    <MessageList
      messages={messages}
      isAgentThinking={isAgentThinking}
      onToolConfirm={onToolConfirm}
    />
    <InputArea onSend={onSend} disabled={isAgentThinking} />
  </div>
);

export default ChatPanel;
