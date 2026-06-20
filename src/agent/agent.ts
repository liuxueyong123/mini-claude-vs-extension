import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { HumanMessage, SystemMessage, AIMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { Runnable } from '@langchain/core/runnables';
import { createDeepSeekModel, DeepSeekConfig, MAX_TOKENS_ESTIMATE } from './deepseek';
import { createTools } from './tools';
import { scanProject } from './projectScanner';
import { buildSystemPrompt } from './systemPrompt';
import { generateId } from '../shared/protocol';

// ============================================================
// LangGraph State
// ============================================================
const AgentState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({
    reducer: (a, b) => a.concat(b),
    default: () => [],
  }),
});

// ============================================================
// Stream Events
// ============================================================
export interface StreamEvent {
  type:
    | 'token'
    | 'reasoning'
    | 'complete'
    | 'status'
    | 'tool-start'
    | 'tool-result'
    | 'tool-confirm';
  token?: string;
  messageId?: string;
  fullText?: string;
  status?: 'thinking' | 'idle';
  toolCallId?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  toolResult?: string;
  toolSuccess?: boolean;
  thinkBlockId?: string;
}

// ============================================================
// 确认回调
// ============================================================
export type ToolConfirmCallback = (
  toolCallId: string,
  toolName: string,
  args: Record<string, unknown>,
) => Promise<boolean>;

// ============================================================
// ChatAgent
// ============================================================
export class ChatAgent {
  private messages: BaseMessage[] = [];
  private config: DeepSeekConfig;
  private model: Runnable;
  private onToolConfirm?: ToolConfirmCallback;
  private workspaceRoot: string;
  private systemPromptPromise?: Promise<string>;
  private currentToolRunId = '';
  private thinkBlockIndex = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private graph: any;

  constructor(config: DeepSeekConfig, workspaceRoot?: string, onToolConfirm?: ToolConfirmCallback) {
    this.config = config;
    this.workspaceRoot = workspaceRoot || process.cwd();
    this.onToolConfirm = onToolConfirm
      ? (toolCallId, toolName, args) =>
          onToolConfirm(this.currentToolRunId || toolCallId, toolName, args)
      : undefined;

    const tools = createTools(this.workspaceRoot, this.onToolConfirm);
    const toolList = Object.values(tools);
    const toolNode = new ToolNode(toolList);

    this.model = createDeepSeekModel(config).bindTools(toolList);

    this.graph = new StateGraph(AgentState)
      .addNode('agent', async (state) => {
        const response = await this.model.invoke(state.messages);
        return { messages: [response] };
      })
      .addNode('tools', toolNode)
      .addEdge(START, 'agent')
      .addConditionalEdges(
        'agent',
        (state) => {
          const lastMsg = state.messages.at(-1);
          if (
            lastMsg &&
            AIMessage.isInstance(lastMsg) &&
            (lastMsg as AIMessage).tool_calls?.length
          ) {
            return 'tools';
          }
          return '__end__';
        },
        { tools: 'tools', __end__: END },
      )
      .addEdge('tools', 'agent')
      .compile();
  }

  private async buildApiMessages(userText: string): Promise<BaseMessage[]> {
    const systemPrompt = await this.getSystemPrompt();

    const apiMessages: BaseMessage[] = [new SystemMessage(systemPrompt)];
    const systemTokens = systemPrompt.length / 1.8;
    const availableTokens = MAX_TOKENS_ESTIMATE - systemTokens;
    let usedTokens = 0;

    for (let i = this.messages.length - 1; i >= 0; i--) {
      const msg = this.messages[i];
      const msgTokens = (msg.content?.toString().length || 0) / 1.8;
      if (usedTokens + msgTokens > availableTokens * 0.8) break;
      apiMessages.splice(1, 0, msg);
      usedTokens += msgTokens;
    }

    apiMessages.push(new HumanMessage(userText));
    return apiMessages;
  }

  private async getSystemPrompt(): Promise<string> {
    if (!this.systemPromptPromise) {
      this.systemPromptPromise = scanProject(this.workspaceRoot).then(buildSystemPrompt);
    }
    return this.systemPromptPromise;
  }

  async *streamResponse(userText: string): AsyncGenerator<StreamEvent> {
    yield { type: 'status', status: 'thinking' };
    this.thinkBlockIndex = 0;

    const apiMessages = await this.buildApiMessages(userText);

    const userMessageObj = new HumanMessage(userText);
    const assistantId = generateId();
    let fullText = '';
    let hasContent = false;

    try {
      const eventStream = this.graph.streamEvents({ messages: apiMessages }, { version: 'v2' });

      for await (const event of eventStream) {
        if (event.event === 'on_chat_model_stream') {
          const chunk = event.data?.chunk;
          if (!chunk) continue;

          const reasoning =
            chunk.additional_kwargs?.reasoning_content ||
            ((chunk as Record<string, unknown>).reasoning_content as string | undefined);
          if (typeof reasoning === 'string' && reasoning) {
            yield {
              type: 'reasoning',
              token: reasoning,
              thinkBlockId: `block-${this.thinkBlockIndex}`,
            };
          }

          const content = typeof chunk.content === 'string' ? chunk.content : '';
          if (content) {
            hasContent = true;
            fullText += content;
            yield { type: 'token', token: content };
          }
        } else if (event.event === 'on_tool_start') {
          this.currentToolRunId = event.run_id;
          yield {
            type: 'tool-start',
            toolCallId: event.run_id,
            toolName: event.name as string,
            toolArgs:
              ((event.data as Record<string, unknown>)?.input as Record<string, unknown>) || {},
          };
        } else if (event.event === 'on_tool_end') {
          this.currentToolRunId = '';
          this.thinkBlockIndex++;
          const output = (event.data as Record<string, unknown>)?.output;
          yield {
            type: 'tool-result',
            toolCallId: event.run_id,
            toolName: event.name as string,
            toolResult:
              typeof output === 'object' ? JSON.stringify(output, null, 2) : String(output || ''),
            toolSuccess: true,
          };
        } else if (event.event === 'on_tool_error') {
          this.currentToolRunId = '';
          this.thinkBlockIndex++;
          const error = (event.data as Record<string, unknown>)?.error;
          yield {
            type: 'tool-result',
            toolCallId: event.run_id,
            toolName: event.name as string,
            toolResult:
              typeof error === 'object'
                ? JSON.stringify(error, null, 2)
                : String(error || 'Tool execution failed'),
            toolSuccess: false,
          };
        }
      }
    } catch (error: unknown) {
      console.error(
        '[ChatAgent] Stream error:',
        error instanceof Error ? error.message : String(error),
      );
      yield {
        type: 'complete',
        messageId: assistantId,
        fullText: 'Error: An error occurred while generating a response.',
      };
      yield { type: 'status', status: 'idle' };
      return;
    }

    this.messages.push(userMessageObj);
    const finalContent = hasContent ? fullText : '(No response)';
    this.messages.push(new AIMessage(finalContent));

    yield { type: 'complete', messageId: assistantId, fullText: finalContent };
    yield { type: 'status', status: 'idle' };
  }

  clear(): void {
    this.messages = [];
  }

  get messageCount(): number {
    return this.messages.length;
  }
}
