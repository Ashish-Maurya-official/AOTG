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
