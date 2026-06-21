import { ChatOpenAI } from '@langchain/openai';

// ============================================================
// LangSmith tracing
// ============================================================

export interface LangSmithConfig {
  apiKey?: string;
  project?: string;
  endpoint?: string;
}

export function configureLangSmith(config: LangSmithConfig): void {
  if (!config.apiKey) return;

  // Set both LANGSMITH_* and LANGCHAIN_* prefixes.
  // langsmith SDK reads LANGSMITH_* first; @langchain/core uses LANGCHAIN_*.
  process.env.LANGSMITH_TRACING_V2 = 'true';
  process.env.LANGSMITH_API_KEY = config.apiKey;
  process.env.LANGSMITH_PROJECT = config.project || 'mini-claude';

  process.env.LANGCHAIN_TRACING_V2 = 'true';
  process.env.LANGCHAIN_API_KEY = config.apiKey;
  process.env.LANGCHAIN_PROJECT = config.project || 'mini-claude';
  if (config.endpoint) {
    process.env.LANGSMITH_ENDPOINT = config.endpoint;
    process.env.LANGCHAIN_ENDPOINT = config.endpoint;
  }
}
// export const MAX_TOKENS_ESTIMATE = 1_000_000; // rough safe cap (chars/1.8)
export const MAX_TOKENS_ESTIMATE = 1_0000; // rough safe cap (chars/1.8)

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
    maxTokens: config.maxTokens || 8192,
    timeout: config.timeout || 60000,
    temperature: 0.5,
    streaming: true,
    // 启用 DeepSeek thinking 模式（reasoning_content）
    modelKwargs: {
      thinking: { type: 'enabled' },
      reasoning_effort: 'high',
    },
  });
}

// ============================================================
// Flash model factory（无 thinking，用于摘要等轻量任务）
// ============================================================
export function createFlashModel(config: DeepSeekConfig): ChatOpenAI {
  return new ChatOpenAI({
    apiKey: config.apiKey,
    configuration: {
      baseURL: config.baseURL || 'https://api.deepseek.com',
    },
    model: 'deepseek-v4-flash',
    maxTokens: 4096,
    timeout: config.timeout || 30000,
    temperature: 0.3,
    streaming: false,
    modelKwargs: {
      thinking: { type: 'disabled' },
    },
  });
}
