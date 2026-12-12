// Set this origin to the deployed AOTG FastAPI service before distribution.
export const SERVICE_ORIGIN: string = 'https://aotg.example.invalid';
export const PRIVACY_URL = SERVICE_ORIGIN + '/api/privacy';
export const serviceConfigured = /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(SERVICE_ORIGIN)
  && !/\.invalid(?::\d+)?$/i.test(SERVICE_ORIGIN);

export const reasons = ['Unsafe', 'Misleading', 'Offensive', 'Other'] as const;
export type ReportReason = typeof reasons[number];
export const MAX_REPORT_LENGTH = 4000;

export async function sendResponseReport(reason: ReportReason, excerpt: string): Promise<string> {
  if (!serviceConfigured) throw new Error('Reporting is not connected in this build. Nothing was sent.');
  const text = excerpt.trim();
  if (!text || text.length > MAX_REPORT_LENGTH) throw new Error('Check the response excerpt.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const result = await fetch(SERVICE_ORIGIN + '/api/reports', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, excerpt: text }),
      signal: controller.signal,
    });
    if (result.status !== 201) throw new Error();
    const receipt = await result.json();
    if (typeof receipt?.id !== 'string' || !receipt.id) throw new Error();
    return receipt.id;
  } catch {
    throw new Error('Could not confirm delivery. Check your connection and retry.');
  } finally {
    clearTimeout(timeout);
  }
}
