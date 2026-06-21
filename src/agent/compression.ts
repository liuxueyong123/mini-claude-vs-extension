import { HumanMessage, AIMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { ChatOpenAI } from '@langchain/openai';
import { MAX_TOKENS_ESTIMATE } from './deepseek';

// ============================================================
// Summary helpers — identified by content prefix only
// ============================================================

const SUMMARY_PREFIX = '[压缩摘要]';

export function isSummaryMessage(msg: BaseMessage): boolean {
  const content = msg.content?.toString() || '';
  return content.startsWith(SUMMARY_PREFIX);
}

function createSummaryMsg(text: string): HumanMessage {
  return new HumanMessage(`${SUMMARY_PREFIX} \n\n${text}`);
}

function createSummaryAck(): AIMessage {
  return new AIMessage('已了解之前的对话内容。');
}

// ============================================================
// Token estimation
// ============================================================

export function estimateTokens(messages: BaseMessage[]): number {
  return messages.reduce((sum, m) => sum + (m.content?.toString().length ?? 0) / 1.8, 0);
}

export function isOverBudget(messages: BaseMessage[]): boolean {
  return estimateTokens(messages) > MAX_TOKENS_ESTIMATE * 0.8;
}

// ============================================================
// Turn splitting — skips summary messages (prefix match)
// ============================================================

export function splitTurns(messages: BaseMessage[]): BaseMessage[][] {
  const turns: BaseMessage[][] = [];
  let current: BaseMessage[] = [];

  for (const msg of messages) {
    if (HumanMessage.isInstance(msg)) {
      if (current.length > 0) turns.push(current);
      current = [msg];
    } else {
      current.push(msg);
    }
  }

  if (current.length > 0) turns.push(current);
  return turns;
}

// ============================================================
// Summary prompt
// ============================================================

function formatMessagesForPrompt(messages: BaseMessage[]): string {
  return messages
    .map((m) => {
      const role = m._getType();
      const content = m.content?.toString().slice(0, 5000) || '';
      return `[${role}]: ${content}`;
    })
    .join('\n');
}

export function buildCompressionPrompt(turns: BaseMessage[][], previousSummary: string): string {
  const history = turns
    .map((turn, i) => `--- 第 ${i + 1} 轮 ---\n${formatMessagesForPrompt(turn)}`)
    .join('\n\n');

  const prevSection = previousSummary
    ? `已有的旧摘要：\n${previousSummary}\n\n以上是旧摘要。请将其与下面的新增对话历史**合并**为一段更新的完整摘要，必须继承旧摘要中的所有关键信息。`
    : '';

  return `请将以下对话历史压缩成一段简洁的摘要。

${prevSection}
需要压缩的对话历史：
${history}

摘要必须包含以下信息：
- 用户的核心请求和意图（按时间顺序）
- AI 做出的关键决策及其原因
- 被修改/创建/删除的文件列表
- 未解决或待跟进的问题
- 重要的技术约束或决策

不要包含：
- 具体的代码内容（除非是关键的接口定义）
- 工具调用的详细参数和返回内容
- 重复的信息

格式要求：使用中文，分点列出，不超过 1000 字。`;
}

// ============================================================
// Compression
// ============================================================

export const COMPRESSION_TURNS = 5;

export function extractSummaryContent(messages: BaseMessage[]): string {
  const summary = messages.find((m) => isSummaryMessage(m));
  if (!summary) return '';
  const content = summary.content?.toString() || '';
  const idx = content.indexOf('\n');
  return idx >= 0 ? content.slice(idx + 1).trim() : '';
}

export const COMPRESSION_SKIPPED = Symbol('COMPRESSION_SKIPPED');

export async function compressMessages(
  messages: BaseMessage[],
  flashModel: ChatOpenAI,
  compressionTurns: number,
): Promise<BaseMessage[] | typeof COMPRESSION_SKIPPED> {
  let turns = splitTurns(messages);
  const summaryTurns =
    turns.length > 0 && turns[0].length > 0 && isSummaryMessage(turns[0][0]) ? turns[0] : [];
  if (summaryTurns.length > 0) {
    turns = turns.slice(1);
  }

  if (turns.length <= compressionTurns) return COMPRESSION_SKIPPED;

  const toCompress = turns.slice(0, turns.length - compressionTurns);
  const toKeep = turns.slice(turns.length - compressionTurns);

  const previousSummary = extractSummaryContent(summaryTurns);
  const prompt = buildCompressionPrompt(toCompress, previousSummary);

  try {
    const response = await flashModel.invoke(prompt, {
      runName: 'compression-summary',
      tags: ['compression', 'flash-model'],
    });
    const summaryText =
      typeof response.content === 'string' ? response.content : String(response.content || '');

    if (!summaryText.trim()) {
      throw new Error('Empty summary returned');
    }

    // Return only new messages in desired order: summary → ack → kept turns.
    // Caller wraps with REMOVE_ALL_MESSAGES + system message for correct ordering.
    // After updateState: [SystemMessage, summary, ack, turn_N-2, turn_N-1, ...]
    const summaryMsg = createSummaryMsg(summaryText.trim());
    const ackMsg = createSummaryAck();

    return [summaryMsg, ackMsg, ...toKeep.flat()];
  } catch {
    return COMPRESSION_SKIPPED;
  }
}
