import type { EvidenceSource, ToolResult } from '../agentCore/types';
import { extractSourceHost } from '../agentCore/sourceFooter';
import { matchingTerms, topicTerms } from '../plugins/web/searchDiscovery';
import { estimateChatTokens, fitChatText } from './contextBuilders';

export interface WebPassage {
  source: EvidenceSource;
  text: string;
}

// Keep citations bound to the actual passages, never to the order sites were visited.
export function readWebPassages(result: ToolResult): WebPassage[] {
  const sources = result.sources ?? [];
  if (result.content.startsWith('Saved from ')) {
    const entries = result.content.split(/\n\n(?=Saved from https:\/\/)/);
    return sources.flatMap((source, i) => {
      const prefix = `Saved from ${source.url}: `;
      const text = entries[i]?.startsWith(prefix) ? entries[i].slice(prefix.length).trim() : '';
      return text ? [{ source, text }] : [];
    });
  }
  try {
    const data = JSON.parse(result.content);
    const pages = Array.isArray(data.pages) ? data.pages : [{ url: data.url, text: data.evidence }];
    const byUrl = new Map(sources.map(source => [source.url, source]));
    const passages: WebPassage[] = [];
    for (const page of pages) {
      // The stateless coverage check also accepts the plugin's pages without UI metadata.
      const source = byUrl.get(page?.url) ?? (!result.sources && typeof page?.url === 'string'
        ? { id: String(passages.length + 1), url: page.url, title: page.title || '', fetchedAt: '' }
        : undefined);
      if (!source || typeof page.text !== 'string' || !page.text.trim()) continue;
      passages.push({ source, text: page.text.trim() });
      byUrl.delete(source.url);
    }
    return passages;
  } catch {
    return [];
  }
}

// Keep whole sentences when possible. A long introduction must not hide the answer.
function excerpt(text: string, terms: string[], budget: number): string {
  if (estimateChatTokens(text) <= budget) return text;
  const sentences = text.split(/(?:[.!?।](?=\s)|\n)+\s*/).filter(Boolean);
  let best = 0;
  let bestHits = 0;
  sentences.forEach((line, index) => {
    const hits = matchingTerms(terms, line);
    if (hits > bestHits) {
      best = index;
      bestHits = hits;
    }
  });
  const start = best ? text.indexOf(sentences[best]) : 0;
  const clipped = fitChatText(text.slice(start), budget);
  if (!clipped.endsWith('…')) return clipped;
  const boundary = clipped.search(/[.!?।](?=\s+[^.!?।]*$)/);
  return boundary > 0 ? clipped.slice(0, boundary + 1) : clipped;
}

export function packWebEvidence(passages: WebPassage[], question: string, budget: number) {
  const sources: EvidenceSource[] = [];
  const lines: string[] = [];
  const terms = topicTerms(question);
  const count = Math.min(passages.length, Math.max(1, Math.floor(budget / 85)));
  for (const { source, text } of passages.slice(0, count)) {
    const share = Math.floor(budget / (count - lines.length));
    const label = fitChatText(extractSourceHost(source.url), Math.min(16, share / 5));
    const title = source.title && source.title !== source.url ? fitChatText(source.title, Math.min(24, share / 5)) : '';
    const header = `[${lines.length + 1}] ${label}${title ? ' ' + title : ''}\n`;
    const body = excerpt(text, terms, share - estimateChatTokens(header) - 2);
    if (!body || body === '…') continue;
    lines.push(header + body);
    sources.push(source);
    budget -= estimateChatTokens(header + body + '\n');
  }
  return { text: lines.join('\n'), sources };
}
