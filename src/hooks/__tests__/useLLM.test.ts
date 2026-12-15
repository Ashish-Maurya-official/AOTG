import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import LLMService from '../../services/llmService';
import { useLLM, type UseLLMReturn } from '../useLLM';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let mockReduxIsGenerating = false;
const mockDispatch = jest.fn((action: { type?: string; payload?: unknown }) => {
  if (action?.type === 'llm/setIsGenerating') {
    mockReduxIsGenerating = Boolean(action.payload);
  }
  return action;
});

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector: (state: { llm: { isGenerating: boolean } }) => unknown) =>
    selector({ llm: { isGenerating: mockReduxIsGenerating } }),
}));

jest.mock('../../services/llmService', () => ({
  __esModule: true,
  default: {
    isModelLoaded: jest.fn(async () => true),
    initialize: jest.fn(async () => ({
      success: true,
      modelPath: '/m.litertlm',
      requestedBackend: 'AUTO',
      actualBackend: 'GPU',
      wasFallback: false,
    })),
    startGeneration: jest.fn(),
    generateWithVision: jest.fn(),
    generateWithAudio: jest.fn(),
    stopGeneration: jest.fn(async () => true),
    unloadModel: jest.fn(async () => true),
  },
}));

const service = jest.mocked(LLMService);

function mountHook(): { get: () => UseLLMReturn; unmount: () => void } {
  let latest!: UseLLMReturn;
  const Harness = () => {
    latest = useLLM();
    return null;
  };
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(React.createElement(Harness));
  });
  return {
    get: () => latest,
    unmount: () => {
      act(() => {
        renderer.unmount();
      });
    },
  };
}

describe('useLLM turn isolation and stale callback guards', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockReduxIsGenerating = false;
  });

  it('clears Turn 1 streamedText on resetStreamedText and drops late callbacks', async () => {
    let onToken1!: (ev: { token: string; text: string; isFinished: boolean }) => void;
    let onComplete1!: (ev: { fullText: string; isFinished: boolean }) => void;
    const unsub1 = jest.fn();

    service.startGeneration.mockImplementationOnce(async (_prompt, onTok, onComp) => {
      onToken1 = onTok!;
      onComplete1 = onComp!;
      return unsub1;
    });

    const hook = mountHook();
    await act(async () => {});

    let promise1!: Promise<string>;
    act(() => {
      promise1 = hook.get().generate('prompt 1');
    });
    await act(async () => {});

    act(() => {
      onToken1({ token: 'Old ', text: 'Old ', isFinished: false });
      onComplete1({ fullText: 'Old Answer 1', isFinished: true });
    });
    await expect(promise1).resolves.toBe('Old Answer 1');
    expect(hook.get().streamedText).toBe('Old Answer 1');

    // Simulating Turn 2 start before generate() runs (while router/web_search awaits)
    act(() => {
      hook.get().resetStreamedText();
    });
    expect(hook.get().streamedText).toBe('');

    // Late/replayed Turn 1 events must never resurrect Turn 1 text
    act(() => {
      onToken1({ token: 'stale', text: 'Old stale', isFinished: false });
      onComplete1({ fullText: 'Old Answer 1', isFinished: true });
    });
    expect(hook.get().streamedText).toBe('');

    hook.unmount();
  });

  it('prevents an older superseded generate call from overwriting Turn 2 streamedText', async () => {
    let onToken1!: (ev: { token: string; text: string; isFinished: boolean }) => void;
    let onComplete1!: (ev: { fullText: string; isFinished: boolean }) => void;
    let onToken2!: (ev: { token: string; text: string; isFinished: boolean }) => void;
    let onComplete2!: (ev: { fullText: string; isFinished: boolean }) => void;
    const unsub1 = jest.fn();
    const unsub2 = jest.fn();

    service.startGeneration
      .mockImplementationOnce(async (_prompt, onTok, onComp) => {
        onToken1 = onTok!;
        onComplete1 = onComp!;
        return unsub1;
      })
      .mockImplementationOnce(async (_prompt, onTok, onComp) => {
        onToken2 = onTok!;
        onComplete2 = onComp!;
        return unsub2;
      });

    const hook = mountHook();
    await act(async () => {});

    let p1!: Promise<string>;
    act(() => {
      p1 = hook.get().generate('prompt 1');
    });
    await act(async () => {});

    let p2!: Promise<string>;
    act(() => {
      p2 = hook.get().generate('prompt 2');
    });
    await act(async () => {});

    expect(unsub1).toHaveBeenCalled();

    // Late callbacks from Turn 1 are ignored cleanly while Turn 2 stays active
    act(() => {
      onToken1({ token: 'stale', text: 'Stale Turn 1', isFinished: false });
      onComplete1({ fullText: 'Stale Turn 1 Full', isFinished: true });
    });
    await expect(p1).resolves.toBe('Stale Turn 1 Full');
    expect(hook.get().streamedText).toBe('');
    expect(mockReduxIsGenerating).toBe(true);

    // Turn 2 streams and finishes normally
    act(() => {
      onToken2({ token: 'Fresh 2', text: 'Fresh 2', isFinished: false });
      onComplete2({ fullText: 'Fresh 2 Complete', isFinished: true });
    });
    await expect(p2).resolves.toBe('Fresh 2 Complete');
    expect(hook.get().streamedText).toBe('Fresh 2 Complete');
    expect(mockReduxIsGenerating).toBe(false);

    hook.unmount();
  });

  it('accumulates generateWithVision/Audio in call-local buffers without concatenating prior turn text', async () => {
    service.generateWithVision.mockImplementationOnce(async (_p, _img, onChunk) => {
      onChunk?.('Image ');
      onChunk?.('A');
      return 'Image A';
    });
    service.generateWithAudio.mockImplementationOnce(async (_p, _aud, onChunk) => {
      onChunk?.('Audio B');
      return 'Audio B';
    });

    const hook = mountHook();
    await act(async () => {});

    let visionRes = '';
    await act(async () => {
      visionRes = await hook.get().generateWithVision('desc', '/a.png');
    });
    expect(visionRes).toBe('Image A');
    expect(hook.get().streamedText).toBe('Image A');

    let audioRes = '';
    await act(async () => {
      audioRes = await hook.get().generateWithAudio('desc', '/b.wav');
    });
    expect(audioRes).toBe('Audio B');
    expect(hook.get().streamedText).toBe('Audio B');

    hook.unmount();
  });

  it('allows final onGenerationComplete to flush partial text after stopGeneration()', async () => {
    let onToken1!: (ev: { token: string; text: string; isFinished: boolean }) => void;
    let onComplete1!: (ev: { fullText: string; isFinished: boolean }) => void;

    service.startGeneration.mockImplementationOnce(async (_prompt, onTok, onComp) => {
      onToken1 = onTok!;
      onComplete1 = onComp!;
      return jest.fn();
    });

    const hook = mountHook();
    await act(async () => {});

    let genPromise!: Promise<string>;
    act(() => {
      genPromise = hook.get().generate('long answer');
    });
    await act(async () => {});

    act(() => {
      onToken1({ token: 'Partial', text: 'Partial ', isFinished: false });
      onToken1({ token: 'output', text: 'Partial output', isFinished: false });
    });

    await act(async () => {
      await hook.get().stopGeneration();
    });

    act(() => {
      onComplete1({ fullText: 'Partial output saved', isFinished: true });
    });

    await expect(genPromise).resolves.toBe('Partial output saved');
    expect(hook.get().streamedText).toBe('Partial output saved');
    expect(mockReduxIsGenerating).toBe(false);

    hook.unmount();
  });
});
