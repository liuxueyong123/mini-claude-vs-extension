# mini-claude

AI coding assistant in VS Code sidebar, powered by DeepSeek V4 Pro with streaming chat and workspace-aware code context.

## Architecture

```
┌─ VS Code Extension Host ─────────────────────────────────────────┐
│                                                                    │
│  ┌─ ChatAgent (src/agent/agent.ts) ────────────────────────────┐ │
│  │  LangGraph StateGraph                                         │ │
│  │    ├─ State: { messages: BaseMessage[], workspaceContext }    │ │
│  │    └─ Node: chat → ChatOpenAI.invoke(messages)               │ │
│  │                                                               │ │
│  │  Dependencies:                                                │ │
│  │    ├─ deepseek.ts  → ChatOpenAI factory (DeepSeek API)       │ │
│  │    └─ context.ts   → on-demand @filepath workspace reader    │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                              │                                     │
│              streamEvents()  │  on_chat_model_stream               │
│                              ▼                                     │
│  ┌─ extension.ts ──────────────────────────────────────────────┐ │
│  │  postMessage bridge: StreamEvent → ExtensionEvent            │ │
│  │    ├─ token          → token-delta                           │ │
│  │    ├─ reasoning      → reasoning-delta                       │ │
│  │    ├─ complete       → message-complete                      │ │
│  │    └─ status         → agent-status                          │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                              │                                     │
│                    postMessage                                     │
└──────────────────────┬─────────────────────────────────────────────┘
                       │
┌─ Webview (React) ────┴─────────────────────────────────────────────┐
│                                                                      │
│  ┌─ App.tsx ─────────────────────────────────────────────────────┐ │
│  │  ConfigProvider (dark theme) + XProvider                       │ │
│  │  State: UIMessage[] + isAgentThinking                          │ │
│  │  Listens: message event → ExtensionEvent                       │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                              │                                       │
│  ┌─ ChatPanel ───────────────────────────────────────────────────┐ │
│  │  ├─ MessageList (flexbox container, auto-scroll)               │ │
│  │  │   └─ MessageBubble (avatar + thinking panel + Bubble)       │ │
│  │  └─ InputArea (antd/X Sender)                                  │ │
│  └──────────────────────────────────────────────────────────────┘ │
│                                                                      │
│  Theme: Codex-inspired dark (--bg-deep: #0a0e17, accent: #3fb950)  │
└──────────────────────────────────────────────────────────────────────┘
```

## Directory Structure

```
src/
├── extension.ts                   # VS Code activation, webview panel, message bridge
├── agent/                         # Agent layer — runs in Extension Host (Node.js)
│   ├── agent.ts                   # ChatAgent: LangGraph StateGraph + streamEvents
│   ├── deepseek.ts                # ChatOpenAI factory → DeepSeek v4-pro API
│   └── context.ts                 # @filepath parser + workspace file reader
├── shared/
│   └── protocol.ts                # postMessage type definitions (both sides)
├── webview/                       # UI layer — bundled into webview (Browser)
│   ├── index.html                 # HTML template (webpack HtmlWebpackPlugin)
│   ├── index.tsx                  # React entry point
│   ├── App.tsx                    # Root component: state + postMessage listener
│   ├── components/
│   │   ├── ChatPanel.tsx          # Layout: message list + input area
│   │   ├── MessageList.tsx        # Flexbox container, auto-scroll to bottom
│   │   ├── MessageBubble.tsx      # Avatar + thinking panel + Bubble
│   │   └── InputArea.tsx          # antd/X Sender (built-in send button)
│   └── styles/
│       └── chat.css               # Dark theme, bubble styles, animations
└── types/
    └── webview.d.ts               # acquireVsCodeApi() type declaration
```

## Data Flow

### Request (user → agent)

```
1. User types message in InputArea (antd/X Sender)
2. Sender.onSubmit → App.handleSend(text)
3. App posts { type: 'user-message', text } to extension host
4. extension.ts handleMessage():
   a. validates: non-empty, ≤10000 chars
   b. checks: API key configured
   c. agent.streamResponse(text) → AsyncGenerator<StreamEvent>
```

### Stream (agent → UI, token by token)

```
5. ChatAgent.streamResponse():
   a. parseFileReferences(text)  → extracts @file.ts patterns
   b. contextReader(fileRefs)    → reads workspace files (if any)
   c. builds system prompt + message history
   d. graph.streamEvents({ messages }, { version: 'v2' })

6. For each on_chat_model_stream event:
   ├── chunk.additional_kwargs.reasoning_content
   │   → yield { type: 'reasoning', token }
   │   → extension posts 'reasoning-delta' to webview
   │   → App appends to UIMessage.reasoning
   │   → Thinking panel shows (collapsible, bouncing dots)
   │
   └── chunk.content
       → yield { type: 'token', token }
       → extension posts 'token-delta' to webview
       → App appends to UIMessage.content
       → Bubble renders with streaming cursor ▍

7. On stream end:
   → yield { type: 'complete', messageId, fullText }
   → extension posts 'message-complete'
   → App sets isStreaming = false, cursor disappears
   → agent saves HumanMessage + AIMessage pair atomically
```

## Agent Layer

### ChatAgent (`src/agent/agent.ts`)

- **State management**: LangGraph `StateGraph` with `messages` reducer
- **Model**: `ChatOpenAI` configured for DeepSeek API (`deepseek-v4-pro`)
- **Streaming**: `graph.streamEvents()` captures `on_chat_model_stream` for per-token yield
- **Thinking mode**: Extracts `reasoning_content` from chunk `additional_kwargs`, yields separately from content
- **Context**: `ContextReader` dependency injected (testable), parses `@file.ts` references from user input
- **Token budget**: Rough estimation (chars/2), caps history at ~80% of 8000 token budget
- **Atomicity**: User message committed to history only after API success

### DeepSeek Client (`src/agent/deepseek.ts`)

```typescript
new ChatOpenAI({
  model: 'deepseek-v4-pro',
  configuration: { baseURL: 'https://api.deepseek.com' },
  streaming: true,
  modelKwargs: {
    thinking: { type: 'enabled' },    // enables reasoning_content in response
    reasoning_effort: 'high',
  },
})
```

### Workspace Context (`src/agent/context.ts`)

- **parseFileReferences(text)**: Regex `@([^\s]*[/.][^\s]+)` — matches file-like patterns only
- **readReferencedFiles(refs)**: Calls `vscode.workspace.findFiles`, reads first 200 lines via `Range`
- **Security**: Rejects `..` traversal, absolute paths, validates file is within workspace root
- **Limits**: Max 10 file refs, 100KB max per file, 200 lines max per file

## UI Layer

### Component Tree

```
App (ConfigProvider + XProvider)
└── ChatPanel
    ├── MessageList (flex column, overflow-y: auto)
    │   └── MessageBubble[] (flex row / row-reverse)
    │       ├── Avatar (28×28, rounded)
    │       ├── Thinking Panel (collapsible, conditional)
    │       │   ├── Toggle button (▾/▸ Thinking ...)
    │       │   └── Reasoning content (pre-wrap)
    │       └── Bubble (antd/X, placement start/end)
    └── InputArea
        └── Sender (antd/X, built-in send button)
```

### Theme

Codex-inspired dark palette:

| Token | Value | Usage |
|-------|-------|-------|
| `--bg-deep` | `#0a0e17` | Page background |
| `--bg-surface` | `#131824` | Input background |
| `--bg-elevated` | `#1a2030` | Assistant bubble |
| `--text-primary` | `#e6edf3` | Body text |
| `--text-secondary` | `#8b949e` | Labels, reasoning |
| `--accent` | `#3fb950` | Send button, cursor, focus ring |
| `--user-blue` | `#388bfd` | User avatar, user bubble border |
| `--error` | `#f85149` | Error bubble border |

### Animations

| Element | Animation | Duration |
|---------|-----------|----------|
| Message entry | `opacity` + `translateY(6px→0)` | 250ms ease-out |
| Streaming cursor | `opacity` blink (step-end) | 1s cycle |
| Thinking dots | Sequential `opacity` bounce | 1.4s loop, 0.2s stagger |
| Input focus | `border-color` + `box-shadow` glow | 150ms ease |

## Communication Protocol

All messages are typed (see `src/shared/protocol.ts`):

### Webview → Extension Host

```typescript
interface UserMessageCommand {
  type: 'user-message';
  text: string;
}
```

### Extension Host → Webview

```typescript
type ExtensionEvent =
  | TokenDeltaEvent       // { type: 'token-delta', messageId, token }
  | ReasoningDeltaEvent   // { type: 'reasoning-delta', messageId, token }
  | MessageCompleteEvent  // { type: 'message-complete', messageId, fullText }
  | AgentErrorEvent       // { type: 'agent-error', message }
  | AgentStatusEvent;     // { type: 'agent-status', status: 'thinking' | 'idle' }
```

## Security

| Concern | Mitigation |
|---------|-----------|
| Path traversal (`@../../etc/passwd`) | Reject `..` segments and absolute paths; verify file within workspace root |
| Large file DoS | Read first 200 lines via `Range`, 100KB byte cap, max 10 file refs |
| API key exposure | Stored in VS Code settings; never logged; errors sanitized before UI |
| CSP | `script-src` restricted to `vscode.cspSource` (no `'unsafe-inline'`) |
| Input validation | Max 10000 chars, empty check, type validation on message event |
| Error leakage | Full errors logged to OutputChannel, UI shows generic message only |
| Prompt injection | File content wrapped in `--- BEGIN/END FILE CONTENT ---` guards |
| Source maps | Disabled in production webpack builds |

## Configuration

Set in VS Code `settings.json`:

```json
{
  "mini-claude.deepseekApiKey": "sk-...",
  "mini-claude.deepseekBaseURL": "https://api.deepseek.com"
}
```

- `deepseekApiKey` — **Required**. Your DeepSeek API key.
- `deepseekBaseURL` — Optional. Custom API endpoint (defaults to official API).

## Development

### Prerequisites

- Node.js >= 18
- pnpm >= 10
- VS Code >= 1.93.0

### Commands

```bash
pnpm install      # Install dependencies
pnpm compile      # Production build (extension + webview)
pnpm watch        # Development watch mode
pnpm tsc --noEmit # TypeScript type check
pnpm test         # Run extension tests (requires VS Code)
pnpm lint         # ESLint
pnpm package      # Package .vsix for distribution
```

### Build Output

```
dist/
├── extension.js          # Extension bundle (Node.js, CommonJS)
└── webview/
    ├── bundle.js          # React app bundle (Browser)
    └── index.html         # HTML template
```

### Debug

Press `F5` in VS Code to launch the Extension Development Host. Open the chat panel via:
- Command Palette: `mini-claude: Open Chat`
- Editor toolbar icon: 💬
- Editor context menu: `Chat with mini-claude`

### Use @filepath References

Type `@` followed by a file path in your message to include workspace files as context:

```
Explain what @src/agent/agent.ts does
How does @src/webview/App.tsx handle streaming?
```
