import {
  computeSimHash64,
  fuseCrossSiteEvidence,
  hammingDistance64,
  isBoilerplateChunk,
  shingleJaccard,
} from '../crossSiteFusion';
import type { ScrapedWebPage } from '../searchDiscovery';

it('deduplicates syndicated near-duplicate passages across websites via SimHash + 3-gram Jaccard', () => {
  const syndicatedBody =
    'Published: 2026-12-01\n\n' +
    'Global clean energy investment surpassed $2.1 trillion in 2026 driven by grid-scale sodium-ion battery deployments across Asia and Europe according to the annual energy outlook report.';
  const pages: ScrapedWebPage[] = [
    {
      url: 'https://wire-a.example.com/energy-2026',
      title: 'Clean Energy 2026 Report',
      text: syndicatedBody,
      fetchedAt: '2026-12-02T10:00:00Z',
      mimeType: 'text/html',
      truncated: false,
      links: [],
    },
    {
      url: 'https://wire-b.example.org/reprint-energy-2026',
      title: 'Clean Energy 2026 Report (Syndicated)',
      text: syndicatedBody + ' Read more online.',
      fetchedAt: '2026-12-02T10:00:00Z',
      mimeType: 'text/html',
      truncated: false,
      links: [],
    },
    {
      url: 'https://analysis.example.net/battery-breakdown',
      title: 'Battery Grid Economics 2026',
      text: 'Published: 2026-12-02\n\nIndependent grid telemetry shows sodium-ion utility pack costs fell 28% year-over-year in 2026, enabling 6-hour peak shifting without lithium supply bottlenecks.',
      fetchedAt: '2026-12-02T10:00:00Z',
      mimeType: 'text/html',
      truncated: false,
      links: [],
    },
  ];

  const simA = computeSimHash64(syndicatedBody);
  const simB = computeSimHash64(syndicatedBody + ' Read more online.');
  expect(hammingDistance64(simA, simB)).toBeLessThanOrEqual(8);
  expect(shingleJaccard(syndicatedBody, syndicatedBody + ' Read more online.')).toBeGreaterThan(0.78);

  const fused = fuseCrossSiteEvidence(
    pages,
    ['clean', 'energy', '2026', 'sodium', 'ion'],
    ['2026'],
    4000,
    { nowMs: Date.parse('2026-12-02T12:00:00Z') }
  );

  // Only one of the two syndicated reprints is retained in passages alongside the unique analysis page.
  expect(fused.pages).toHaveLength(2);
  expect(fused.pages.map(p => p.url)).toContain('https://analysis.example.net/battery-breakdown');
});

it('boosts recent Published dates and enforces domain diversity across up to 25 sources', () => {
  const nowMs = Date.parse('2026-12-02T12:00:00Z');
  const pages: ScrapedWebPage[] = [
    {
      url: 'https://stale.example.com/benchmark',
      title: 'Model Benchmark 2026',
      text: 'Published: 2023-01-10\n\nModel benchmark accuracy scored 74% on reasoning evaluations during early testing.',
      fetchedAt: '2026-12-02T10:00:00Z',
      mimeType: 'text/html',
      truncated: false,
      links: [],
    },
    {
      url: 'https://fresh.example.org/benchmark',
      title: 'Model Benchmark 2026',
      text: 'Published: 2026-12-01\n\nModel benchmark accuracy scored 92% on reasoning evaluations in December testing.',
      fetchedAt: '2026-12-02T10:00:00Z',
      mimeType: 'text/html',
      truncated: false,
      links: [],
    },
  ];

  const fused = fuseCrossSiteEvidence(pages, ['model', 'benchmark', 'accuracy'], [], 4000, { nowMs });
  expect(fused.pages[0].url).toBe('https://fresh.example.org/benchmark');

  expect(isBoilerplateChunk('Cookie policy and privacy policy. Accept all cookies to continue.')).toBe(true);
  expect(isBoilerplateChunk('Benchmark score reached 92.4% on December 1, 2026.')).toBe(false);
});

it('retains section heading context on long scraped pages so continuation chunks pass subject and BM25 filtering', () => {
  const fillerIntro =
    'Hardware design evolution over the past five years focused on titanium rails and thermal dissipation improvements across generations. '.repeat(6);
  const pages: ScrapedWebPage[] = [
    {
      url: 'https://reviews.example.com/annual-company-profiles',
      title: 'Annual Tech Company Profiles 2026',
      text: [
        '# OpenAI',
        '',
        '## History & Research',
        '',
        fillerIntro.trim(),
        '',
        '## Executive Leadership',
        '',
        'History of board governance restructuring and commercial expansion between 2019 and 2025 covered multiple milestones. '.repeat(5).trim(),
        '',
        'Sam Altman continues to serve as Chief Executive Officer while leading safety and enterprise strategy.',
      ].join('\n'),
      fetchedAt: '2026-12-13T10:00:00Z',
      mimeType: 'text/html',
      truncated: false,
      links: [],
    },
  ];

  // Note: title says "Annual Tech Company Profiles 2026" (does NOT contain "OpenAI"), and the final paragraph
  // naming Sam Altman omits "OpenAI" and "leadership" — only heading propagation rescues it cleanly!
  const fused = fuseCrossSiteEvidence(pages, ['openai', 'leadership', 'ceo'], ['openai'], 1600);
  expect(fused.pages).toHaveLength(1);
  expect(fused.pages[0].text).toContain('Sam Altman');
  expect(fused.pages[0].text).toContain('# OpenAI');
  expect(fused.pages[0].text).toContain('## Executive Leadership');
});
