import {DeviceEventEmitter} from 'react-native';
import NativeLLM from '../../native/turbo_modules/LLM/NativeLLM';
import LLMService, { uriToLocalFilePath } from '../llmService';

jest.mock('react-native', () => {
  const emitter = new (require('events').EventEmitter)();
  return {
    Platform: {OS: 'android'},
    DeviceEventEmitter: emitter,
    NativeEventEmitter: class {
      addListener(event: string, callback: (...args: unknown[]) => void) {
        emitter.on(event, callback);
        return {remove: () => emitter.off(event, callback)};
      }
    },
  };
});
jest.mock('../../native/turbo_modules/LLM/NativeLLM', () => ({
  initialize: jest.fn(),
  startGeneration: jest.fn(), startGenerationWithImage: jest.fn(), startGenerationWithAudio: jest.fn(),
  stopGeneration: jest.fn(), resetConversation: jest.fn(),
  exportModelFile: jest.fn(),
  resolveReadableUriPath: jest.fn(),
  copyMediaToTempCache: jest.fn(),
  promoteTempMediaToChat: jest.fn(),
  deleteTempCacheFile: jest.fn(),
  getCacheSizeBytes: jest.fn(),
  clearAppCache: jest.fn(),
  setLifecycleConfig: jest.fn(),
  getThermalStatus: jest.fn(),
  unloadModel: jest.fn(),
}));
jest.mock('../../agentCore/toolRuntime', () => ({
  prepareModelTools: jest.fn(async () => {}),
  getModelSupportsTools: jest.fn(() => false),
}));

const native = jest.mocked(NativeLLM);

beforeEach(() => {
  jest.resetAllMocks();
  DeviceEventEmitter.removeAllListeners();
  native.startGeneration.mockResolvedValue(true);
  native.startGenerationWithImage.mockResolvedValue(true);
  native.startGenerationWithAudio.mockResolvedValue(true);
  native.initialize.mockResolvedValue({ success: true, modelPath: '', requestedBackend: 'AUTO', actualBackend: 'GPU', wasFallback: false });
});

it('isolates concurrent text and vision tokens, completions and errors by request ID', async () => {
  const textToken = jest.fn();
  const visionToken = jest.fn();
  const chat = LLMService.generate('chat', textToken);
  const vision = LLMService.generateWithVision('vision', '/screen.png', visionToken);
  const chatId = native.startGeneration.mock.calls[0][1];
  const visionId = native.startGenerationWithImage.mock.calls[0][2];
  expect(chatId).not.toBe(visionId);
  expect(native.startGenerationWithImage).toHaveBeenCalledWith('vision', '/screen.png', visionId);
  DeviceEventEmitter.emit('onToken', {requestId: visionId, token: 'vision token'});
  DeviceEventEmitter.emit('onToken', {requestId: chatId, token: 'chat token'});
  DeviceEventEmitter.emit('onGenerationError', {requestId: 'older-request', error: 'stale'});
  DeviceEventEmitter.emit('onGenerationComplete', {requestId: chatId, fullText: 'chat answer'});
  DeviceEventEmitter.emit('onGenerationComplete', {requestId: visionId, fullText: 'vision action'});
  await expect(chat).resolves.toBe('chat answer');
  await expect(vision).resolves.toBe('vision action');
  expect(textToken.mock.calls).toEqual([['chat token']]);
  expect(visionToken.mock.calls).toEqual([['vision token']]);
  expect(DeviceEventEmitter.listenerCount('onToken')).toBe(0);
});

it('cleans listeners when completion arrives before the native start promise resolves', async () => {
  native.startGeneration.mockImplementationOnce(async (_prompt, requestId) => {
    DeviceEventEmitter.emit('onGenerationComplete', {requestId, fullText: 'immediate answer'});
    return true;
  });
  await expect(LLMService.generate('prompt')).resolves.toBe('immediate answer');
  expect(DeviceEventEmitter.listenerCount('onToken')).toBe(0);
  expect(DeviceEventEmitter.listenerCount('onGenerationComplete')).toBe(0);
  expect(DeviceEventEmitter.listenerCount('onGenerationError')).toBe(0);
});

it('streams and saves the same source footer for the completed request', async () => {
  const onChunk = jest.fn();
  const answer = LLMService.generate('lookup', onChunk);
  const requestId = native.startGeneration.mock.calls[0][1];
  const fullText = 'Example\n```js\nexample()';
  const sourcesJson = JSON.stringify([{ title: 'Example', url: 'https://example.org/(a)' }]);
  DeviceEventEmitter.emit('onGenerationComplete', { requestId, fullText, sourcesJson });
  const footer = '\n```\n\nSources checked:\n- [Example](https://example.org/%28a%29)';
  await expect(answer).resolves.toBe(fullText + footer);
  expect(onChunk.mock.calls).toEqual([[footer]]);
});

it('ignores late audio events after an error and removes subscriptions on rejection', async () => {
  const audio = LLMService.generateWithAudio('transcribe', '/audio.wav');
  const failure = audio.catch(error => error);
  const requestId = native.startGenerationWithAudio.mock.calls[0][2];
  DeviceEventEmitter.emit('onGenerationError', {requestId, error: 'Audio failed'});
  DeviceEventEmitter.emit('onGenerationComplete', {requestId, fullText: 'late answer'});
  expect(await failure).toEqual(new Error('Audio failed'));
  expect(DeviceEventEmitter.listenerCount('onGenerationComplete')).toBe(0);
  native.startGeneration.mockRejectedValueOnce(new Error('Model busy'));
  await expect(LLMService.generate('chat')).rejects.toThrow('Model busy');
  expect(DeviceEventEmitter.listenerCount('onToken')).toBe(0);
});

it('delegates stopGeneration and resetConversation to NativeLLM', async () => {
  native.stopGeneration.mockResolvedValue(true);
  native.resetConversation.mockResolvedValue(true);
  await LLMService.stopGeneration();
  await LLMService.resetConversation();
  expect(native.stopGeneration).toHaveBeenCalledTimes(1);
  expect(native.resetConversation).toHaveBeenCalledTimes(1);
});

it('allows up to 16384 context tokens for large-context models while honoring ekv filename limits', async () => {
  await LLMService.initialize('/models/gemma-4-E2B-it-gpu.litertlm', 'AUTO', ['GPU', 'CPU'], true, 128000, true, true);
  expect(native.initialize).toHaveBeenLastCalledWith('/models/gemma-4-E2B-it-gpu.litertlm', 'GPU,CPU', true, true, 16384);

  await LLMService.initialize('/models/Qwen2.5-1.5B-Instruct_ekv4096.litertlm', 'CPU', ['CPU'], false, 32768, false, true);
  expect(native.initialize).toHaveBeenLastCalledWith('/models/Qwen2.5-1.5B-Instruct_ekv4096.litertlm', 'CPU', false, false, 4096);
});

it('exports a model file natively, filters export progress by fileName, and cleans listeners', async () => {
  native.exportModelFile.mockImplementationOnce(async (_src, fileName) => {
    DeviceEventEmitter.emit('onExportProgress', { fileName: 'other.litertlm', progress: 25, bytesExported: 25, totalBytes: 100 });
    DeviceEventEmitter.emit('onExportProgress', { fileName, progress: 50, bytesExported: 50, totalBytes: 100 });
    return 'content://com.android.externalstorage.documents/document/exported.litertlm';
  });
  const onProgress = jest.fn();
  const uri = await LLMService.exportModelFile('/models/gemma.litertlm', 'gemma.litertlm', onProgress);
  expect(uri).toBe('content://com.android.externalstorage.documents/document/exported.litertlm');
  expect(native.exportModelFile).toHaveBeenCalledWith('/models/gemma.litertlm', 'gemma.litertlm');
  expect(onProgress.mock.calls).toEqual([[{ fileName: 'gemma.litertlm', progress: 50, bytesExported: 50, totalBytes: 100 }]]);
  expect(DeviceEventEmitter.listenerCount('onExportProgress')).toBe(0);

  native.exportModelFile.mockRejectedValueOnce(new Error('Permission denied'));
  await expect(LLMService.exportModelFile('/models/gemma.litertlm', 'gemma.litertlm', onProgress)).rejects.toThrow('Permission denied');
  expect(DeviceEventEmitter.listenerCount('onExportProgress')).toBe(0);
});

it('delegates cache and media lifecycle helpers cleanly to NativeLLM', async () => {
  native.resolveReadableUriPath.mockResolvedValueOnce('file:///storage/emulated/0/Download/doc.pdf');
  native.copyMediaToTempCache.mockResolvedValueOnce('file:///cache/media_tmp/123_pic.jpg');
  native.promoteTempMediaToChat.mockResolvedValueOnce('file:///files/chat_media/123_pic.jpg');
  native.deleteTempCacheFile.mockResolvedValueOnce(true);
  native.getCacheSizeBytes.mockResolvedValueOnce(4096);
  native.clearAppCache.mockResolvedValueOnce(1024);

  await expect(LLMService.resolveReadableUriPath('content://doc/1')).resolves.toBe('file:///storage/emulated/0/Download/doc.pdf');
  await expect(LLMService.copyMediaToTempCache('content://pic/1', 'pic.jpg')).resolves.toBe('file:///cache/media_tmp/123_pic.jpg');
  await expect(LLMService.promoteTempMediaToChat('file:///cache/media_tmp/123_pic.jpg')).resolves.toBe('file:///files/chat_media/123_pic.jpg');
  await expect(LLMService.deleteTempCacheFile('file:///cache/media_tmp/123_pic.jpg')).resolves.toBe(true);
  await expect(LLMService.getCacheSizeBytes()).resolves.toBe(4096);
  await expect(LLMService.clearAppCache()).resolves.toBe(1024);
});

it('decodes percent-encoded file:// URIs when converting paths for native calls', async () => {
  expect(uriToLocalFilePath('file:///storage/emulated/0/Download/Ashish%20Resume%20(2).pdf')).toBe(
    '/storage/emulated/0/Download/Ashish Resume (2).pdf',
  );
  expect(uriToLocalFilePath('file:///data/user/0/app/100%25%20Test%231.pdf')).toBe(
    '/data/user/0/app/100% Test#1.pdf',
  );
  expect(uriToLocalFilePath('content://com.android.providers.downloads.documents/document/msf%3A99')).toBe(
    'content://com.android.providers.downloads.documents/document/msf%3A99',
  );
  expect(uriToLocalFilePath('file:///bad%ZZescape.pdf')).toBe('/bad%ZZescape.pdf');

  const vision = LLMService.generateWithVision('inspect', 'file:///storage/emulated/0/Download/My%20Photo%20(1).jpg');
  const visionReqId = native.startGenerationWithImage.mock.calls[0][2];
  expect(native.startGenerationWithImage).toHaveBeenCalledWith(
    'inspect',
    '/storage/emulated/0/Download/My Photo (1).jpg',
    visionReqId,
  );
  DeviceEventEmitter.emit('onGenerationComplete', { requestId: visionReqId, fullText: 'ok' });
  await expect(vision).resolves.toBe('ok');

  const audio = LLMService.generateWithAudio('transcribe', 'file:///storage/emulated/0/Download/Voice%20Note%20(1).wav');
  const audioReqId = native.startGenerationWithAudio.mock.calls[0][2];
  expect(native.startGenerationWithAudio).toHaveBeenCalledWith(
    'transcribe',
    '/storage/emulated/0/Download/Voice Note (1).wav',
    audioReqId,
  );
  DeviceEventEmitter.emit('onGenerationComplete', { requestId: audioReqId, fullText: 'done' });
  await expect(audio).resolves.toBe('done');
});

it('syncs lifecycle config, reads thermal status, and delivers unload/thermal events', async () => {
  native.setLifecycleConfig.mockResolvedValueOnce(true);
  native.getThermalStatus.mockResolvedValueOnce({
    status: 2,
    label: 'Moderate',
    headroom: 0.4,
    isThrottling: true,
    isSevere: false,
  });

  await expect(LLMService.setLifecycleConfig(2, true, true)).resolves.toBe(true);
  expect(native.setLifecycleConfig).toHaveBeenCalledWith(2, true, true);

  await expect(LLMService.getThermalStatus()).resolves.toEqual({
    status: 2,
    label: 'Moderate',
    headroom: 0.4,
    isThrottling: true,
    isSevere: false,
  });

  const onUnload = jest.fn();
  const onThermal = jest.fn();
  const unsubUnload = LLMService.onModelUnloaded(onUnload);
  const unsubThermal = LLMService.onThermalStateChanged(onThermal);

  DeviceEventEmitter.emit('onModelUnloaded', { modelPath: '/models/gemma.litertlm', reason: 'idle' });
  DeviceEventEmitter.emit('onThermalStateChanged', {
    status: 3,
    label: 'Hot',
    headroom: 0.1,
    isThrottling: true,
    isSevere: true,
  });

  expect(onUnload).toHaveBeenCalledWith({ modelPath: '/models/gemma.litertlm', reason: 'idle' });
  expect(onThermal).toHaveBeenCalledWith({
    status: 3,
    label: 'Hot',
    headroom: 0.1,
    isThrottling: true,
    isSevere: true,
  });

  unsubUnload();
  unsubThermal();
  expect(DeviceEventEmitter.listenerCount('onModelUnloaded')).toBe(0);
  expect(DeviceEventEmitter.listenerCount('onThermalStateChanged')).toBe(0);
});

it('captures native BenchmarkInfo generation metrics and exposes consumeLastGenerationMetrics once', async () => {
  const req = LLMService.generate('metrics test');
  const requestId = native.startGeneration.mock.calls[0][1];
  DeviceEventEmitter.emit('onGenerationComplete', {
    requestId,
    fullText: 'Hello world',
    metrics: {
      ttftMs: 142.4,
      decodeTokPerSec: 21.37,
      prefillTokPerSec: 88.2,
      prefillTokens: 24,
      decodeTokens: 12,
      wasInterrupted: false,
    },
  });
  await expect(req).resolves.toBe('Hello world');
  expect(LLMService.consumeLastGenerationMetrics()).toEqual({
    ttftMs: 142,
    decodeTokPerSec: 21.4,
    prefillTokPerSec: 88.2,
    prefillTokens: 24,
    decodeTokens: 12,
  });
  expect(LLMService.consumeLastGenerationMetrics()).toBeNull();
});
