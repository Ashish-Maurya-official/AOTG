function getAsyncStorage(): {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, val: string) => Promise<void>;
} | null {
  try {
    const mod = require('@react-native-async-storage/async-storage');
    return mod?.default ?? mod ?? null;
  } catch {
    return null;
  }
}

export type ByokSearchProvider = 'none' | 'tavily' | 'brave' | 'exa';

export interface WebSearchSettingsState {
  deepResearchEnabled: boolean;
  byokProvider: ByokSearchProvider;
  byokApiKey: string;
  jinaReaderEnabled: boolean;
}

export interface ExternalSearchHit {
  url: string;
  title: string;
  snippet?: string;
  publishedAt?: string;
}

const WEB_SETTINGS_STORAGE_KEY = '@aotg/web_search_settings_v1';

const DEFAULT_SETTINGS: WebSearchSettingsState = {
  deepResearchEnabled: false,
  byokProvider: 'none',
  byokApiKey: '',
  jinaReaderEnabled: false,
};

let cachedSettings: WebSearchSettingsState | null = null;
const settingsListeners = new Set<(next: WebSearchSettingsState) => void>();

export function getWebSearchSettingsSync(): WebSearchSettingsState {
  return cachedSettings ?? DEFAULT_SETTINGS;
}

export async function loadWebSearchSettings(): Promise<WebSearchSettingsState> {
  if (cachedSettings) return cachedSettings;
  try {
    const storage = getAsyncStorage();
    const raw = storage ? await storage.getItem(WEB_SETTINGS_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      const provider =
        parsed?.byokProvider === 'tavily' ||
        parsed?.byokProvider === 'brave' ||
        parsed?.byokProvider === 'exa'
          ? parsed.byokProvider
          : 'none';
      cachedSettings = {
        deepResearchEnabled: Boolean(parsed?.deepResearchEnabled),
        byokProvider: provider,
        byokApiKey: typeof parsed?.byokApiKey === 'string' ? parsed.byokApiKey.trim() : '',
        jinaReaderEnabled: Boolean(parsed?.jinaReaderEnabled),
      };
      return cachedSettings;
    }
  } catch {
    // Non-fatal storage error
  }
  cachedSettings = { ...DEFAULT_SETTINGS };
  return cachedSettings;
}

export async function saveWebSearchSettings(
  patch: Partial<WebSearchSettingsState>,
): Promise<WebSearchSettingsState> {
  const current = await loadWebSearchSettings();
  const next: WebSearchSettingsState = {
    deepResearchEnabled:
      patch.deepResearchEnabled !== undefined
        ? Boolean(patch.deepResearchEnabled)
        : current.deepResearchEnabled,
    byokProvider: patch.byokProvider ?? current.byokProvider,
    byokApiKey:
      patch.byokApiKey !== undefined ? patch.byokApiKey.trim() : current.byokApiKey,
    jinaReaderEnabled:
      patch.jinaReaderEnabled !== undefined
        ? Boolean(patch.jinaReaderEnabled)
        : current.jinaReaderEnabled,
  };
  cachedSettings = next;
  const storage = getAsyncStorage();
  if (storage) {
    await storage.setItem(WEB_SETTINGS_STORAGE_KEY, JSON.stringify(next)).catch(() => {});
  }
  settingsListeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // Ignore UI errors
    }
  });
  return next;
}

export function subscribeWebSearchSettings(
  listener: (next: WebSearchSettingsState) => void,
): () => void {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}

export function resetWebSearchSettingsForTests(): void {
  cachedSettings = { ...DEFAULT_SETTINGS };
  settingsListeners.clear();
}

export async function searchWithByokProvider(
  query: string,
  settings: WebSearchSettingsState,
  signal: AbortSignal,
  maxResults = 6,
): Promise<ExternalSearchHit[]> {
  const apiKey = settings.byokApiKey.trim();
  if (!apiKey || settings.byokProvider === 'none') return [];

  if (settings.byokProvider === 'tavily') {
    const resp = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: 'basic',
        max_results: maxResults,
        include_raw_content: false,
      }),
      signal,
    });
    if (!resp.ok) throw new Error(`Tavily error (${resp.status})`);
    const data = (await resp.json()) as {
      results?: Array<{ url?: string; title?: string; content?: string; published_date?: string }>;
    };
    return (data.results ?? [])
      .filter((r) => typeof r.url === 'string' && r.url.startsWith('https://'))
      .map((r) => ({
        url: r.url!,
        title: (r.title || r.url!).slice(0, 180),
        snippet: r.content?.slice(0, 500),
        publishedAt: r.published_date,
      }));
  }

  if (settings.byokProvider === 'brave') {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': apiKey,
      },
      signal,
    });
    if (!resp.ok) throw new Error(`Brave Search error (${resp.status})`);
    const data = (await resp.json()) as {
      web?: { results?: Array<{ url?: string; title?: string; description?: string }> };
    };
    return (data.web?.results ?? [])
      .filter((r) => typeof r.url === 'string' && r.url.startsWith('https://'))
      .map((r) => ({
        url: r.url!,
        title: (r.title || r.url!).slice(0, 180),
        snippet: r.description?.slice(0, 500),
      }));
  }

  if (settings.byokProvider === 'exa') {
    const resp = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        query,
        numResults: maxResults,
        type: 'auto',
        contents: { text: { maxCharacters: 600 } },
      }),
      signal,
    });
    if (!resp.ok) throw new Error(`Exa Search error (${resp.status})`);
    const data = (await resp.json()) as {
      results?: Array<{ url?: string; title?: string; text?: string; publishedDate?: string }>;
    };
    return (data.results ?? [])
      .filter((r) => typeof r.url === 'string' && r.url.startsWith('https://'))
      .map((r) => ({
        url: r.url!,
        title: (r.title || r.url!).slice(0, 180),
        snippet: r.text?.slice(0, 500),
        publishedAt: r.publishedDate,
      }));
  }

  return [];
}

export async function fetchViaJinaReader(
  httpsUrl: string,
  signal: AbortSignal,
): Promise<{ title: string; text: string } | null> {
  if (!httpsUrl.startsWith('https://')) return null;
  const target = `https://r.jina.ai/${httpsUrl}`;
  const resp = await fetch(target, {
    method: 'GET',
    headers: { Accept: 'text/plain' },
    signal,
  });
  if (!resp.ok) return null;
  const raw = (await resp.text()).trim();
  if (!raw || raw.length < 60) return null;
  const titleMatch = /^Title:\s*(.+)$/m.exec(raw);
  const title = titleMatch ? titleMatch[1].trim() : httpsUrl;
  return {
    title,
    text: raw.slice(0, 24000),
  };
}
