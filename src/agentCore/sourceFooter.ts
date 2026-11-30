import type { EvidenceSource } from './types';

function fetchedTime(raw: string): string {
  if (!raw) return '';
  const date = new Date(raw.replace(/(\.\d{3})\d+(?=Z|[+-]\d\d:\d\d$)/, '$1'));
  if (!Number.isFinite(date.getTime())) return raw;
  try {
    const parts = new Intl.DateTimeFormat(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const part = (name: string) => parts.find(value => value.type === name)?.value ?? '';
    return `${part('month')} ${part('day')}, ${part('hour')}:${part('minute')}`;
  } catch {
    return raw;
  }
}

export function formatSourceFooter(json?: string, chatText?: string): string {
  if (!json) return '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return '';
  }
  if (!Array.isArray(parsed)) return '';
  const sources = parsed.filter((item): item is EvidenceSource =>
    typeof item?.url === 'string' && item.url.startsWith('https://'),
  );
  if (!sources.length) return '';
  const lines = sources.map(source => {
    const title = String(source.title ?? '').replace(/[\[\]\r\n]/g, ' ').slice(0, 160);
    const url = source.url.replace(/\(/g, '%28').replace(/\)/g, '%29');
    const fetched = fetchedTime(String(source.fetchedAt ?? ''));
    return `- [${title.trim() ? title : 'Source'}](${url})${fetched ? ' — fetched ' + fetched : ''}`;
  });
  const openFence = chatText && (chatText.match(/```/g)?.length ?? 0) % 2 === 1;
  return (openFence ? '\n```' : '') + '\n\nSources checked:\n' + lines.join('\n');
}
