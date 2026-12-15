const mockIndexSessionDocumentJson = jest.fn();
const mockQuerySessionRagJson = jest.fn();
const mockListSessionDocumentsJson = jest.fn();
const mockDeleteSessionDocument = jest.fn();
const mockCacheWebPage = jest.fn();
const mockGetCachedWebPageJson = jest.fn();

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  NativeEventEmitter: class {
    addListener() {
      return { remove: jest.fn() };
    }
  },
  NativeModules: {},
}));

jest.mock('../../native/turbo_modules/DocumentProcessor/NativeDocumentProcessor', () => ({
  __esModule: true,
  default: {
    processDocument: jest.fn(),
    cancelProcessing: jest.fn(async () => true),
  },
}));

jest.mock('../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => ({
  __esModule: true,
  default: {
    indexSessionDocumentJson: (...args: unknown[]) => mockIndexSessionDocumentJson(...args),
    querySessionRagJson: (...args: unknown[]) => mockQuerySessionRagJson(...args),
    listSessionDocumentsJson: (...args: unknown[]) => mockListSessionDocumentsJson(...args),
    deleteSessionDocument: (...args: unknown[]) => mockDeleteSessionDocument(...args),
    cacheWebPage: (...args: unknown[]) => mockCacheWebPage(...args),
    getCachedWebPageJson: (...args: unknown[]) => mockGetCachedWebPageJson(...args),
  },
}));

jest.mock('../../native/turbo_modules/Memory/NativeMemory', () => ({
  __esModule: true,
  default: {
    getMemoryInfo: jest.fn(async () => ({
      totalBytes: 8 * 1024 * 1024 * 1024,
      availableBytes: 3.5 * 1024 * 1024 * 1024,
      usedBytes: 4.5 * 1024 * 1024 * 1024,
      nativeHeapBytes: 120 * 1024 * 1024,
      isLowMemory: false,
    })),
    getFreeDiskBytes: jest.fn(async () => 20 * 1024 * 1024 * 1024),
    purgeNativeAllocator: jest.fn(async () => true),
  },
}));

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (k: string) => store.get(k) ?? null),
      setItem: jest.fn(async (k: string, v: string) => {
        store.set(k, v);
      }),
      removeItem: jest.fn(async (k: string) => {
        store.delete(k);
      }),
    },
  };
});

import documentService from '../documentService';
import {
  assessModelMemoryFit,
  estimateModelRuntimeBytes,
  evaluateModelFitFromSnapshot,
  evaluateVoiceFitFromSnapshot,
  recordModelLoadOom,
  recordModelLoadSuccess,
  type DeviceMemorySnapshot,
} from '../memory/memoryBudget';

describe('documentService RAG budgeting and native fallbacks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('estimates non-ASCII context budgets without collapsing after one punctuation mark', () => {
    // 10% non-ASCII punctuation in English prose still uses ASCII 3.4 chars/token (~340 chars for 100 tokens)
    const englishWithDash = 'LiteRT-LM handles OpenCL delegates — super fast. '.repeat(25);
    const outEn = documentService.getRelevantContext('OpenCL delegates', englishWithDash, 120);
    expect(outEn.length).toBeGreaterThan(220);

    // >30% Devanagari switches to 1.6 chars/token
    const hindiText = 'यह एक परीक्षण दस्तावेज़ है जिसमें महत्वपूर्ण जानकारी शामिल है। '.repeat(20);
    const outHi = documentService.getRelevantContext('महत्वपूर्ण जानकारी', hindiText, 120);
    expect(outHi.length).toBeLessThanOrEqual(210);
    expect(outHi.length).toBeGreaterThan(80);
  });

  it('computes clamped dynamic evidence character budgets', () => {
    expect(documentService.computeDynamicEvidenceMaxChars(2048)).toBe(3481);
    expect(documentService.computeDynamicEvidenceMaxChars(8192)).toBe(13926);
    expect(documentService.computeDynamicEvidenceMaxChars(50)).toBe(1530);
    expect(documentService.computeDynamicEvidenceMaxChars(100000)).toBe(24000);
  });

  it('falls back cleanly to in-memory session RAG store when native DB fails', async () => {
    mockIndexSessionDocumentJson.mockRejectedValueOnce(new Error('sqlite busy'));
    mockListSessionDocumentsJson.mockRejectedValueOnce(new Error('sqlite busy'));
    mockQuerySessionRagJson.mockRejectedValueOnce(new Error('sqlite busy'));

    const indexed = await documentService.indexSessionDocument({
      sessionId: 'sess-rag-1',
      docId: 'doc-1',
      fileName: 'architecture.md',
      mimeType: 'text/markdown',
      sourceUri: '/tmp/architecture.md',
      text: '# Pipeline\nBM25+ combined with RRF improves recall across long technical files.',
      pageCount: 1,
      isIncognito: true,
    });
    expect(indexed.docId).toBe('doc-1');

    const docs = await documentService.listSessionDocuments('sess-rag-1');
    expect(docs).toHaveLength(1);
    expect(docs[0].isIncognito).toBe(true);

    const rag = await documentService.querySessionRag('sess-rag-1', 'BM25 RRF recall', 1500);
    expect(rag.contextText).toContain('BM25+');
  });
});

describe('memoryBudget calibration & fit checks', () => {
  const fourGbSnapshot: DeviceMemorySnapshot = {
    totalBytes: 4 * 1024 * 1024 * 1024,
    availableBytes: 1.5 * 1024 * 1024 * 1024,
    usedBytes: 2.5 * 1024 * 1024 * 1024,
    nativeHeapBytes: 80 * 1024 * 1024,
    isLowMemory: false,
  };

  it('scales estimated bytes upward for vision/audio projectors and context length', () => {
    const base = estimateModelRuntimeBytes({ fileSizeBytes: 1e9, contextLength: 2048 });
    const multimodal = estimateModelRuntimeBytes({
      fileSizeBytes: 1e9,
      contextLength: 8192,
      isVision: true,
      isAudio: true,
    });
    expect(multimodal).toBeGreaterThan(base + 400 * 1024 * 1024);
  });

  it('flags wont_fit vs fits accurately and downgrades heavy TTS when RAM is tight', async () => {
    const tooBig = evaluateModelFitFromSnapshot(fourGbSnapshot, {
      fileSizeBytes: 3.5 * 1024 * 1024 * 1024,
      contextLength: 4096,
    });
    expect(tooBig.fit).toBe('wont_fit');
    expect(tooBig.recommendedContextCap).toBe(2048);

    const smallFit = evaluateModelFitFromSnapshot(
      {
        totalBytes: 8 * 1024 * 1024 * 1024,
        availableBytes: 4.5 * 1024 * 1024 * 1024,
        usedBytes: 3.5 * 1024 * 1024 * 1024,
        nativeHeapBytes: 60 * 1024 * 1024,
        isLowMemory: false,
      },
      { fileSizeBytes: 1.4 * 1024 * 1024 * 1024, contextLength: 4096 },
    );
    expect(smallFit.fit).toBe('fits');

    const voiceTight = evaluateVoiceFitFromSnapshot(
      { ...fourGbSnapshot, availableBytes: 250 * 1024 * 1024 },
      { ttsEngine: 'phonon', hasOfflineSttModel: true },
    );
    expect(voiceTight.recommendedTtsEngine).toBe('android_tts');

    await recordModelLoadSuccess(2 * 1024 * 1024 * 1024);
    await recordModelLoadOom(4 * 1024 * 1024 * 1024);
    const calibrated = await assessModelMemoryFit({
      fileSizeBytes: 1.6 * 1024 * 1024 * 1024,
      contextLength: 4096,
    });
    expect(calibrated.fit).toBe('fits');
  });
});
