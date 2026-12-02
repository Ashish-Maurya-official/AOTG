import {
  extractSourceHost,
  formatSourceFooter,
  groupSourcesByDomain,
  mergeUniqueSources,
  splitSourceFooter,
} from '../sourceFooter';
import type { EvidenceSource } from '../types';

describe('sourceFooter utilities', () => {
  it('extracts normalized host without www or path', () => {
    expect(extractSourceHost('https://www.Reuters.com/world/india-news')).toBe('reuters.com');
    expect(extractSourceHost('https://en.wikipedia.org/wiki/AI')).toBe('en.wikipedia.org');
  });

  it('splits legacy Sources checked markdown footer from response text', () => {
    const sample: EvidenceSource[] = [
      {
        id: '1',
        title: 'Example (Guide)',
        url: 'https://www.example.com/path_(1)',
        fetchedAt: '2026-12-02T10:00:00Z',
      },
      {
        id: '2',
        title: 'Reuters Report',
        url: 'https://www.reuters.com/tech/ai',
        fetchedAt: '2026-12-02T10:01:00Z',
      },
    ];
    const footer = formatSourceFooter(JSON.stringify(sample), 'Main grounded answer [1].');
    const combined = `Main grounded answer [1].${footer}`;
    const { bodyText, footerSources } = splitSourceFooter(combined);

    expect(bodyText).toBe('Main grounded answer [1].');
    expect(footerSources).toHaveLength(2);
    expect(footerSources[0]).toMatchObject({
      title: 'Example (Guide)',
      url: 'https://www.example.com/path_(1)',
    });
    expect(footerSources[1]?.url).toBe('https://www.reuters.com/tech/ai');
  });

  it('does not strip unrelated prose containing Sources checked without markdown links', () => {
    const plain = 'Answer text.\n\nSources checked:\nNo links here, just prose.';
    const { bodyText, footerSources } = splitSourceFooter(plain);
    expect(bodyText).toBe(plain);
    expect(footerSources).toEqual([]);
  });

  it('merges unique sources and groups them by domain preserving citation order', () => {
    const primary: EvidenceSource[] = [
      { id: '1', title: 'R1', url: 'https://www.reuters.com/a', fetchedAt: '', iconUrl: 'https://reuters.com/icon.png' },
      { id: '2', title: 'W1', url: 'https://en.wikipedia.org/wiki/Test', fetchedAt: '' },
      { id: '3', title: 'R2', url: 'https://reuters.com/b', fetchedAt: '' },
    ];
    const secondary: EvidenceSource[] = [
      { id: '4', title: 'Dup', url: 'https://en.wikipedia.org/wiki/Test', fetchedAt: '' },
      { id: '5', title: 'B1', url: 'https://www.bbc.com/news', fetchedAt: '' },
    ];

    const merged = mergeUniqueSources(primary, secondary);
    expect(merged).toHaveLength(4);

    const groups = groupSourcesByDomain(merged);
    expect(groups.map(g => g.host)).toEqual(['reuters.com', 'en.wikipedia.org', 'bbc.com']);
    expect(groups[0]?.iconUrl).toBe('https://reuters.com/icon.png');
    expect(groups[0]?.items.map(i => i.citationIndex)).toEqual([1, 3]);
    expect(groups[1]?.items.map(i => i.citationIndex)).toEqual([2]);
    expect(groups[2]?.items.map(i => i.citationIndex)).toEqual([4]);
  });
});
