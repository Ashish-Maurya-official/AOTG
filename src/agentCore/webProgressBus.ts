import type { VisitingSiteInfo } from './types';

export interface WebSearchProgressPayload {
  requestId?: string;
  batchId?: string;
  discovered?: number;
  scraped?: number;
  completed?: number;
  total?: number;
  succeeded?: number;
  verified?: number;
  statusLabel?: string;
  activeUrl?: string;
  activeIconUrl?: string;
}

const MAX_VISITING_SITES = 100;

export function mergeVisitingSite(
  existing: VisitingSiteInfo[],
  url?: string,
  iconUrl?: string,
): VisitingSiteInfo[] {
  const cleanUrl = typeof url === 'string' ? url.trim() : '';
  if (!cleanUrl) return existing;
  const cleanIcon = typeof iconUrl === 'string' && iconUrl.trim() ? iconUrl.trim() : undefined;
  const idx = existing.findIndex((item) => item.url === cleanUrl);
  if (idx >= 0) {
    if (!cleanIcon || existing[idx].iconUrl === cleanIcon) return existing;
    const next = existing.map((item, i) => (i === idx ? { ...item, iconUrl: cleanIcon } : item));
    return next;
  }
  const appended = [...existing, { url: cleanUrl, ...(cleanIcon ? { iconUrl: cleanIcon } : {}) }];
  return appended.length > MAX_VISITING_SITES ? appended.slice(appended.length - MAX_VISITING_SITES) : appended;
}

const batchSubscribers = new Map<string, (payload: WebSearchProgressPayload) => void>();

export function subscribeWebProgress(
  requestId: string,
  listener: (payload: WebSearchProgressPayload) => void
): () => void {
  batchSubscribers.set(requestId, listener);
  return () => {
    batchSubscribers.delete(requestId);
  };
}

export function hasWebProgressSubscriber(requestId: string): boolean {
  return batchSubscribers.has(requestId);
}

export function publishWebProgress(payload: WebSearchProgressPayload): void {
  if (payload.requestId) {
    batchSubscribers.get(payload.requestId)?.(payload);
    return;
  }
  if (payload.batchId) {
    for (const [reqId, listener] of batchSubscribers) {
      if (payload.batchId === reqId || payload.batchId.startsWith(`${reqId}:`)) {
        listener(payload);
      }
    }
  }
}
