import { ChatOpenAI } from '@langchain/openai';

// ============================================================
// Config
// ============================================================
export const MAX_TOKENS_ESTIMATE = 1_000_000; // rough safe cap (chars/1.8)

export interface DeepSeekConfig {
  apiKey: string;
  baseURL?: string;
  model?: string;
  maxTokens?: number;
  timeout?: number;
}

// ============================================================
// ChatOpenAI factory（配置为 DeepSeek API，启用 thinking 模式）
// ============================================================
export function createDeepSeekModel(config: DeepSeekConfig): ChatOpenAI {
  return new ChatOpenAI({
    apiKey: config.apiKey,
    configuration: {
      baseURL: config.baseURL || 'https://api.deepseek.com',
    },
    model: config.model || 'deepseek-v4-pro',
    maxTokens: config.maxTokens || MAX_TOKENS_ESTIMATE,
    timeout: config.timeout || 60000,
    temperature: 0.7,
    streaming: true,
    // 启用 DeepSeek thinking 模式（reasoning_content）
    modelKwargs: {
      thinking: { type: 'enabled' },
      reasoning_effort: 'high',
    },
  });
}

/**
 * Recreate the model with new config (for API key / baseURL changes).
 */
export function recreateDeepSeekModel(model: ChatOpenAI, config: DeepSeekConfig): ChatOpenAI {
  return createDeepSeekModel(config);
}
