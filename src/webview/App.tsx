import React, { useState, useCallback, useEffect } from 'react';
import { XProvider } from '@ant-design/x';
import { ConfigProvider, theme } from 'antd';
import type { ExtensionEvent } from '../shared/protocol';
import { createUserMessage } from '../shared/protocol';
import ChatPanel from './components/ChatPanel';

// ============================================================
// UI 层消息类型
// ============================================================
export interface UIMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  isStreaming: boolean;
  isError?: boolean;
}

// ============================================================
// VS Code webview API
// ============================================================
const vscodeApi = acquireVsCodeApi();

// ============================================================
// App
// ============================================================
const App: React.FC = () => {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [isAgentThinking, setIsAgentThinking] = useState(false);

  useEffect(() => {
    const handler = (event: MessageEvent<ExtensionEvent>): void => {
      const msg = event.data;
      // 验证消息来源：忽略非结构化消息
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'token-delta': {
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant' && last.isStreaming) {
              const updated = [...prev];
              updated[updated.length - 1] = { ...last, content: last.content + msg.token };
              return updated;
            }
            const newMsg: UIMessage = {
              id: msg.messageId,
              role: 'assistant',
              content: msg.token,
              isStreaming: true,
            };
            return [...prev, newMsg];
          });
          break;
        }

        case 'reasoning-delta': {
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant' && last.isStreaming) {
              const updated = [...prev];
              updated[updated.length - 1] = {
                ...last,
                reasoning: (last.reasoning || '') + msg.token,
              };
              return updated;
            }
            const newMsg: UIMessage = {
              id: msg.messageId,
              role: 'assistant',
              content: '',
              reasoning: msg.token,
              isStreaming: true,
            };
            return [...prev, newMsg];
          });
          break;
        }

        case 'message-complete': {
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant' && last.isStreaming) {
              const updated = [...prev];
              updated[updated.length - 1] = { ...last, isStreaming: false, content: msg.fullText };
              return updated;
            }
            return prev;
          });
          setIsAgentThinking(false);
          break;
        }

        case 'agent-error': {
          setMessages((prev) => [
            ...prev,
            {
              id: `error_${Date.now()}`,
              role: 'assistant' as const,
              content: msg.message,
              isStreaming: false,
              isError: true,
            },
          ]);
          setIsAgentThinking(false);
          break;
        }

        case 'agent-status': {
          setIsAgentThinking(msg.status === 'thinking');
          break;
        }
      }
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  const handleSend = useCallback((text: string) => {
    const userMsg = createUserMessage(text);
    setMessages((prev) => [
      ...prev,
      {
        id: userMsg.id,
        role: 'user',
        content: userMsg.content,
        isStreaming: false,
      },
    ]);
    setIsAgentThinking(true);
    vscodeApi.postMessage({ type: 'user-message', text });
  }, []);

  return (
    <ConfigProvider
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: '#8b5cf6',
          colorBgContainer: '#131824',
          colorBgElevated: '#1a2030',
          colorText: '#e6edf3',
          colorTextSecondary: '#8b949e',
          colorBorder: '#30363d',
          borderRadius: 6,
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Inter', sans-serif",
        },
      }}
    >
      <XProvider>
        <ChatPanel messages={messages} isAgentThinking={isAgentThinking} onSend={handleSend} />
      </XProvider>
    </ConfigProvider>
  );
};

export default App;
