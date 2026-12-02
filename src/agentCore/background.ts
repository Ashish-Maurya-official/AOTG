import AsyncStorage from '@react-native-async-storage/async-storage';
import Native from '../native/turbo_modules/AgentTools/NativeAgentTools';
import { finishBackgroundMessage, onBackgroundRemoval, pendingBackgroundMessages, showBackgroundFailure, type ChatMessage } from '../services/chatStorageService';
import type { BackgroundRequest, BackgroundTask } from './types';

const KEY = '@aotg/tools/background';
const lifetime = 30 * 60 * 1000;
const disabled = 'Enable online tools and deep research in Settings to start background research.';
const interrupted = 'Research was interrupted. Retry the request to start a new job.';
const active = new Map<string, AbortController>();
let queue = Promise.resolve();

function serialize<T>(action: () => Promise<T>): Promise<T> {
  const result = queue.then(action);
  queue = result.then(() => {}, () => {});
  return result;
}

function runtime() {
  return require('./toolRuntime') as typeof import('./toolRuntime');
}

export async function backgroundEnabled() {
  return await AsyncStorage.getItem(KEY) === 'true';
}

async function allowed() {
  return !!Native && await runtime().getToolsEnabled() && await backgroundEnabled();
}

export async function setBackgroundEnabled(enabled: boolean) {
  await AsyncStorage.setItem(KEY, String(enabled));
  if (!enabled) await cancelBackground();
  await runtime().prepareModelTools(runtime().getModelSupportsTools());
}

export function cancelBackground(id = ''): Promise<void> {
  if (id) active.get(id)?.abort();
  else active.forEach(controller => controller.abort());
  return serialize(async () => {
    if (id) active.get(id)?.abort();
    else active.forEach(controller => controller.abort());
    await Native?.cancelResearch(id);
    for (const task of await pendingBackgroundMessages()) {
      if (!id || task.id === id) await finishBackgroundMessage(task.id, 'Research cancelled.');
    }
  });
}

onBackgroundRemoval(id => { cancelBackground(id).catch(() => {}); });

export async function matchBackground(text: string) {
  if (!Native) return;
  const registry = await runtime().initializeTools();
  for (const plugin of registry.getPlugins()) {
    const request = plugin.background?.match(text);
    if (request) return request;
  }
}

export function backgroundMessage(request: BackgroundRequest, modelId: string): NonNullable<ChatMessage['background']> {
  return { ...request, id: Date.now() + '-' + Math.random().toString(36).slice(2),
    createdAt: Date.now(), state: 'pending', modelId };
}

export const pendingText = 'Background research pending…';

export function scheduleBackground(id: string, signal?: AbortSignal): Promise<string> {
  return serialize(async () => {
    const pending = await pendingBackgroundMessages();
    const task = pending.find(item => item.id === id);
    if (!task) throw new Error('The research request could not be saved.');
    const previous = await Native?.currentResearch();
    if (previous && previous !== id) {
      const existing = pending.find(item => item.id === previous);
      if (!existing || Date.now() >= existing.createdAt + lifetime) {
        active.get(previous)?.abort();
        await Native?.cancelResearch(previous);
        if (existing) await finishBackgroundMessage(previous, 'The research time limit was reached.');
      }
    }
    let failure = disabled;
    if (signal?.aborted) failure = 'Research cancelled.';
    else if (await allowed()) {
      const accepted = await Native!.scheduleResearch(id, JSON.stringify({ task }), task.createdAt + lifetime).catch(() => false);
      if (accepted && !signal?.aborted) return 'Background research is scheduled. The results will appear in this chat.';
      if (accepted) await Native!.cancelResearch(id);
      failure = signal?.aborted ? 'Research cancelled.' : 'Could not schedule research. Only one job can run at a time.';
    }
    await finishBackgroundMessage(id, failure);
    return failure;
  }).catch(async () => {
    const failure = 'Research could not be saved or scheduled. Please retry.';
    await Native?.cancelResearch(id).catch(() => {});
    await finishBackgroundMessage(id, failure).catch(() => {});
    showBackgroundFailure(id, failure);
    return failure;
  });
}

export function restoreBackground(): Promise<void> {
  return serialize(async () => {
    if (!Native) return;
    const id = await Native.currentResearch();
    const tasks = await pendingBackgroundMessages();
    const installed = (await runtime().initializeTools()).getPlugins();
    const task = tasks.find(t => t.id === id);
    if (id && (!task || !await allowed() || !installed.some(p => p.id === task.plugin && p.background))) {
      active.get(id)?.abort();
      await Native.cancelResearch(id);
      if (task) await finishBackgroundMessage(id, 'Research cancelled.');
    } else if (task) {
      // Restore a lost scheduler entry while preserving its checkpoint and spent quota.
      if (!await Native.scheduleResearch(id, JSON.stringify({ task }), task.createdAt + lifetime)) {
        await finishBackgroundMessage(id, interrupted);
      }
    }
    for (const stale of tasks) {
      if (stale.id !== id && stale.createdAt < processStartedAt) await finishBackgroundMessage(stale.id, interrupted);
    }
  });
}

const processStartedAt = Date.now();

export async function runBackground({ id, lease }: { id: string; lease: string }) {
  if (!Native) return;
  const native = Native;
  const controller = new AbortController();
  const { signal } = controller;
  let retry = false;
  try {
    const raw = await native.researchCheckpoint(id, lease, '');
    const { task, progress, result } = JSON.parse(raw) as { task: BackgroundTask; progress?: unknown; result?: string };
    const owner = (await pendingBackgroundMessages()).find(t => t.id === id);
    if (!owner || task.id !== id || owner.messageId !== task.messageId || owner.sessionId !== task.sessionId) return;
    const registry = await runtime().initializeTools();
    const plugin = registry.getPlugins().find(p => p.id === task.plugin)?.background;
    if (!plugin || !await allowed()) {
      await finishBackgroundMessage(id, 'Research cancelled.');
      return;
    }
    await native.researchCheckpoint(id, lease, '');
    active.get(id)?.abort();
    active.set(id, controller);
    const started = Date.now();
    const answer = result ?? await plugin.run(progress, {
      task, lease, signal,
      async checkpoint(next, canPause) {
        if (signal.aborted) throw new Error('Research cancelled');
        const status = await native.researchCheckpoint(id, lease, JSON.stringify({ task, progress: next }));
        if (canPause && status !== 'exhausted' && Date.now() - started >= 165000) {
          throw new Error('Resume in a new scheduler window');
        }
        return status !== 'exhausted';
      },
    });
    await serialize(async () => {
      if (signal.aborted || !await allowed()) return;
      await native.researchCheckpoint(id, lease, JSON.stringify({ task, result: answer }));
      await finishBackgroundMessage(id, answer, () => !signal.aborted);
    });
  } catch {
    retry = !signal.aborted;
  } finally {
    if (active.get(id) === controller) active.delete(id);
    await native.finishResearch(id, lease, retry).catch(() => {});
  }
}
