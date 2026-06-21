import {
  StateGraph,
  Annotation,
  Command,
  START,
  END,
  interrupt,
  messagesStateReducer,
  REMOVE_ALL_MESSAGES,
} from '@langchain/langgraph';
import { MemorySaver } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { HumanMessage, SystemMessage, AIMessage, RemoveMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { Runnable } from '@langchain/core/runnables';
import { createDeepSeekModel, DeepSeekConfig, createFlashModel } from './deepseek';
import { createTools } from './tools';
import { resolveToolCallsForExecution } from './permissionReview';
import type { PendingToolApproval, ReviewToolCall } from './permissionReview';
import { scanProject } from './projectScanner';
import { buildSystemPrompt } from './systemPrompt';
import { loadMemories } from './memory';
import {
  loadMcpConfig,
  connectMcpServers,
  discoverMcpTools,
  discoverMcpResources,
  createReadResourceTool,
  closeMcpConnections,
  buildMcpSystemPromptSection,
  type McpConnection,
  type McpResourceInfo,
} from './mcp';
import type { StructuredTool } from '@langchain/core/tools';
import {
  compressMessages,
  COMPRESSION_SKIPPED,
  COMPRESSION_TURNS,
  isOverBudget,
} from './compression';
import { generateId } from '../shared/protocol';
import type { ChatOpenAI } from '@langchain/openai';

// ============================================================
// LangGraph State
// ============================================================
const AgentState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({
    reducer: messagesStateReducer,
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

export type ToolConfirmResume = { approved?: boolean };

// ============================================================
// ChatAgent
// ============================================================
export class ChatAgent {
  private messages: BaseMessage[] = [];
  private config: DeepSeekConfig;
  private model!: Runnable;
  private workspaceRoot: string;
  private systemPromptPromise?: Promise<string>;
  private currentToolRunId = '';
  private thinkBlockIndex = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private graph?: any;
  private checkpointer: MemorySaver;
  private flashModel: ChatOpenAI;
  private threadId: string;
  private initialized = false;
  private initPromise: Promise<void>;
  private mcpConnections: McpConnection[] = [];
  private mcpResources: McpResourceInfo[] = [];
  private mcpToolMap: Record<string, StructuredTool> = {};

  constructor(config: DeepSeekConfig, workspaceRoot?: string) {
    this.config = config;
    this.workspaceRoot = workspaceRoot || process.cwd();
    this.flashModel = createFlashModel(config);
    this.checkpointer = new MemorySaver();
    this.threadId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.initPromise = this.ensureInitialized().catch(() => {
      this.initialized = false;
    });
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;

    // 初始化 MCP
    const mcpConfig = await loadMcpConfig(this.workspaceRoot);
    if (mcpConfig) {
      this.mcpConnections = await connectMcpServers(mcpConfig);
      this.mcpToolMap = await discoverMcpTools(this.mcpConnections);
      this.mcpResources = await discoverMcpResources(this.mcpConnections);
      const readResource = createReadResourceTool(this.mcpConnections);
      this.mcpToolMap['read_mcp_resource'] = readResource;
    }

    // 构建工具列表（内置 + MCP）
    const builtinTools = createTools(this.workspaceRoot);
    const allTools = { ...builtinTools, ...this.mcpToolMap };
    const toolList = Object.values(allTools);
    const toolNode = new ToolNode(toolList);

    this.model = createDeepSeekModel(this.config).bindTools(toolList);

    this.graph = new StateGraph(AgentState)
      .addNode('agent', async (state) => {
        const response = await this.model.invoke(state.messages);
        return { messages: [response] };
      })
      .addNode('permission_review', async (state) => this.reviewPermissions(state.messages), {
        ends: ['tools', 'agent'],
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
            return 'permission_review';
          }
          return '__end__';
        },
        { permission_review: 'permission_review', __end__: END },
      )
      .addEdge('tools', 'agent')
      .compile({ checkpointer: this.checkpointer });

    this.initialized = true;
  }

  private copyAiMessageWithToolCalls(message: AIMessage, toolCalls: ReviewToolCall[]): AIMessage {
    return new AIMessage({
      id: message.id,
      content: message.content,
      additional_kwargs: message.additional_kwargs,
      response_metadata: message.response_metadata,
      tool_calls: toolCalls,
    });
  }

  private async reviewPermissions(messages: BaseMessage[]) {
    const lastMsg = messages.at(-1);
    if (!lastMsg || !AIMessage.isInstance(lastMsg) || !lastMsg.tool_calls?.length) {
      return new Command({ goto: 'agent' });
    }

    const toolCalls = lastMsg.tool_calls as ReviewToolCall[];
    const review = await resolveToolCallsForExecution(this.workspaceRoot, toolCalls, (approval) =>
      interrupt<PendingToolApproval, ToolConfirmResume>(approval),
    );

    if (review.executableToolCalls.length > 0) {
      return new Command({
        goto: 'tools',
        update: {
          messages: [this.copyAiMessageWithToolCalls(lastMsg, toolCalls), ...review.deniedMessages],
        },
      });
    }

    return new Command({ goto: 'agent', update: { messages: review.deniedMessages } });
  }

  private async buildApiMessages(userText: string): Promise<BaseMessage[]> {
    // First turn: include system prompt. Subsequent turns: checkpointer has it.
    if (this.messages.length === 0) {
      const systemPrompt = await this.getSystemPrompt();
      return [new SystemMessage(systemPrompt), new HumanMessage(userText)];
    }
    return [new HumanMessage(userText)];
  }

  private async getSystemPrompt(): Promise<string> {
    if (!this.systemPromptPromise) {
      this.systemPromptPromise = (async () => {
        await this.initPromise;
        const [snapshot, memoriesText] = await Promise.all([
          scanProject(this.workspaceRoot),
          loadMemories(this.workspaceRoot),
        ]);
        const mcpSection = buildMcpSystemPromptSection(this.mcpToolMap, this.mcpResources);
        return buildSystemPrompt(snapshot, memoriesText, mcpSection);
      })();
    }
    return this.systemPromptPromise;
  }

  async *streamResponse(userText: string): AsyncGenerator<StreamEvent> {
    await this.initPromise;
    yield { type: 'status', status: 'thinking' };
    this.thinkBlockIndex = 0;

    // Compress checkpointer state BEFORE building input (state is clean).
    // Compression delta (RemoveMessage + new summary) is applied via updateState.
    await this.maybeCompressState();

    const apiMessages = await this.buildApiMessages(userText);

    const userMessageObj = new HumanMessage(userText);
    const assistantId = generateId();
    const streamConfig = {
      configurable: { thread_id: this.threadId },
      version: 'v2' as const,
    };

    try {
      const result = yield* this.streamGraphEvents({ messages: apiMessages }, streamConfig);
      if (result.interrupted) return;

      const finalContent = result.hasContent ? result.fullText : '(No response)';
      yield { type: 'complete', messageId: assistantId, fullText: finalContent };
      yield { type: 'status', status: 'idle' };

      await this.syncMessages(userMessageObj, finalContent);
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
  }

  async *resumeToolConfirm(resume: ToolConfirmResume): AsyncGenerator<StreamEvent> {
    await this.initPromise;
    yield { type: 'status', status: 'thinking' };
    this.thinkBlockIndex = 0;

    const assistantId = generateId();
    const streamConfig = {
      configurable: { thread_id: this.threadId },
      version: 'v2' as const,
    };

    try {
      const result = yield* this.streamGraphEvents(new Command({ resume }), streamConfig);
      if (result.interrupted) return;

      const finalContent = result.hasContent ? result.fullText : '(No response)';
      yield { type: 'complete', messageId: assistantId, fullText: finalContent };
      yield { type: 'status', status: 'idle' };

      await this.syncMessages(undefined, finalContent);
    } catch (error: unknown) {
      console.error(
        '[ChatAgent] Resume error:',
        error instanceof Error ? error.message : String(error),
      );
      yield {
        type: 'complete',
        messageId: assistantId,
        fullText: 'Error: An error occurred while resuming tool confirmation.',
      };
      yield { type: 'status', status: 'idle' };
    }
  }

  private async *streamGraphEvents(
    input: unknown,
    streamConfig: { configurable: { thread_id: string }; version: 'v2' },
  ): AsyncGenerator<StreamEvent, { fullText: string; hasContent: boolean; interrupted: boolean }> {
    let fullText = '';
    let hasContent = false;
    const eventStream = this.graph.streamEvents(input, streamConfig);

    for await (const event of eventStream) {
      const interruptValue = this.getInterruptValue(event);
      if (interruptValue) {
        yield {
          type: 'tool-confirm',
          toolCallId: interruptValue.toolCallId,
          toolName: interruptValue.toolName,
          toolArgs: interruptValue.args,
        };
        yield { type: 'status', status: 'idle' };
        return { fullText, hasContent, interrupted: true };
      }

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

    return { fullText, hasContent, interrupted: false };
  }

  private getInterruptValue(event: unknown): PendingToolApproval | undefined {
    const data = (event as { data?: Record<string, unknown> }).data;
    const chunk = data?.chunk as Record<string, unknown> | undefined;
    const output = data?.output as Record<string, unknown> | undefined;
    const interrupts =
      (chunk?.__interrupt__ as Array<{ value?: PendingToolApproval }> | undefined) ||
      (output?.__interrupt__ as Array<{ value?: PendingToolApproval }> | undefined);
    return interrupts?.[0]?.value;
  }

  private async syncMessages(
    userMessageObj: HumanMessage | undefined,
    finalContent: string,
  ): Promise<void> {
    try {
      const state = await this.graph.getState({
        configurable: { thread_id: this.threadId },
      });
      const msgs: BaseMessage[] = state?.values?.messages ?? [];
      if (msgs.length > 0) {
        this.messages = msgs.filter((m) => !SystemMessage.isInstance(m));
      } else if (userMessageObj) {
        this.messages.push(userMessageObj);
        this.messages.push(new AIMessage(finalContent));
      }
    } catch {
      if (userMessageObj) {
        this.messages.push(userMessageObj);
        this.messages.push(new AIMessage(finalContent));
      }
    }
  }

  // Compress checkpointer state BEFORE sending new message.
  // Clears all state via REMOVE_ALL_MESSAGES, then rebuilds in correct order:
  // [SystemMessage, summary, ack, kept_turns...]
  private async maybeCompressState(): Promise<void> {
    const config = { configurable: { thread_id: this.threadId } };
    const state = await this.graph.getState(config);
    const allMsgs: BaseMessage[] = state?.values?.messages ?? [];
    const systemMsg = allMsgs.find((m) => SystemMessage.isInstance(m));
    const nonSystemMsgs = allMsgs.filter((m) => !SystemMessage.isInstance(m));

    if (nonSystemMsgs.length === 0 || !isOverBudget(nonSystemMsgs)) return;

    const compressed = await compressMessages(nonSystemMsgs, this.flashModel, COMPRESSION_TURNS);
    if (compressed === COMPRESSION_SKIPPED) return;

    // Clear state and rebuild in order: SystemMessage → summary → ack → kept
    const rebuilt: BaseMessage[] = [new RemoveMessage({ id: REMOVE_ALL_MESSAGES })];
    if (systemMsg) rebuilt.push(systemMsg);
    rebuilt.push(...compressed);

    await this.graph.updateState(config, { messages: rebuilt });
  }

  clear(): void {
    this.messages = [];
    this.threadId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.systemPromptPromise = undefined;
    this.initialized = false;
    closeMcpConnections(this.mcpConnections).catch(() => {});
    this.mcpConnections = [];
    this.mcpToolMap = {};
    this.mcpResources = [];
    this.initPromise = this.ensureInitialized();
  }

  get messageCount(): number {
    return this.messages.length;
  }
}
