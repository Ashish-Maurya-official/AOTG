const mockRouteTurn = jest.fn();

jest.mock('../../services/llmService', () => ({
  __esModule: true,
  default: {
    routeTurn: (...args: unknown[]) => mockRouteTurn(...args),
    isModelLoaded: jest.fn(async () => true),
    isGenerating: jest.fn(async () => false),
  },
}));

jest.mock('../../plugins/web', () => ({
  publicHttpsUrl: (raw: string) => new URL(raw).toString(),
}));

import { routeUserTurn, tryFastRoute } from '../queryRouter';
import type { ChatMessage } from '../../services/chatStorageService';

describe('queryRouter double-prefill elimination, sticky RAG, and deepResearch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('skips second router LLM prefill when native canUseTools is enabled', async () => {
    const decision = await routeUserTurn({
      query: 'Calculate the mortgage payment on $450,000 at 6.2%',
      messages: [] as ChatMessage[],
      toolsEnabled: true,
      canUseTools: true,
    });
    expect(mockRouteTurn).not.toHaveBeenCalled();
    expect(decision.route).toBe('direct');
    expect(decision.stage).toBe('stage0');
  });

  it('routes follow-up document questions to doc_rag when indexed docs exist even with online tools off', () => {
    const decision = tryFastRoute({
      query: 'What does section 3 of the attached file say?',
      messages: [] as ChatMessage[],
      toolsEnabled: false,
      hasIndexedSessionDocs: true,
    });
    expect(decision?.route).toBe('doc_rag');
    expect(decision?.stage).toBe('stage0');
  });

  it('routes explicit deepResearch toggle directly to stage0 search', () => {
    const decision = tryFastRoute({
      query: 'Compare ARMv9 matrix extensions across flagship SoCs',
      messages: [] as ChatMessage[],
      toolsEnabled: true,
      deepResearch: true,
    });
    expect(decision?.route).toBe('search');
    expect(decision?.stage).toBe('stage0');
  });
});
