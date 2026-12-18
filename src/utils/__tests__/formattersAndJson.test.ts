jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
}));

import {
  formatBytes,
  formatBytesGB,
  formatBytesMB,
  formatContextCapLabel,
  formatEtaSeconds,
  formatFileSize,
  formatMediaDuration,
  formatThinkingDuration,
  parseModelSizeBytes,
} from '../formatters';
import {
  extractJsonObjectFromModelOutput,
  stripThinkingAndCodeFences,
} from '../codeFenceAndBreak';
import { composeEffectivePersonalizationSummary } from '../../prompts/contextBuilders';
import type { AssistantProfile } from '../../store/slices/assistantProfilesSlice';
import { DEFAULT_PERSONALIZATION_STATE } from '../../services/personalizationService';

describe('formatters, model JSON extraction & personalization prompt composition', () => {
  it('formats byte sizes consistently across compact, detailed, and attachment helpers', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(0, { zeroLabel: 'Unknown size' })).toBe('Unknown size');
    expect(formatBytes(512 * 1024 * 1024)).toBe('512.0 MB');
    expect(formatBytes(512 * 1024 * 1024, { compactMb: true })).toBe('512 MB');
    expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.50 GB');

    expect(formatFileSize(undefined)).toBe('');
    expect(formatFileSize(800)).toBe('800 B');
    expect(formatFileSize(4096)).toBe('4 KB');
    expect(formatFileSize(3 * 1024 * 1024)).toBe('3.0 MB');

    expect(formatBytesGB(2 * 1024 ** 3)).toBe('2.00 GB');
    expect(formatBytesMB(256 * 1024 ** 2)).toBe('256 MB');
  });

  it('parses catalog size labels and formats durations, ETAs, and context caps', () => {
    expect(parseModelSizeBytes('2.5 GB')).toBe(Math.round(2.5 * 1024 ** 3));
    expect(parseModelSizeBytes('850 MB')).toBe(850 * 1024 ** 2);
    expect(parseModelSizeBytes('unknown', 1234)).toBe(1234);

    expect(formatThinkingDuration(0)).toBe('0s');
    expect(formatThinkingDuration(75)).toBe('1m 15s');
    expect(formatThinkingDuration(3665)).toBe('1h 1m');

    expect(formatEtaSeconds(undefined)).toBe('');
    expect(formatEtaSeconds(42)).toBe('~42s left');
    expect(formatEtaSeconds(125)).toBe('~2m 5s left');
    expect(formatEtaSeconds(3600)).toBe('~1h left');

    expect(formatMediaDuration(0)).toBe('');
    expect(formatMediaDuration(65000)).toBe('1:05');

    expect(formatContextCapLabel(4096)).toBe('4K');
    expect(formatContextCapLabel(1048576)).toBe('1M');
  });

  it('strips think blocks and Markdown fences before extracting JSON objects', () => {
    const raw = [
      '<think>Let me analyze the query first...</think>',
      '```json',
      'Here is the output: {"r": "search", "q": "latest release"}',
      '```',
    ].join('\n');

    expect(stripThinkingAndCodeFences(raw)).toContain('"r": "search"');
    expect(extractJsonObjectFromModelOutput<{ r: string; q: string }>(raw)).toEqual({
      r: 'search',
      q: 'latest release',
    });
    expect(extractJsonObjectFromModelOutput('["not", "an", "object"]')).toBeNull();
    expect(extractJsonObjectFromModelOutput('not valid json {broken}')).toBeNull();
  });

  it('composes effective personalization summary including roleplay fields consistently', () => {
    const roleplayProfile: AssistantProfile = {
      id: 'rp-1',
      name: 'Det. Hayes',
      description: 'Noir detective',
      systemPrompt: 'Stay terse.',
      kind: 'roleplay',
      createdAt: 0,
      roleplayFields: {
        aiRole: 'Lead Detective',
        userRole: 'Partner',
        scenario: 'Rainy precinct archive',
      },
    };
    const combined = composeEffectivePersonalizationSummary(
      {
        ...DEFAULT_PERSONALIZATION_STATE,
        enabled: true,
        displayName: 'Alex',
      },
      roleplayProfile,
    );
    expect(combined).toContain('User Profile: Alex');
    expect(combined).toContain('Assistant profile (Det. Hayes):');
    expect(combined).toContain('Your Role: Lead Detective');
    expect(combined).toContain('Scenario: Rainy precinct archive');
    expect(combined).toContain('Stay terse.');
  });
});
