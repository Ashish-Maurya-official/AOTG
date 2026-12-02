import type { ComponentType } from 'react';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface ParameterSchema {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  enum?: Array<string | number | boolean>;
  items?: ParameterSchema;
  maxItems?: number;
  properties?: Record<string, ParameterSchema>;
  required?: string[];
  additionalProperties?: false;
}

export interface ToolParameters extends ParameterSchema {
  type: 'object';
  properties: Record<string, ParameterSchema>;
  required: string[];
  additionalProperties: false;
}

export interface EvidenceSource {
  id: string;
  title: string;
  url: string;
  fetchedAt: string;
}

export interface ToolResult {
  status: 'ok' | 'partial' | 'unavailable' | 'no_evidence';
  content: string;
  finalText?: string;
  userMessage?: string;
  sources?: EvidenceSource[];
}

export interface ToolContext {
  userText?: string;
  scheduleBackground?: (request: BackgroundRequest) => Promise<string>;
  mode?: 'chat' | 'live';
  /** Shared identity for calls in one model turn. Standalone calls are isolated. */
  turn?: object;
  requestId: string;
  generationId: string;
  signal: AbortSignal;
  maxResultBytes: number;
}

export interface AgentTool {
  legacyBooleanArgs?: readonly string[];
  name: string;
  description: string;
  statusLabel?: string;
  parameters: ToolParameters;
  execute(input: Record<string, JsonValue>, context: ToolContext): Promise<ToolResult>;
}

export interface InitialToolCall { name: string; args: Record<string, string> }

export interface BackgroundRequest { plugin: string; query: string; limit: number }
export interface BackgroundTask extends BackgroundRequest {
  id: string;
  sessionId: string;
  messageId: string;
  modelId?: string;
  createdAt: number;
}
export interface BackgroundContext {
  task: BackgroundTask;
  lease: string;
  signal: AbortSignal;
  checkpoint(progress: unknown, canPause?: boolean): Promise<boolean>;
}

export interface AgentPlugin {
  background?: {
    tool: string;
    instruction: string;
    match(text: string): BackgroundRequest | undefined;
    run(progress: unknown, context: BackgroundContext): Promise<string>;
  };
  routeExplicitRequest?: (text: string) => InitialToolCall | undefined;
  id: string;
  tools: AgentTool[];
  instructions?: string;
  Settings?: ComponentType;
}

export interface ToolActivity {
  requestId: string;
  generationId: string;
  toolName: string;
  statusLabel?: string;
  userMessage?: string;
  mode: 'chat' | 'live';
  state: 'idle' | 'running' | 'complete' | 'partial' | 'no_evidence' | 'failed' | 'cancelled' | 'timeout';
  sources: EvidenceSource[];
}
