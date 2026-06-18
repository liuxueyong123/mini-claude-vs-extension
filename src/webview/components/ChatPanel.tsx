import React from 'react';
import type { UIMessage } from '../App';
import MessageList from './MessageList';
import InputArea from './InputArea';
import '../styles/chat.css';

interface ChatPanelProps {
  messages: UIMessage[];
  isAgentThinking: boolean;
  onSend: (text: string) => void;
}

const ChatPanel: React.FC<ChatPanelProps> = ({ messages, isAgentThinking, onSend }) => (
  <div className="chat-panel">
    <MessageList messages={messages} isAgentThinking={isAgentThinking} />
    <InputArea onSend={onSend} disabled={isAgentThinking} />
  </div>
);

export default ChatPanel;
