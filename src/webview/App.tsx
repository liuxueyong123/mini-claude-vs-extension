import React, { useState, useCallback, useEffect } from 'react';
import { XProvider } from '@ant-design/x';
import { ConfigProvider, theme } from 'antd';
import type { ExtensionEvent } from '../shared/protocol';
import { createUserMessage, ExtensionEventType, WebviewCommandType } from '../shared/protocol';
import ChatPanel from './components/ChatPanel';

// ============================================================
// UI 层消息类型
// ============================================================
export interface ToolCallUI {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  result?: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'awaiting_confirm';
}

export interface UIMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  isStreaming: boolean;
  isError?: boolean;
  toolCalls?: ToolCallUI[];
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

  const updateToolCalls = useCallback((updater: (tc: ToolCallUI) => ToolCallUI | null) => {
    setMessages((prev) => {
      for (let i = prev.length - 1; i >= 0; i--) {
        if (prev[i].role === 'assistant' && prev[i].toolCalls) {
          const updated = [...prev];
          const newToolCalls = updated[i]
            .toolCalls!.map(updater)
            .filter((tc): tc is ToolCallUI => tc !== null);
          updated[i] = { ...updated[i], toolCalls: newToolCalls };
          return updated;
        }
      }
      return prev;
    });
  }, []);

  useEffect(() => {
    const handler = (event: MessageEvent<ExtensionEvent>): void => {
      const msg = event.data;
      // 验证消息来源：忽略非结构化消息
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case ExtensionEventType.TokenDelta: {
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

        case ExtensionEventType.ReasoningDelta: {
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

        case ExtensionEventType.MessageComplete: {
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

        case ExtensionEventType.AgentError: {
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

        case ExtensionEventType.AgentStatus: {
          setIsAgentThinking(msg.status === 'thinking');
          break;
        }

        case ExtensionEventType.ToolCallStart: {
          appendToolCall(msg.toolCallId, msg.toolName, msg.args, 'running');
          break;
        }

        case ExtensionEventType.ToolCallResult: {
          updateToolCalls((tc) =>
            tc.toolCallId === msg.toolCallId
              ? {
                  ...tc,
                  status: msg.success ? ('done' as const) : ('error' as const),
                  result: msg.result,
                }
              : tc,
          );
          break;
        }

        case ExtensionEventType.ToolCallConfirm: {
          updateToolCalls((tc) =>
            tc.toolCallId === msg.toolCallId ? { ...tc, status: 'awaiting_confirm' as const } : tc,
          );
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
    vscodeApi.postMessage({ type: WebviewCommandType.UserMessage, text });
  }, []);

  const handleToolConfirm = useCallback(
    (toolCallId: string, approved: boolean) => {
      if (approved) {
        updateToolCalls((tc) =>
          tc.toolCallId === toolCallId && tc.status === 'awaiting_confirm'
            ? { ...tc, status: 'running' as const }
            : tc,
        );
      }
      vscodeApi.postMessage({ type: WebviewCommandType.ToolConfirmResponse, toolCallId, approved });
    },
    [updateToolCalls],
  );

  const appendToolCall = useCallback(
    (
      toolCallId: string,
      toolName: string,
      args: Record<string, unknown>,
      status: ToolCallUI['status'],
    ) => {
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'assistant' && last.isStreaming) {
          const updated = [...prev];
          const existing = last.toolCalls || [];
          updated[updated.length - 1] = {
            ...last,
            toolCalls: [...existing, { toolCallId, toolName, args, status }],
          };
          return updated;
        }
        return prev;
      });
    },
    [],
  );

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
