import type { EvidenceSource } from './types';

export interface DomainSourceGroup {
  host: string;
  iconUrl?: string;
  items: Array<{ source: EvidenceSource; citationIndex: number }>;
}

export function extractSourceHost(rawUrl: string): string {
  const withoutScheme = rawUrl.trim().replace(/^https?:\/\//i, '');
  const authority = withoutScheme.split(/[/?#]/)[0] ?? '';
  return authority.replace(/^www\./i, '').toLowerCase() || rawUrl;
}

export function splitSourceFooter(text: string): {
  bodyText: string;
  footerSources: EvidenceSource[];
} {
  if (!text) return { bodyText: '', footerSources: [] };
  const footerMatch = /(?:(?:\r?\n){1,2}|^)Sources checked:\s*\r?\n([\s\S]*)$/i.exec(text);
  if (!footerMatch) return { bodyText: text, footerSources: [] };

  const lines = footerMatch[1].split(/\r?\n/);
  const footerSources: EvidenceSource[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const lineMatch = /^\s*[-*]\s+\[([^\]]+)\]\((https:\/\/[^\s)]+)\)(?:\s+—\s+fetched\s+(.+))?\s*$/i.exec(lines[i]);
    if (!lineMatch) continue;
    const rawUrl = lineMatch[2].replace(/%28/g, '(').replace(/%29/g, ')');
    footerSources.push({
      id: `footer-${i + 1}`,
      title: lineMatch[1].trim() || extractSourceHost(rawUrl),
      url: rawUrl,
      fetchedAt: lineMatch[3]?.trim() ?? '',
    });
  }

  if (!footerSources.length) {
    return { bodyText: text, footerSources: [] };
  }
  const bodyText = text.slice(0, footerMatch.index).trimEnd();
  return { bodyText, footerSources };
}

export function mergeUniqueSources(
  primary?: EvidenceSource[],
  secondary?: EvidenceSource[]
): EvidenceSource[] {
  const merged: EvidenceSource[] = [];
  const seen = new Set<string>();
  const appendList = (list?: EvidenceSource[]) => {
    if (!list?.length) return;
    for (const source of list) {
      if (!source?.url || seen.has(source.url)) continue;
      seen.add(source.url);
      merged.push(source);
    }
  };
  appendList(primary);
  appendList(secondary);
  return merged;
}

export function groupSourcesByDomain(sources: EvidenceSource[]): DomainSourceGroup[] {
  const groups = new Map<string, DomainSourceGroup>();
  for (let i = 0; i < sources.length; i += 1) {
    const source = sources[i];
    const host = extractSourceHost(source.url);
    let group = groups.get(host);
    if (!group) {
      group = {
        host,
        ...(source.iconUrl ? { iconUrl: source.iconUrl } : {}),
        items: [],
      };
      groups.set(host, group);
    } else if (!group.iconUrl && source.iconUrl) {
      group.iconUrl = source.iconUrl;
    }
    group.items.push({ source, citationIndex: i + 1 });
  }
  return [...groups.values()];
}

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

export function parseEvidenceSourcesJson(json?: string): EvidenceSource[] {
  if (!json) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is EvidenceSource =>
      typeof item?.url === 'string' && item.url.startsWith('https://'),
  );
}

export function formatSourceFooter(json?: string, chatText?: string): string {
  const sources = parseEvidenceSourcesJson(json);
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
