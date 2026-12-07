import reducer, {
  applyTranscriptDelta,
  closeLiveTalkModal,
  commitLiveTurn,
  openLiveTalkModal,
  setSessionState,
  syncFromNativeSnapshot,
} from '../liveTalkSlice';

describe('liveTalkSlice real-time STT transcript behavior', () => {
  it('streams word-by-word user partials before finalizing and then streams assistant reply', () => {
    let state = reducer(undefined, openLiveTalkModal());
    expect(state.userTranscriptIsFinal).toBe(false);

    state = reducer(state, setSessionState('LISTENING'));
    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_live_1',
        role: 'user',
        fullText: 'What is',
        isFinal: false,
      }),
    );
    expect(state.activeTurnId).toBe('t_live_1');
    expect(state.userTranscript).toBe('What is');
    expect(state.userTranscriptIsFinal).toBe(false);

    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_live_1',
        role: 'user',
        fullText: 'What is the weather in Mumbai today',
        isFinal: false,
      }),
    );
    expect(state.userTranscript).toBe('What is the weather in Mumbai today');
    expect(state.userTranscriptIsFinal).toBe(false);

    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_live_1',
        role: 'user',
        fullText: 'What is the weather in Mumbai today?',
        isFinal: true,
      }),
    );
    expect(state.userTranscript).toBe('What is the weather in Mumbai today?');
    expect(state.userTranscriptIsFinal).toBe(true);

    state = reducer(state, setSessionState('THINKING'));
    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_live_1',
        role: 'assistant',
        fullText: 'It is sunny and 31 degrees.',
        isFinal: false,
      }),
    );
    expect(state.activeTurnId).toBe('t_live_1');
    expect(state.assistantTranscript).toBe('It is sunny and 31 degrees.');
    expect(state.userTranscriptIsFinal).toBe(true);

    state = reducer(
      state,
      commitLiveTurn({
        turnId: 't_live_1',
        userText: 'What is the weather in Mumbai today?',
        assistantText: 'It is sunny and 31 degrees.',
        wasInterrupted: false,
      }),
    );
    expect(state.turns).toHaveLength(2);
    expect(state.activeTurnId).toBeNull();
    expect(state.userTranscript).toBe('');
    expect(state.userTranscriptIsFinal).toBe(false);
    expect(state.assistantTranscript).toBe('');
  });

  it('clears an aborted partial user utterance when final blank delta arrives', () => {
    let state = reducer(undefined, openLiveTalkModal());
    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_abort',
        role: 'user',
        fullText: 'Accidental cough',
        isFinal: false,
      }),
    );
    expect(state.activeTurnId).toBe('t_abort');
    expect(state.userTranscript).toBe('Accidental cough');

    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_abort',
        role: 'user',
        fullText: '',
        isFinal: true,
      }),
    );
    expect(state.userTranscript).toBe('');
    expect(state.userTranscriptIsFinal).toBe(false);
    expect(state.activeTurnId).toBeNull();

    // Stray blank final delta for an unknown turn should remain a no-op
    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_stray',
        role: 'user',
        fullText: '   ',
        isFinal: true,
      }),
    );
    expect(state.activeTurnId).toBeNull();
  });

  it('does not clobber a newly streaming turn when committing an earlier interrupted turn', () => {
    let state = reducer(undefined, openLiveTalkModal());
    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_old',
        role: 'user',
        fullText: 'Tell me a long story',
        isFinal: true,
      }),
    );
    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_old',
        role: 'assistant',
        fullText: 'Once upon a time',
        isFinal: false,
      }),
    );

    // User interrupts with a new utterance before old turn finishes committing
    state = reducer(
      state,
      applyTranscriptDelta({
        turnId: 't_new',
        role: 'user',
        fullText: 'Wait stop',
        isFinal: false,
      }),
    );
    expect(state.activeTurnId).toBe('t_new');
    expect(state.userTranscript).toBe('Wait stop');
    expect(state.assistantTranscript).toBe('');

    // Late commit for interrupted t_old arrives
    state = reducer(
      state,
      commitLiveTurn({
        turnId: 't_old',
        userText: 'Tell me a long story',
        assistantText: 'Once upon a time',
        wasInterrupted: true,
      }),
    );
    expect(state.turns.map((t) => t.id)).toEqual(['t_old_u', 't_old_a']);
    expect(state.activeTurnId).toBe('t_new');
    expect(state.userTranscript).toBe('Wait stop');
    expect(state.userTranscriptIsFinal).toBe(false);
  });

  it('derives userTranscriptIsFinal accurately on syncFromNativeSnapshot and resets on close', () => {
    let state = reducer(
      undefined,
      syncFromNativeSnapshot({
        assistantMode: 'ACTIVE_CONVERSATION',
        isActive: true,
        standbyPaused: false,
        launchTrigger: 'ui',
        state: 'LISTENING',
        vadBackend: 'silero_onnx',
        activeRoute: 'speaker',
        aecEnabled: true,
        isMuted: false,
        vadSpeechActive: true,
        language: 'auto',
        activeTurnId: 't_sync_1',
        activeTurnUserText: 'Partial live words',
        activeTurnAssistantText: '',
        sessionTurns: [],
      }),
    );
    expect(state.userTranscript).toBe('Partial live words');
    expect(state.userTranscriptIsFinal).toBe(false);

    state = reducer(
      state,
      syncFromNativeSnapshot({
        assistantMode: 'ACTIVE_CONVERSATION',
        isActive: true,
        standbyPaused: false,
        launchTrigger: 'ui',
        state: 'SPEAKING',
        vadBackend: 'silero_onnx',
        activeRoute: 'speaker',
        aecEnabled: true,
        isMuted: false,
        vadSpeechActive: false,
        language: 'auto',
        activeTurnId: 't_sync_1',
        activeTurnUserText: 'Finalized prompt',
        activeTurnAssistantText: 'Here is the answer',
        sessionTurns: [],
      }),
    );
    expect(state.userTranscriptIsFinal).toBe(true);

    state = reducer(state, closeLiveTalkModal());
    expect(state.userTranscriptIsFinal).toBe(false);
    expect(state.activeTurnId).toBeNull();
  });
});
