import { chunkText, lexicalRetriever, mergeEvidenceChunks, retrieveContext } from '../retrieval';

it('retrieves Hindi and mixed-language content without stripping Unicode', () => {
  const text = '[Page 1]\nदिल्ली में मौसम साफ है और तापमान 25 डिग्री है।\n\n[Page 2]\nReact Native uses components.';
  expect(retrieveContext('दिल्ली मौसम', text, 1000)).toContain('25 डिग्री');
  expect(retrieveContext('React components', text, 1000)).toContain('[Page 2]');
});

it('returns no evidence for unrelated questions and stop-word-only matches', () => {
  expect(retrieveContext('quantum entanglement', 'The capital is Delhi.', 1000)).toBe('');
  expect(retrieveContext('What is quantum?', 'The capital is Delhi.', 1000)).toBe('');
});

it('bounds a single huge page and always honors a small context budget', () => {
  const text = '[Page 9]\n' + 'weather '.repeat(10000);
  const chunks = chunkText(text);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.every(chunk => chunk.text.length <= 1200 && chunk.metadata === '[Page 9]')).toBe(true);
  expect(retrieveContext('weather', text, 90).length).toBeLessThanOrEqual(90);
  expect(retrieveContext('weather', text, 0)).toBe('');
});

it('explicitly supports overview queries and an interchangeable retriever', () => {
  expect(retrieveContext('Summarize', 'First paragraph.\n\nSecond paragraph.', 1000)).toContain('Second paragraph');
  expect(retrieveContext('सारांश', 'दिल्ली का विवरण।', 1000)).toContain('दिल्ली');
  const retriever = { retrieve: jest.fn(() => [{ index: 4, text: 'Semantic match', metadata: '[Page 5]' }]) };
  expect(retrieveContext('custom query', 'Original content', 1000, retriever)).toContain('Semantic match');
  expect(retriever.retrieve).toHaveBeenCalled();
});

it('ranks a focused match ahead of an oversized weak match', () => {
  const chunks = [{ index: 0, text: 'price ' + 'unrelated '.repeat(100), metadata: '' }, { index: 1, text: 'price 250', metadata: '' }];
  expect(lexicalRetriever.retrieve('price', chunks, 1)[0].index).toBe(1);
});

it('preserves multiple sampled sections under a small summary budget', () => {
  const text = Array.from({ length: 6 }, (_, index) => `[Page ${index + 1}]\nDetail ${index + 1}: ${'content '.repeat(100)}`).join('\n\n');
  const result = retrieveContext('summarize', text, 500);
  expect(result).toContain('Detail 1');
  expect(result).toContain('Detail 6');
  expect(result.length).toBeLessThanOrEqual(500);
});

it('does not split Unicode surrogate pairs at chunk or context boundaries', () => {
  const text = 'x'.repeat(63) + '🌍'.repeat(100);
  const chunks = chunkText(text, 64);
  expect(chunks.map(chunk => chunk.text).join('')).toBe(text);
  expect(chunks.every(chunk => !/[\uD800-\uDBFF]$/.test(chunk.text))).toBe(true);
  expect(retrieveContext('summarize', text, 76)).not.toMatch(/[\uD800-\uDBFF]$/);
});

it('only appends chunks[0] when remaining maxChars allows without squeezing higher-BM25 passages', () => {
  const intro = '[Page 1]\n' + 'Unrelated preamble overview text about corporate history. '.repeat(5).trim();
  const bestMatch = '[Page 4]\nQuantum processor error rate dropped to 0.14% in 2026 lab trials.';
  const text = `${intro}\n\n[Page 2]\nGeneral filler section.\n\n[Page 3]\nMore filler.\n\n${bestMatch}`;

  // Budget fits bestMatch cleanly (~80 chars) but cannot fit intro (~280 chars)
  const tight = retrieveContext('quantum error rate', text, 140);
  expect(tight).toContain('0.14%');
  expect(tight).not.toContain('corporate history');

  // Budget large enough for both preserves bestMatch plus opening context
  const roomy = retrieveContext('quantum error rate', text, 800);
  expect(roomy).toContain('0.14%');
  expect(roomy).toContain('corporate history');
});

it('propagates Markdown section headers, guards orphan headings, overlaps tails, and merges cleanly', () => {
  const doc = [
    '# Phone A',
    '',
    'Opening paragraph about Phone A performance. '.repeat(6).trim(),
    '',
    '## Battery Life',
    '',
    'Paragraph one describing standby efficiency. '.repeat(6).trim(),
    '',
    'Paragraph two reporting 33 hours of continuous 5G video playback in lab tests.',
    '',
    '# Phone B',
    '',
    '## Display',
    'LTPO OLED panel hits 2600 nits peak brightness.',
  ].join('\n');

  const chunks = chunkText(doc, 320, { overlapChars: 90, preserveHeaders: true });
  expect(chunks.length).toBeGreaterThanOrEqual(3);
  // Phone A chunk must NOT end with an orphan Phone B / Battery Life heading
  expect(chunks[0].text.endsWith('# Phone B')).toBe(false);
  expect(chunks[0].text.endsWith('## Battery Life')).toBe(false);

  // Overflow chunk carrying Paragraph two must inherit "# Phone A" + "## Battery Life" and overlap tail
  const batteryChunk = chunks.find(c => c.text.includes('33 hours'));
  expect(batteryChunk).toBeDefined();
  expect(batteryChunk!.text).toContain('# Phone A');
  expect(batteryChunk!.text).toContain('## Battery Life');
  expect(batteryChunk!.text).toContain('standby efficiency.');
  expect(batteryChunk!.headingPath).toEqual(['# Phone A', '## Battery Life']);

  // Single-newline heading "# Phone B\n## Display\nLTPO..." parses both levels cleanly without leaking Phone A overlap
  const phoneBChunk = chunks.find(c => c.text.includes('2600 nits'));
  expect(phoneBChunk).toBeDefined();
  expect(phoneBChunk!.text).toContain('# Phone B');
  expect(phoneBChunk!.text).not.toContain('33 hours');

  // Merging consecutive Phone A battery chunks strips duplicate headings and overlap text
  const batteryChunks = chunks.filter(c => c.headingPath?.includes('## Battery Life'));
  const merged = mergeEvidenceChunks(batteryChunks);
  expect(merged.match(/## Battery Life/g)?.length).toBe(1);
  expect(merged.match(/standby efficiency/g)?.length).toBe(6);
  expect(merged).toContain('33 hours of continuous 5G video playback');
});

it('splits long unbroken scraper blocks at sentence/word boundaries with intra-block overlap', () => {
  const longPara =
    'Earlier this quarter engineering teams migrated storage backends cleanly without downtime across edge PoPs. ' +
    'Later benchmark telemetry verified median query latency dropped from 420ms to 118ms after index compaction. ' +
    'Final rollout completed in December 2026 across all production clusters worldwide.';
  const chunks = chunkText(longPara, 160, { overlapChars: 55, preserveHeaders: true });
  expect(chunks.length).toBeGreaterThanOrEqual(2);
  // Every chunk stays bounded and avoids slicing inside middle of numbers/words like "420ms" -> "42|0ms"
  expect(chunks.every(c => c.text.length <= 160)).toBe(true);
  expect(chunks.some(c => c.text.includes('118ms'))).toBe(true);
  const merged = mergeEvidenceChunks(chunks);
  expect(merged).toContain('Earlier this quarter');
  expect(merged).toContain('Final rollout completed in December 2026');
  expect(merged.match(/index compaction/g)?.length).toBe(1);
});
