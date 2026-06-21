import { useEffect, useCallback } from 'react';
import type { ExtensionEvent } from '../../shared/protocol';
import { ExtensionEventType } from '../../shared/protocol';
import type { UIMessage, ContentBlock } from '../types';

type SetMessages = React.Dispatch<React.SetStateAction<UIMessage[]>>;
type SetIsThinking = React.Dispatch<React.SetStateAction<boolean>>;

export function useAgentEvents(setMessages: SetMessages, setIsAgentThinking: SetIsThinking): void {
  const updateLastBlocks = useCallback(
    (updater: (blocks: ContentBlock[]) => ContentBlock[]) => {
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'assistant' && last.isStreaming) {
          const updated = [...prev];
          updated[updated.length - 1] = { ...last, blocks: updater(last.blocks) };
          return updated;
        }
        const newMsg: UIMessage = {
          id: `asst_${Date.now()}`,
          role: 'assistant',
          content: '',
          blocks: updater([]),
          isStreaming: true,
        };
        return [...prev, newMsg];
      });
    },
    [setMessages],
  );

  useEffect(() => {
    const handler = (event: MessageEvent<ExtensionEvent>): void => {
      const msg = event.data;
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case ExtensionEventType.TokenDelta: {
          updateLastBlocks((blocks) => {
            const updated = blocks.map((b) =>
              b.type === 'think' && b.isStreaming ? { ...b, isStreaming: false } : b,
            );

            const lastBlock = updated[updated.length - 1];
            if (lastBlock && lastBlock.type === 'text') {
              return [
                ...updated.slice(0, -1),
                { ...lastBlock, content: lastBlock.content + msg.token },
              ];
            }
            return [...updated, { type: 'text' as const, content: msg.token, isStreaming: true }];
          });
          break;
        }

        case ExtensionEventType.ReasoningDelta: {
          updateLastBlocks((blocks) => {
            const lastBlock = blocks[blocks.length - 1];
            if (
              lastBlock &&
              lastBlock.type === 'think' &&
              lastBlock.thinkBlockId === msg.thinkBlockId
            ) {
              return [
                ...blocks.slice(0, -1),
                { ...lastBlock, content: lastBlock.content + msg.token },
              ];
            }
            return [
              ...blocks,
              {
                type: 'think' as const,
                thinkBlockId: msg.thinkBlockId,
                content: msg.token,
                isStreaming: true,
              },
            ];
          });
          break;
        }

        case ExtensionEventType.MessageComplete: {
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.role === 'assistant' && last.isStreaming) {
              const updated = [...prev];
              const blocks = last.blocks.map((b) => ({ ...b, isStreaming: false }));
              updated[updated.length - 1] = {
                ...last,
                content: msg.fullText,
                blocks,
                isStreaming: false,
              };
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
              blocks: [],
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
          updateLastBlocks((blocks) => [
            ...blocks.map((b) =>
              b.type === 'think' || b.type === 'text' ? { ...b, isStreaming: false } : b,
            ),
            {
              type: 'tool-call' as const,
              toolCallId: msg.toolCallId,
              toolName: msg.toolName,
              args: msg.args,
              status: 'running' as const,
            },
          ]);
          break;
        }

        case ExtensionEventType.ToolCallResult: {
          updateLastBlocks((blocks) =>
            blocks.map((b) =>
              b.type === 'tool-call' && b.toolCallId === msg.toolCallId
                ? {
                    ...b,
                    status: msg.success ? ('done' as const) : ('error' as const),
                    result: msg.result,
                  }
                : b,
            ),
          );
          break;
        }

        case ExtensionEventType.ToolCallConfirm: {
          updateLastBlocks((blocks) => {
            const hasConfirmBlock = blocks.some(
              (b) => b.type === 'permission-confirm' && b.toolCallId === msg.toolCallId,
            );
            if (hasConfirmBlock) {
              return blocks.map((b) =>
                b.type === 'permission-confirm' && b.toolCallId === msg.toolCallId
                  ? { ...b, status: 'awaiting_confirm' as const }
                  : b,
              );
            }

            return [
              ...blocks.map((b) =>
                b.type === 'think' || b.type === 'text' ? { ...b, isStreaming: false } : b,
              ),
              {
                type: 'permission-confirm' as const,
                toolCallId: msg.toolCallId,
                toolName: msg.toolName,
                args: msg.args,
                status: 'awaiting_confirm' as const,
              },
            ];
          });
          break;
        }
      }
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [updateLastBlocks, setMessages, setIsAgentThinking]);
}
