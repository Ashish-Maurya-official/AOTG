const mockStorage = new Map<string, string>();
const mockGetItem = jest.fn(async (key: string) => mockStorage.get(key) ?? null);
const mockSetItem = jest.fn(async (key: string, value: string) => {
  mockStorage.set(key, value);
});

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: (key: string) => mockGetItem(key),
    setItem: (key: string, value: string) => mockSetItem(key, value),
  },
}));

const mockConfigureConversation = jest.fn(async (_configJson: string, _ownerId?: string) => true);
const mockRunStatelessTurn = jest.fn(
  async (_prompt: string, _configJson: string, _requestId: string, _ownerId?: string) =>
    '{"r":"direct","q":"","s":"","url":""}'
);
const mockResetConversation = jest.fn(async (_ownerId?: string) => true);

jest.mock('../../../native/turbo_modules/LLM/NativeLLM', () => ({
  __esModule: true,
  default: {
    initialize: jest.fn(async () => true),
    generate: jest.fn(async () => ''),
    generateWithVision: jest.fn(async () => ''),
    generateWithAudio: jest.fn(async () => ''),
    cancelGeneration: jest.fn(async () => true),
    resetConversation: (ownerId?: string) => mockResetConversation(ownerId),
    configureConversation: (configJson: string, ownerId?: string) =>
      mockConfigureConversation(configJson, ownerId),
    runStatelessTurn: (prompt: string, configJson: string, requestId: string, ownerId?: string) =>
      mockRunStatelessTurn(prompt, configJson, requestId, ownerId),
    getRemainingContextTokens: jest.fn(async () => 4096),
    getConversationTokenCount: jest.fn(async () => 0),
    unloadModel: jest.fn(async () => true),
  },
}));

import reducer, {
  DEFAULT_INFERENCE_PREFS,
  INFERENCE_PREFS_STORAGE_KEY,
  PREFERRED_BACKEND_STORAGE_KEY,
  hydrateInferencePrefs,
  hydratePreferredBackend,
  loadPersistedInferencePrefs,
  loadPersistedPreferredBackend,
  resetInferencePrefs,
  savePersistedInferencePrefs,
  savePersistedPreferredBackend,
  setContextCap,
  setDocumentChunkSize,
  setPreferredBackend,
  setResponseTone,
  setStreamingMode,
  setTemperature,
  setThinkingEnabled,
} from '../llmSlice';
import LLMService, { mapNativeErrorMessage } from '../../../services/llmService';
import {
  buildAgentSystemPrompt,
  parseActionResponse,
} from '../../../agents/promptBuilder';
import type { ChatMessage } from '../../../services/chatStorageService';

describe('llmSlice inferencePrefs persistence & reducers', () => {
  beforeEach(() => {
    mockStorage.clear();
    jest.clearAllMocks();
  });

  it('starts with DEFAULT_INFERENCE_PREFS and handles reducer updates + clamping', () => {
    let state = reducer(undefined, { type: '@@INIT' });
    expect(state.inferencePrefs).toEqual(DEFAULT_INFERENCE_PREFS);

    state = reducer(state, setContextCap(8192));
    expect(state.inferencePrefs.contextCap).toBe(8192);

    state = reducer(state, setTemperature(2.4));
    expect(state.inferencePrefs.temperature).toBe(1.5);

    state = reducer(state, setTemperature(-0.5));
    expect(state.inferencePrefs.temperature).toBe(0);

    state = reducer(state, setTemperature(Number.NaN));
    expect(state.inferencePrefs.temperature).toBe(DEFAULT_INFERENCE_PREFS.temperature);

    state = reducer(state, setTemperature(0.356));
    expect(state.inferencePrefs.temperature).toBe(0.36);

    state = reducer(state, setDocumentChunkSize(1024));
    expect(state.inferencePrefs.documentChunkSize).toBe(1024);
    state = reducer(state, setDocumentChunkSize(777));
    expect(state.inferencePrefs.documentChunkSize).toBe(1024);

    state = reducer(state, setResponseTone('detailed'));
    expect(state.inferencePrefs.responseTone).toBe('detailed');

    state = reducer(state, setStreamingMode(DEFAULT_INFERENCE_PREFS.streamingMode));
    expect(state.inferencePrefs.streamingMode).toBe(DEFAULT_INFERENCE_PREFS.streamingMode);

    state = reducer(state, setThinkingEnabled(true));
    expect(state.inferencePrefs.thinkingEnabled).toBe(true);
    expect(mockSetItem).toHaveBeenCalled();

    state = reducer(state, setPreferredBackend('GPU'));
    expect(state.preferredBackend).toBe('GPU');
    expect(mockStorage.get(PREFERRED_BACKEND_STORAGE_KEY)).toBe('GPU');

    state = reducer(state, resetInferencePrefs());
    expect(state.inferencePrefs).toEqual(DEFAULT_INFERENCE_PREFS);
  });

  it('loads and sanitizes persisted inferencePrefs safely on corrupt or out-of-range storage', async () => {
    const fallback = await loadPersistedInferencePrefs();
    expect(fallback).toEqual(DEFAULT_INFERENCE_PREFS);

    mockStorage.set(INFERENCE_PREFS_STORAGE_KEY, '{broken-json');
    const corrupt = await loadPersistedInferencePrefs();
    expect(corrupt).toEqual(DEFAULT_INFERENCE_PREFS);

    mockStorage.set(
      INFERENCE_PREFS_STORAGE_KEY,
      JSON.stringify({
        contextCap: 999999,
        temperature: 99,
        documentChunkSize: 123,
        streamingMode: 'invalid-mode',
        responseTone: 'invalid-tone',
      })
    );
    const sanitized = await loadPersistedInferencePrefs();
    expect(sanitized.contextCap).toBe(DEFAULT_INFERENCE_PREFS.contextCap);
    expect(sanitized.temperature).toBe(DEFAULT_INFERENCE_PREFS.temperature);
    expect(sanitized.documentChunkSize).toBe(DEFAULT_INFERENCE_PREFS.documentChunkSize);
    expect(sanitized.streamingMode).toBe(DEFAULT_INFERENCE_PREFS.streamingMode);
    expect(sanitized.responseTone).toBe(DEFAULT_INFERENCE_PREFS.responseTone);

    const saved = {
      ...DEFAULT_INFERENCE_PREFS,
      contextCap: 2048 as const,
      temperature: 0.25,
      documentChunkSize: 256 as const,
      responseTone: 'balanced' as const,
    };
    await savePersistedInferencePrefs(saved);
    const reloaded = await loadPersistedInferencePrefs();
    expect(reloaded).toEqual(saved);

    const hydrated = reducer(undefined, hydrateInferencePrefs(reloaded));
    expect(hydrated.inferencePrefs).toEqual(saved);
  });

  it('persists and sanitizes preferredBackend cleanly', async () => {
    expect(await loadPersistedPreferredBackend()).toBe('AUTO');

    await savePersistedPreferredBackend('NPU');
    expect(await loadPersistedPreferredBackend()).toBe('NPU');

    mockStorage.set(PREFERRED_BACKEND_STORAGE_KEY, 'INVALID_BACKEND');
    expect(await loadPersistedPreferredBackend()).toBe('AUTO');

    const hydrated = reducer(undefined, hydratePreferredBackend('CPU'));
    expect(hydrated.preferredBackend).toBe('CPU');
  });
});

describe('LLMService conversation routing, rehydration, and error mapping', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('configures conversation, routes statelessly with temp=0 and thinking=false, and rehydrates last 2 chats', async () => {
    const ok = await LLMService.configureConversation(
      { systemInstruction: 'Now: 2026-12-02', enableThinking: false, temperature: 0.4, enableTools: true },
      'chat-1'
    );
    expect(ok).toBe(true);
    expect(mockConfigureConversation).toHaveBeenCalledWith(
      JSON.stringify({
        systemInstruction: 'Now: 2026-12-02',
        enableThinking: false,
        temperature: 0.4,
        enableTools: true,
      }),
      'chat-1'
    );

    await LLMService.routeTurn('latest weather?', 'Router sys prompt', 'chat-1');
    expect(mockRunStatelessTurn).toHaveBeenCalledTimes(1);
    const [promptArg, configJsonArg, reqIdArg, ownerArg] = mockRunStatelessTurn.mock.calls[0];
    expect(promptArg).toBe('latest weather?');
    expect(JSON.parse(configJsonArg)).toEqual({
      systemInstruction: 'Router sys prompt',
      enableThinking: false,
      temperature: 0.0,
      enableTools: false,
    });
    expect(reqIdArg).toMatch(/^route-/);
    expect(ownerArg).toBe('chat-1');

    const history: ChatMessage[] = [
      { id: 'u1', role: 'user', text: 'First' },
      { id: 'a1', role: 'assistant', text: 'First reply' },
      { id: 'u2', role: 'user', text: 'Second' },
      { id: 'a2', role: 'assistant', text: 'Second reply' },
      { id: 'u3', role: 'user', text: 'Third' },
      { id: 'a3', role: 'assistant', text: 'Third reply' },
    ];
    await LLMService.rehydrateConversation(history, 'Chat sys prompt', {
      enableThinking: false,
      temperature: 0.7,
      enableTools: false,
      excludeMessageId: 'a3',
      ownerId: 'chat-1',
    });

    const lastCallConfig = JSON.parse(mockConfigureConversation.mock.calls[1][0]);
    expect(lastCallConfig.systemInstruction).toBe('Chat sys prompt');
    expect(lastCallConfig.seedHistory).toEqual([
      { role: 'user', text: 'First' },
      { role: 'assistant', text: 'First reply' },
      { role: 'user', text: 'Second' },
      { role: 'assistant', text: 'Second reply' },
    ]);

    await LLMService.rehydrateConversation(history, 'Dynamic sys prompt', {
      enableThinking: true,
      temperature: 0.7,
      enableTools: false,
      ownerId: 'chat-2',
      maxHistoryTokens: 1200,
      maxPairs: 3,
    });
    const dynamicCallConfig = JSON.parse(mockConfigureConversation.mock.calls[2][0]);
    expect(dynamicCallConfig.seedHistory).toHaveLength(6);
    expect(dynamicCallConfig.enableThinking).toBe(true);
  });

  it('maps native error codes into readable messages without leaking raw error tokens', () => {
    const codes = [
      'ERR_LOW_CONTEXT_BUDGET',
      'ERR_TOOL_LIMIT_REACHED',
      'ERR_TIMEOUT',
      'ERR_CANCELLED',
      'ERR_UNAVAILABLE',
    ];
    for (const code of codes) {
      const mapped = mapNativeErrorMessage(code);
      expect(typeof mapped).toBe('string');
      expect(mapped.length).toBeGreaterThan(5);
      expect(mapped).not.toBe(code);
    }
    expect(mapNativeErrorMessage('Custom backend message')).toBe('Custom backend message');
  });
});

describe('agent promptBuilder updates', () => {
  it('builds distinct vision vs text agent system prompts with current timestamp', () => {
    const visionSys = buildAgentSystemPrompt(true);
    const textSys = buildAgentSystemPrompt(false);
    expect(visionSys).toContain('Android UI Agent. Now:');
    expect(visionSys).toContain('Screenshot + elements');
    expect(textSys).toContain('Text tree only (no screenshot)');
  });

  it('strips <|channel>thought blocks before JSON parsing and maps compact r key to reasoning', () => {
    const parsed = parseActionResponse(
      '<|channel>thought\n{"scratch":true}\n<channel|>{"type":"click","target":"n7","r":"Tap submit"}'
    );
    expect(parsed).toMatchObject({
      type: 'click',
      target: 'n7',
      reasoning: 'Tap submit',
    });
  });
});
