import reducer, {
  closeLiveTalkModal,
  commitLiveTurn,
  DEFAULT_ASSISTANT_CONFIG,
  minimizeLiveTalkModal,
  openLiveTalkModal,
  restoreLiveTalkModal,
  setAssistantConfigState,
  setAssistantModeStatus,
  syncFromNativeSnapshot,
} from '../src/store/slices/liveTalkSlice';

describe('liveTalkSlice', () => {
  test('uses device_stt primary input and defaults keepModelWarm to false', () => {
    const state = reducer(undefined, { type: '@@INIT' });
    expect(state.inputMode).toBe('device_stt');
    expect(state.assistantConfig).toEqual(DEFAULT_ASSISTANT_CONFIG);
    expect(state.assistantConfig.keepModelWarm).toBe(false);
    expect(state.isMinimized).toBe(false);
    expect(state.assistantModeStatus).toBe('STOPPED');
  });

  test('supports open, minimize, restore, and close modal transitions', () => {
    let state = reducer(undefined, openLiveTalkModal());
    expect(state.isVisible).toBe(true);
    expect(state.isMinimized).toBe(false);

    state = reducer(state, minimizeLiveTalkModal());
    expect(state.isVisible).toBe(false);
    expect(state.isMinimized).toBe(true);

    state = reducer(state, restoreLiveTalkModal());
    expect(state.isVisible).toBe(true);
    expect(state.isMinimized).toBe(false);

    state = reducer(state, closeLiveTalkModal());
    expect(state.isVisible).toBe(false);
    expect(state.isMinimized).toBe(false);
    expect(state.sessionState).toBe('IDLE');
  });

  test('deduplicates repeated turnId commits and updates assistant mode status', () => {
    let state = reducer(undefined, openLiveTalkModal());
    state = reducer(
      state,
      commitLiveTurn({
        turnId: 't1',
        userText: 'Hi',
        assistantText: 'Hello there!',
        wasInterrupted: false,
      }),
    );
    state = reducer(
      state,
      commitLiveTurn({
        turnId: 't1',
        userText: 'Hi',
        assistantText: 'Hello there!',
        wasInterrupted: false,
      }),
    );
    expect(state.turns).toHaveLength(2);

    state = reducer(
      state,
      setAssistantModeStatus({ mode: 'WAKE_LISTENING', standbyPaused: false, trigger: 'wake_word' }),
    );
    expect(state.assistantModeStatus).toBe('WAKE_LISTENING');
    expect(state.launchTrigger).toBe('wake_word');
    expect(state.isMinimized).toBe(false);
  });

  test('rehydrates state cleanly from native snapshot and assistant config updates', () => {
    let state = reducer(
      undefined,
      setAssistantConfigState({ enabled: true, defaultModelName: 'Qwen3-1.7B', wakeHelloAssistant: false }),
    );
    expect(state.assistantConfig.enabled).toBe(true);
    expect(state.assistantConfig.defaultModelName).toBe('Qwen3-1.7B');
    expect(state.assistantConfig.wakeHelloAssistant).toBe(false);

    state = reducer(
      state,
      syncFromNativeSnapshot({
        assistantMode: 'ACTIVE_CONVERSATION',
        isActive: true,
        standbyPaused: false,
        launchTrigger: 'quick_tile',
        state: 'LISTENING',
        vadBackend: 'silero_onnx',
        ttsBackend: 'phonon_31m',
        voiceId: 'easton',
        activeRoute: 'bluetooth',
        activeModelName: 'Qwen3-1.7B',
        activeBackend: 'GPU',
        aecEnabled: true,
        isMuted: false,
        vadSpeechActive: false,
        language: 'en',
        activeTurnId: '',
        activeTurnUserText: '',
        activeTurnAssistantText: '',
        sessionTurns: [
          { turnId: 'bg_1', userText: 'Weather today?', assistantText: 'Sunny 28C.', wasInterrupted: false },
        ],
      }),
    );
    expect(state.assistantModeStatus).toBe('ACTIVE_CONVERSATION');
    expect(state.isMinimized).toBe(true);
    expect(state.activeRoute).toBe('bluetooth');
    expect(state.activeModelName).toBe('Qwen3-1.7B');
    expect(state.activeBackend).toBe('GPU');
    expect(state.turns).toHaveLength(2);
    expect(state.turns[1].text).toBe('Sunny 28C.');

    state = reducer(state, closeLiveTalkModal());
    expect(state.activeModelName).toBeNull();
    expect(state.activeBackend).toBeNull();
  });
});
