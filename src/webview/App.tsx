import React, { useState, useCallback } from 'react';
import { XProvider } from '@ant-design/x';
import { ConfigProvider, theme } from 'antd';
import { createUserMessage, WebviewCommandType } from '../shared/protocol';
import type { UIMessage } from './types';
import { useAgentEvents } from './hooks/useAgentEvents';
import ChatPanel from './components/ChatPanel';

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

  useAgentEvents(setMessages, setIsAgentThinking);

  const handleSend = useCallback((text: string) => {
    const userMsg = createUserMessage(text);
    setMessages((prev) => [
      ...prev,
      {
        id: userMsg.id,
        role: 'user',
        content: userMsg.content,
        blocks: [],
        isStreaming: false,
      },
    ]);
    setIsAgentThinking(true);
    vscodeApi.postMessage({ type: WebviewCommandType.UserMessage, text });
  }, []);

  // handleToolConfirm searches from the end because confirm responses
  // arrive asynchronously and the streaming message may have ended.
  const handleToolConfirm = useCallback((toolCallId: string, approved: boolean) => {
    setMessages((prev) => {
      for (let i = prev.length - 1; i >= 0; i--) {
        const msg = prev[i];
        if (msg.role === 'assistant' && msg.isStreaming) {
          const updated = [...prev];
          updated[i] = {
            ...msg,
            blocks: msg.blocks.map((b) =>
              b.type === 'tool-call' &&
              b.toolCallId === toolCallId &&
              b.status === 'awaiting_confirm'
                ? {
                    ...b,
                    status: approved ? ('running' as const) : ('error' as const),
                    ...(approved ? {} : { result: 'Denied by user' }),
                  }
                : b,
            ),
          };
          return updated;
        }
      }
      return prev;
    });
    vscodeApi.postMessage({
      type: WebviewCommandType.ToolConfirmResponse,
      toolCallId,
      approved,
    });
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
        <ChatPanel
          messages={messages}
          isAgentThinking={isAgentThinking}
          onSend={handleSend}
          onToolConfirm={handleToolConfirm}
        />
      </XProvider>
    </ConfigProvider>
  );
};

export default App;
