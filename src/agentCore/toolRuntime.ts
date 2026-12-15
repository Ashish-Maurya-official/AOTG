import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeEventEmitter, Platform } from 'react-native';
import NativeAgentTools from '../native/turbo_modules/AgentTools/NativeAgentTools';
import { createToolRegistry } from '../plugins/registerPlugins';

function getNativeLiveAudio():
  | typeof import('../native/turbo_modules/LiveAudio/NativeLiveAudio').default
  | null {
  if (Platform.OS !== 'android') return null;
  try {
    return require('../native/turbo_modules/LiveAudio/NativeLiveAudio').default ?? null;
  } catch {
    return null;
  }
}
import type { ToolRegistry } from './registry';
import type { EvidenceSource, ToolActivity, VisitingSiteInfo } from './types';
import {
  hasWebProgressSubscriber,
  mergeVisitingSite,
  publishWebProgress,
  type WebSearchProgressPayload,
} from './webProgressBus';

const ENABLED_KEY = '@aotg/tools/enabled';
export const areToolsAvailable = Platform.OS === 'android' && !!NativeAgentTools;
const requests = new Map<string, AbortController>();
const abortReasons = new Map<string, 'timeout' | 'cancelled'>();
const turnSources = new Map<string, EvidenceSource>();
const requestVisitingSites = new Map<string, VisitingSiteInfo[]>();
const listeners = new Set<(activity: ToolActivity) => void>();
const enabledListeners = new Set<(value: boolean) => void>();
let initialization: Promise<ToolRegistry> | undefined;
let lastActivity: ToolActivity | undefined;
let activeGenerationId: string | undefined;
let turn = {};
let enabled = false;
let modelSupportsTools = false;
let assistantToolsAllowed = false;
let activeTurnContext: { sessionId?: string; isIncognito?: boolean; deepResearch?: boolean } = {};

export const OFFLINE_LOCAL_TOOLS = new Set(['calculate', 'datetime', 'search_files', 'render_html']);

export function setActiveTurnContext(
  ctx: { sessionId?: string; isIncognito?: boolean; deepResearch?: boolean } | null,
): void {
  activeTurnContext = ctx ? { ...ctx } : {};
}

interface ToolRequest {
  requestId: string;
  generationId: string;
  name: string;
  argumentsJson: string;
  maxResultBytes: number;
  mode?: string;
}

function isToolRequest(value: unknown): value is ToolRequest {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  return ['requestId', 'generationId', 'name', 'argumentsJson'].every(key => typeof event[key] === 'string') &&
    (event.argumentsJson as string).length <= 6000 && typeof event.maxResultBytes === 'number' && Number.isFinite(event.maxResultBytes);
}

function emit(activity: ToolActivity): void {
  if (activeGenerationId && activity.generationId !== activeGenerationId) return;
  lastActivity = activity;
  listeners.forEach(listener => listener(activity));
}

function mergeTurnSources(sources?: EvidenceSource[]): EvidenceSource[] {
  if (sources?.length) {
    for (const source of sources) {
      const key = source.url || source.id;
      if (key) turnSources.set(key, source);
    }
  }
  return [...turnSources.values()];
}

async function handleRequest(
  registry: ToolRegistry,
  event: ToolRequest,
  bypassCapabilityCheck = false,
): Promise<void> {
  if (activeGenerationId && event.generationId !== activeGenerationId) return;
  if (!activeGenerationId) activeGenerationId = event.generationId;
  if (requests.has(event.requestId)) return;
  const controller = new AbortController();
  requests.set(event.requestId, controller);
  const activity: ToolActivity = {
    requestId: event.requestId, generationId: event.generationId,
    toolName: event.name, statusLabel: registry.getStatusLabel?.(event.name),
    mode: event.mode === 'live' ? 'live' : 'chat', state: 'running',
    sources: [...turnSources.values()],
  };
  emit(activity);
  let latestStage = activity.stage;
  let latestStatusLabel = activity.statusLabel;
  let latestDetail = activity.detail;
  let latestProgressRatio = activity.progressRatio;
  let latestActiveUrl = activity.activeUrl;
  let latestActiveIconUrl = activity.activeIconUrl;
  let latestVisitingSites = activity.visitingSites;
  const timer = setTimeout(() => {
    if (!abortReasons.has(event.requestId)) abortReasons.set(event.requestId, 'timeout');
    controller.abort();
  }, 115000);
  let rejectAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => { rejectAbort = () => reject(new Error('Task cancelled')); });
  controller.signal.addEventListener('abort', rejectAbort);
  try {
    const canRunForEvent =
      event.mode === 'live'
        ? bypassCapabilityCheck || modelSupportsTools || assistantToolsAllowed
        : modelSupportsTools;
    const isOfflineTool = OFFLINE_LOCAL_TOOLS.has(event.name);
    if ((!enabled && !isOfflineTool) || !canRunForEvent) {
      throw new Error(enabled ? 'Model does not support tool calls' : 'Online tools are disabled');
    }
    const result = await Promise.race([registry.execute(event.name, JSON.parse(event.argumentsJson), {
      requestId: event.requestId, generationId: event.generationId, turn,
      mode: event.mode === 'live' ? 'live' : 'chat',
      sessionId: activeTurnContext.sessionId,
      isIncognito: activeTurnContext.isIncognito,
      deepResearch: activeTurnContext.deepResearch,
      signal: controller.signal, maxResultBytes: Math.max(256, Math.min(20000, event.maxResultBytes)),
      onProgress: update => {
        if (controller.signal.aborted) return;
        if (update.stage) latestStage = update.stage;
        if (update.statusLabel) latestStatusLabel = update.statusLabel;
        if (update.detail !== undefined) latestDetail = update.detail;
        if (update.progressRatio !== undefined) latestProgressRatio = update.progressRatio;
        if (update.activeUrl !== undefined) latestActiveUrl = update.activeUrl;
        if (update.activeIconUrl !== undefined) latestActiveIconUrl = update.activeIconUrl;
        if (update.visitingSites !== undefined) latestVisitingSites = update.visitingSites;
        if (update.stage && update.stage !== 'visit_website') {
          latestActiveUrl = undefined;
          latestActiveIconUrl = undefined;
          latestVisitingSites = undefined;
        }
        emit({
          ...activity,
          ...(latestStage ? { stage: latestStage } : {}),
          statusLabel: latestStatusLabel,
          ...(latestDetail !== undefined ? { detail: latestDetail } : {}),
          ...(latestProgressRatio !== undefined ? { progressRatio: latestProgressRatio } : {}),
          ...(latestActiveUrl !== undefined ? { activeUrl: latestActiveUrl } : {}),
          ...(latestActiveIconUrl !== undefined ? { activeIconUrl: latestActiveIconUrl } : {}),
          ...(latestVisitingSites !== undefined ? { visitingSites: latestVisitingSites } : {}),
          sources: mergeTurnSources(update.sources),
        });
      },
    }), aborted]);
    if (controller.signal.aborted) return;
    const { userMessage, ...nativeResult } = result;
    const accepted = await NativeAgentTools?.resolveTool(event.requestId, JSON.stringify(nativeResult));
    if (accepted) {
      const nextState: ToolActivity['state'] =
        result.status === 'ok'
          ? 'complete'
          : result.status === 'partial'
            ? 'partial'
            : result.status === 'no_evidence'
              ? 'no_evidence'
              : 'failed';
      emit({
        ...activity,
        state: nextState,
        ...(userMessage ? { userMessage } : {}),
        sources: mergeTurnSources(result.sources),
      });
    }
  } catch {
    // Never expose cookies, request URLs, or arbitrary native exception bodies to the model/logs.
    if (!controller.signal.aborted) {
      await NativeAgentTools?.resolveTool(event.requestId, JSON.stringify({
        status: 'unavailable', content: 'The source could not be retrieved. Do not claim current information was verified.',
      })).catch(() => {});
      emit({ ...activity, state: 'failed', sources: [...turnSources.values()] });
    }
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', rejectAbort);
    requests.delete(event.requestId);
    requestVisitingSites.delete(event.requestId);
    const abortReason = abortReasons.get(event.requestId) ?? 'cancelled';
    abortReasons.delete(event.requestId);
    if (controller.signal.aborted) {
      await NativeAgentTools?.resolveTool(event.requestId, JSON.stringify({
        status: 'unavailable',
        content: abortReason === 'timeout' ? 'Request timed out.' : 'Request cancelled.',
      })).catch(() => {});
      emit({ ...activity, state: abortReason, sources: [...turnSources.values()] });
    }
  }
}

export function initializeTools(): Promise<ToolRegistry> {
  if (!initialization) initialization = (async () => {
    const registry = await createToolRegistry();
    enabled = (await AsyncStorage.getItem(ENABLED_KEY).catch(() => null)) === 'true';
    try {
      const assistantCfg = await getNativeLiveAudio()?.getAssistantConfig?.();
      if (assistantCfg) {
        assistantToolsAllowed = Boolean(
          assistantCfg.toolsEnabledInBackground && assistantCfg.defaultSupportsFunctionCalling,
        );
      }
    } catch {
      // Non-fatal in headless or test environments without LiveAudio native module.
    }
    if (areToolsAvailable && NativeAgentTools) {
      const emitter = new NativeEventEmitter(NativeAgentTools);
      // Process-lifetime listeners: tool execution survives screen unmounts.
      emitter.addListener('onAgentToolRequest', event => { if (isToolRequest(event)) handleRequest(registry, event).catch(() => {}); });
      emitter.addListener('onAgentToolCancelled', event => {
        if (event && typeof event === 'object' && 'requestId' in event && typeof event.requestId === 'string') {
          if ('reason' in event && event.reason === 'timeout') {
            abortReasons.set(event.requestId, 'timeout');
          } else if (!abortReasons.has(event.requestId)) {
            abortReasons.set(event.requestId, 'cancelled');
          }
          requests.get(event.requestId)?.abort();
        }
      });
      emitter.addListener('onAgentToolTurnStarted', event => {
        if (event && typeof event === 'object' && 'generationId' in event && typeof event.generationId === 'string') {
          if (activeGenerationId !== event.generationId) {
            requests.forEach((controller, requestId) => {
              if (!abortReasons.has(requestId)) abortReasons.set(requestId, 'cancelled');
              controller.abort();
            });
            turn = {};
            turnSources.clear();
          }
          activeGenerationId = event.generationId;
          emit({ requestId: '', generationId: event.generationId, toolName: '',
            mode: 'mode' in event && event.mode === 'live' ? 'live' : 'chat', state: 'idle', sources: [] });
        }
      });
      emitter.addListener('onWebSearchProgress', event => {
        if (!event || typeof event !== 'object') return;
        const payload = event as WebSearchProgressPayload;
        publishWebProgress(payload);
        const targetId = typeof payload.requestId === 'string'
          ? payload.requestId
          : typeof payload.batchId === 'string'
            ? [...requests.keys()].find(id => payload.batchId === id || payload.batchId!.startsWith(`${id}:`))
            : undefined;
        if (!targetId || !requests.has(targetId) || hasWebProgressSubscriber(targetId)) return;
        const isDiscover = Boolean(payload.batchId?.includes(':discover'));
        const activeUrl = !isDiscover && typeof payload.activeUrl === 'string' ? payload.activeUrl : undefined;
        const activeIconUrl =
          !isDiscover && typeof payload.activeIconUrl === 'string' && payload.activeIconUrl
            ? payload.activeIconUrl
            : undefined;
        let visitingList = requestVisitingSites.get(targetId) ?? [];
        if (activeUrl) {
          visitingList = mergeVisitingSite(visitingList, activeUrl, activeIconUrl);
          requestVisitingSites.set(targetId, visitingList);
        }
        const detail =
          typeof payload.discovered === 'number' && typeof payload.scraped === 'number' && typeof payload.total === 'number'
            ? `Reading ${payload.scraped} of ${payload.total} websites · ${payload.verified ?? 0} verified`
            : typeof payload.completed === 'number' && typeof payload.total === 'number' && !isDiscover
              ? `Reading ${payload.completed} of ${payload.total} websites`
              : undefined;
        const label =
          typeof payload.statusLabel === 'string' && payload.statusLabel
            ? payload.statusLabel
            : detail || activeUrl
              ? 'Exploring multiple sources'
              : undefined;
        if (!label) return;
        const progressRatio =
          typeof payload.completed === 'number' && typeof payload.total === 'number' && payload.total > 0
            ? Math.min(0.85, (payload.completed / payload.total) * 0.85)
            : undefined;
        emit({
          requestId: targetId,
          generationId: lastActivity?.requestId === targetId ? lastActivity.generationId : (activeGenerationId ?? ''),
          toolName: lastActivity?.requestId === targetId && lastActivity.toolName ? lastActivity.toolName : 'web_search',
          stage: detail || activeUrl ? 'visit_website' : 'web_search',
          statusLabel: label,
          ...(detail ? { detail } : {}),
          ...(activeUrl ? { activeUrl } : {}),
          ...(activeIconUrl ? { activeIconUrl } : {}),
          ...(visitingList.length ? { visitingSites: visitingList } : {}),
          ...(progressRatio !== undefined ? { progressRatio } : {}),
          mode: lastActivity?.requestId === targetId ? lastActivity.mode : 'chat',
          state: 'running',
          sources: [...turnSources.values()],
        });
      });
    }
    return registry;
  })();
  return initialization;
}

export function getModelSupportsTools(): boolean {
  return modelSupportsTools;
}

export async function prepareModelTools(supported: boolean): Promise<void> {
  const registry = await initializeTools();
  modelSupportsTools = supported;
  const definitions = supported
    ? registry.descriptions().filter(d => enabled || OFFLINE_LOCAL_TOOLS.has(d.name))
    : [];
  await NativeAgentTools?.configure(JSON.stringify(definitions), '');
}

export async function syncAssistantToolCatalog(allowAssistantTools: boolean): Promise<void> {
  const registry = await initializeTools();
  assistantToolsAllowed = allowAssistantTools;
  const definitions = allowAssistantTools
    ? registry.descriptions().filter(d => enabled || OFFLINE_LOCAL_TOOLS.has(d.name))
    : [];
  await getNativeLiveAudio()?.syncAssistantToolCatalog(JSON.stringify(definitions), '');
}

export async function executeHeadlessToolCall(rawEvent: unknown): Promise<void> {
  if (!isToolRequest(rawEvent)) return;
  const registry = await initializeTools();
  if (!enabled && !OFFLINE_LOCAL_TOOLS.has(rawEvent.name)) {
    await NativeAgentTools?.resolveTool(
      rawEvent.requestId,
      JSON.stringify({
        status: 'unavailable',
        content: 'Online tools are disabled.',
      }),
    ).catch(() => {});
    return;
  }

  if (activeGenerationId !== rawEvent.generationId) {
    turn = {};
    turnSources.clear();
    activeGenerationId = rawEvent.generationId;
  }

  await handleRequest(registry, { ...rawEvent, mode: rawEvent.mode || 'live' }, true);
}

export async function getToolsEnabled(): Promise<boolean> {
  await initializeTools();
  return enabled;
}

export async function setToolsEnabled(value: boolean): Promise<void> {
  await initializeTools();
  await AsyncStorage.setItem(ENABLED_KEY, String(value));
  enabled = value;
  if (!value) {
    requests.forEach((controller, requestId) => {
      if (!abortReasons.has(requestId)) abortReasons.set(requestId, 'cancelled');
      controller.abort();
    });
  }
  await prepareModelTools(modelSupportsTools);
  try {
    const liveAudio = getNativeLiveAudio();
    if (!value) {
      await syncAssistantToolCatalog(false);
    } else if (liveAudio?.getAssistantConfig) {
      const assistantCfg = await liveAudio.getAssistantConfig();
      await syncAssistantToolCatalog(
        Boolean(assistantCfg.toolsEnabledInBackground && assistantCfg.defaultSupportsFunctionCalling),
      );
    }
  } catch {
    // Non-fatal if assistant config is not initialized yet.
  }
  enabledListeners.forEach(listener => listener(enabled));
}

export function subscribeToolsEnabled(listener: (value: boolean) => void): () => void {
  enabledListeners.add(listener);
  initializeTools().then(() => {
    if (enabledListeners.has(listener)) listener(enabled);
  }).catch(() => {});
  return () => { enabledListeners.delete(listener); };
}

export function clearToolActivity(mode?: 'chat' | 'live'): void {
  if (!mode || lastActivity?.mode === mode) {
    lastActivity = undefined;
    turnSources.clear();
  }
  const modes: Array<'chat' | 'live'> = mode ? [mode] : ['chat', 'live'];
  for (const targetMode of modes) {
    const cleared: ToolActivity = {
      requestId: '',
      generationId: activeGenerationId ?? '',
      toolName: '',
      mode: targetMode,
      state: 'idle',
      sources: [],
    };
    listeners.forEach(listener => listener(cleared));
  }
}

export function subscribeToolActivity(listener: (activity: ToolActivity) => void): () => void {
  listeners.add(listener);
  if (lastActivity) listener(lastActivity);
  return () => { listeners.delete(listener); };
}
