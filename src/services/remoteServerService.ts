import AsyncStorage from '@react-native-async-storage/async-storage';

const REMOTE_SERVERS_STATE_KEY = '@aotg/remote_servers_v1';
const remoteListeners = new Set<(state: RemoteServerConfigState) => void>();

export function subscribeRemoteServersChanged(
  listener: (state: RemoteServerConfigState) => void,
): () => void {
  remoteListeners.add(listener);
  return () => {
    remoteListeners.delete(listener);
  };
}

export type RemotePresetKind =
  | 'ollama'
  | 'lmstudio'
  | 'llamacpp'
  | 'vllm'
  | 'openai'
  | 'custom';

export interface RemoteServerPreset {
  kind: RemotePresetKind;
  label: string;
  defaultUrl: string;
  requiresKey: boolean;
}

export const REMOTE_SERVER_PRESETS: RemoteServerPreset[] = [
  { kind: 'ollama', label: 'Ollama', defaultUrl: 'http://127.0.0.1:11434/v1', requiresKey: false },
  { kind: 'lmstudio', label: 'LM Studio', defaultUrl: 'http://127.0.0.1:1234/v1', requiresKey: false },
  { kind: 'llamacpp', label: 'llama.cpp', defaultUrl: 'http://127.0.0.1:8080/v1', requiresKey: false },
  { kind: 'vllm', label: 'vLLM', defaultUrl: 'http://127.0.0.1:8000/v1', requiresKey: false },
  { kind: 'openai', label: 'OpenAI', defaultUrl: 'https://api.openai.com/v1', requiresKey: true },
];

export interface RemoteServerProfile {
  id: string;
  name: string;
  preset: RemotePresetKind;
  baseUrl: string;
  defaultModelId: string;
  hasApiKey: boolean;
}

export interface RemoteServerConfigState {
  enabled: boolean;
  activeProfileId: string | null;
  activeModelId: string | null;
  profiles: RemoteServerProfile[];
}

export const DEFAULT_REMOTE_SERVERS_STATE: RemoteServerConfigState = {
  enabled: false,
  activeProfileId: null,
  activeModelId: null,
  profiles: [],
};

function getMemStorage(): typeof import('../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage').default | null {
  try {
    return require('../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage').default ?? null;
  } catch {
    return null;
  }
}

function remoteKeySlot(profileId: string): string {
  return `remote_srv_key_${profileId}`;
}

export function normalizeOpenAiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

export async function saveRemoteServerApiKey(profileId: string, apiKey: string): Promise<boolean> {
  const storage = getMemStorage();
  const clean = apiKey.trim();
  if (!storage) return false;
  if (!clean) {
    if (typeof storage.deleteSecureToken === 'function') {
      return storage.deleteSecureToken(remoteKeySlot(profileId));
    }
    return false;
  }
  if (typeof storage.saveSecureToken === 'function') {
    return storage.saveSecureToken(remoteKeySlot(profileId), clean);
  }
  return false;
}

export async function loadRemoteServerApiKey(profileId: string): Promise<string> {
  const storage = getMemStorage();
  if (!storage || typeof storage.getSecureToken !== 'function') return '';
  try {
    return (await storage.getSecureToken(remoteKeySlot(profileId))) || '';
  } catch {
    return '';
  }
}

export async function loadRemoteServersState(): Promise<RemoteServerConfigState> {
  try {
    const raw = await AsyncStorage.getItem(REMOTE_SERVERS_STATE_KEY);
    if (!raw) return DEFAULT_REMOTE_SERVERS_STATE;
    const parsed = JSON.parse(raw);
    const profiles = Array.isArray(parsed?.profiles)
      ? parsed.profiles.filter(
          (p: any): p is RemoteServerProfile =>
            Boolean(p && typeof p.id === 'string' && typeof p.baseUrl === 'string'),
        )
      : [];
    const activeId =
      typeof parsed?.activeProfileId === 'string' &&
      profiles.some((p: RemoteServerProfile) => p.id === parsed.activeProfileId)
        ? parsed.activeProfileId
        : null;
    return {
      enabled: Boolean(parsed?.enabled && activeId),
      activeProfileId: activeId,
      activeModelId: typeof parsed?.activeModelId === 'string' ? parsed.activeModelId : null,
      profiles,
    };
  } catch {
    return DEFAULT_REMOTE_SERVERS_STATE;
  }
}

export async function saveRemoteServersState(state: RemoteServerConfigState): Promise<void> {
  try {
    await AsyncStorage.setItem(REMOTE_SERVERS_STATE_KEY, JSON.stringify(state));
  } catch {
    // Non-fatal
  }
  remoteListeners.forEach((cb) => {
    try {
      cb(state);
    } catch {
      // Ignore listener failure
    }
  });
}

export async function fetchRemoteServerModels(
  baseUrl: string,
  apiKey?: string,
): Promise<string[]> {
  const normalized = normalizeOpenAiBaseUrl(baseUrl);
  if (!normalized) {
    throw new Error('Enter a valid http:// or https:// server URL.');
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  const resp = await fetch(`${normalized}/models`, { method: 'GET', headers });
  if (!resp.ok) {
    throw new Error(`Server responded with HTTP ${resp.status}`);
  }
  const json = await resp.json();
  const data = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  const ids: string[] = [];
  for (const item of data) {
    const id = typeof item === 'string' ? item : String(item?.id || item?.name || '').trim();
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export interface RemoteChatMessageInput {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface RemoteStreamResult {
  text: string;
  ttftMs: number;
  decodeTokPerSec: number;
  decodeTokens: number;
}

export function parseOpenAiSseChunkLines(
  rawText: string,
  fromCursor: number,
): { nextCursor: number; deltas: string[]; done: boolean } {
  const slice = rawText.slice(fromCursor);
  const lastNewline = slice.lastIndexOf('\n');
  if (lastNewline < 0) {
    return { nextCursor: fromCursor, deltas: [], done: false };
  }
  const completePart = slice.slice(0, lastNewline + 1);
  const nextCursor = fromCursor + lastNewline + 1;
  const deltas: string[] = [];
  let done = false;

  for (const line of completePart.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') {
      done = true;
      continue;
    }
    try {
      const parsed = JSON.parse(payload);
      const deltaText = parsed?.choices?.[0]?.delta?.content;
      if (typeof deltaText === 'string' && deltaText.length > 0) {
        deltas.push(deltaText);
      }
    } catch {
      // Ignore malformed/partial SSE JSON lines
    }
  }
  return { nextCursor, deltas, done };
}

export async function streamRemoteChatCompletion(params: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  messages: RemoteChatMessageInput[];
  temperature?: number;
  topP?: number | null;
  topK?: number | null;
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
}): Promise<RemoteStreamResult> {
  const normalized = normalizeOpenAiBaseUrl(params.baseUrl);
  if (!normalized) {
    throw new Error('Remote OpenAI server URL is invalid.');
  }

  const startedAt = Date.now();
  let firstTokenAt: number | null = null;
  let accumulated = '';
  let chunkCount = 0;

  const requestBody: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    stream: true,
    ...(typeof params.temperature === 'number' ? { temperature: params.temperature } : {}),
    ...(typeof params.topP === 'number' ? { top_p: params.topP } : {}),
    ...(typeof params.topK === 'number' ? { top_k: params.topK } : {}),
  };

  if (typeof XMLHttpRequest !== 'undefined') {
    return new Promise<RemoteStreamResult>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let cursor = 0;
      let settled = false;

      const onAbort = () => {
        if (settled) return;
        settled = true;
        xhr.abort();
        reject(new Error('Aborted'));
      };
      if (params.signal?.aborted) {
        onAbort();
        return;
      }
      params.signal?.addEventListener('abort', onAbort);

      const cleanup = () => {
        params.signal?.removeEventListener('abort', onAbort);
      };

      const consumeProgress = () => {
        const respText = xhr.responseText || '';
        if (respText.length <= cursor) return;
        const { nextCursor, deltas } = parseOpenAiSseChunkLines(respText, cursor);
        cursor = nextCursor;
        for (const delta of deltas) {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          chunkCount += 1;
          accumulated += delta;
          params.onToken?.(delta);
        }
      };

      xhr.open('POST', `${normalized}/chat/completions`, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (params.apiKey?.trim()) {
        xhr.setRequestHeader('Authorization', `Bearer ${params.apiKey.trim()}`);
      }
      xhr.onprogress = consumeProgress;
      xhr.onload = () => {
        cleanup();
        if (settled) return;
        settled = true;
        consumeProgress();
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(new Error(`Remote server HTTP ${xhr.status}: ${xhr.responseText || 'Request failed'}`));
          return;
        }
        // Handle non-SSE JSON completion fallback cleanly
        if (!accumulated && xhr.responseText) {
          try {
            const json = JSON.parse(xhr.responseText);
            const fullMsg = json?.choices?.[0]?.message?.content;
            if (typeof fullMsg === 'string' && fullMsg) {
              if (firstTokenAt === null) firstTokenAt = Date.now();
              accumulated = fullMsg;
              chunkCount = Math.max(1, Math.round(fullMsg.length / 4));
              params.onToken?.(fullMsg);
            }
          } catch {
            // Tail already consumed as SSE
          }
        }
        const elapsedMs = Math.max(1, Date.now() - startedAt);
        const ttftMs = firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : elapsedMs;
        const decodeSec = Math.max(0.01, (Date.now() - (firstTokenAt ?? startedAt)) / 1000);
        resolve({
          text: accumulated,
          ttftMs,
          decodeTokens: chunkCount,
          decodeTokPerSec: chunkCount > 0 ? chunkCount / decodeSec : 0,
        });
      };
      xhr.onerror = () => {
        cleanup();
        if (settled) return;
        settled = true;
        reject(new Error('Could not connect to remote OpenAI server.'));
      };
      xhr.send(JSON.stringify(requestBody));
    });
  }

  // Fetch non-XHR fallback for test/Node environments
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey?.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }
  const resp = await fetch(`${normalized}/chat/completions`, {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({ ...requestBody, stream: false }),
  });
  if (!resp.ok) {
    throw new Error(`Remote server HTTP ${resp.status}`);
  }
  const json = await resp.json();
  const content = String(json?.choices?.[0]?.message?.content || '');
  if (content) params.onToken?.(content);
  const elapsedMs = Math.max(1, Date.now() - startedAt);
  const tokens = Math.max(1, Math.round(content.length / 4));
  return {
    text: content,
    ttftMs: elapsedMs,
    decodeTokens: tokens,
    decodeTokPerSec: tokens / Math.max(0.01, elapsedMs / 1000),
  };
}
