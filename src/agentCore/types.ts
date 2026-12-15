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

export type TaskStageKind =
  | 'loading_model'
  | 'routing'
  | 'planning_search'
  | 'web_search'
  | 'visit_website'
  | 'extracting'
  | 'verifying'
  | 'refining_search'
  | 'recall_sources'
  | 'read_document'
  | 'analyze_media'
  | 'analyze_audio'
  | 'thinking'
  | 'summarizing'
  | 'answering';

export interface EvidenceSource {
  id: string;
  title: string;
  url: string;
  fetchedAt: string;
  iconUrl?: string;
}

export interface ToolResult {
  status: 'ok' | 'partial' | 'unavailable' | 'no_evidence';
  content: string;
  userMessage?: string;
  sources?: EvidenceSource[];
}

export interface VisitingSiteInfo {
  url: string;
  iconUrl?: string;
}

export interface ToolProgressUpdate {
  stage?: TaskStageKind;
  statusLabel?: string;
  detail?: string;
  progressRatio?: number;
  activeUrl?: string;
  activeIconUrl?: string;
  visitingSites?: VisitingSiteInfo[];
  sources?: EvidenceSource[];
}

export interface ToolContext {
  /** Shared identity for calls in one model turn. Standalone calls are isolated. */
  turn?: object;
  requestId: string;
  generationId: string;
  signal: AbortSignal;
  maxResultBytes: number;
  mode?: 'chat' | 'live';
  sessionId?: string;
  isIncognito?: boolean;
  deepResearch?: boolean;
  onProgress?: (update: ToolProgressUpdate) => void;
}

export interface AgentTool {
  name: string;
  description: string;
  statusLabel?: string;
  parameters: ToolParameters;
  execute(input: Record<string, JsonValue>, context: ToolContext): Promise<ToolResult>;
}

export interface AgentPlugin {
  id: string;
  tools: AgentTool[];
  instructions?: string;
  Settings?: ComponentType;
}

export interface ToolActivity {
  requestId: string;
  generationId: string;
  toolName: string;
  stage?: TaskStageKind;
  statusLabel?: string;
  detail?: string;
  progressRatio?: number;
  userMessage?: string;
  startedAt?: number;
  activeUrl?: string;
  activeIconUrl?: string;
  visitingSites?: VisitingSiteInfo[];
  mode: 'chat' | 'live';
  state: 'idle' | 'running' | 'complete' | 'partial' | 'no_evidence' | 'failed' | 'cancelled' | 'timeout';
  sources: EvidenceSource[];
}
