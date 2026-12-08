// ── 共享类型定义 ──────────────────────────────────────────

export interface Message {
  role: 'user' | 'assistant' | 'tool'
  content: string
  tool_call_id?: string
  name?: string
  tool_calls?: AgentToolCall[]
}

export interface AgentToolCall {
  id: string
  name: string
  input: Record<string, any>
}

export interface AgentTool {
  name: string
  description: string
  input_schema: Record<string, any>
}

export interface ToolUseBlock {
  type: 'tool_use'
  id: string
  name: string
  input: Record<string, any>
}

export interface TextBlock {
  type: 'text'
  text: string
}

export type ContentBlock = TextBlock | ToolUseBlock

export type AssemblyProgress =
  | { phase: 'review'; title: string; detail: string }
  | { phase: 'plan'; objective: string; mileage: string; resources: { resourceId: string; reason: string }[] }
  | { phase: 'running' | 'done'; stepId: string }

export interface ToolExecutionContext {
  onAssemblyProgress?: (progress: AssemblyProgress) => void
  signal?: AbortSignal
}

export interface ToolRegistration {
  module: string
  tool: AgentTool
  executor: (input: Record<string, any>, context?: ToolExecutionContext) => Promise<string>
}

export interface AgentContext {
  scene?: string
  worksiteId?: string
  tunnelId?: string
  dkNumber?: string
}

export interface ChatRequest {
  messages: Message[]
  tools: AgentTool[]
  system: string
  provider?: string
  model?: string
  stream?: boolean
}

export type LLMProviderType = 'deepseek' | 'claude' | 'qwen' | 'ollama'

export interface AgentConfig {
  provider: LLMProviderType
  model: string
  baseUrl?: string
}
