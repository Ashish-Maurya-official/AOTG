import { useState, useCallback, useRef, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../store/store';
import { setIsGenerating as setReduxIsGenerating } from '../store/slices/llmSlice';
import LLMService, { BackendType, TokenEvent } from '../services/llmService';
import { InitializeResult } from '../native/turbo_modules/LLM/NativeLLM';

import type { ChatTurn } from '../agentCore/chatTurn';

export interface UseLLMReturn {
  isLoaded: boolean;
  isGenerating: boolean;
  activeBackend: string | null;
  streamedText: string;
  error: string | null;
  loadModel: (modelPath: string, backend?: BackendType, supportedBackends?: BackendType[], isVision?: boolean, maxContextLength?: number, isAudio?: boolean, supportsFunctionCalling?: boolean) => Promise<InitializeResult>;
  generate: (prompt: string, onToken?: (token: string) => void, turn?: ChatTurn) => Promise<string>;
  generateWithVision: (prompt: string, imagePath: string, onToken?: (token: string) => void, turn?: ChatTurn) => Promise<string>;
  generateWithAudio: (prompt: string, audioPath: string, onToken?: (token: string) => void, turn?: ChatTurn) => Promise<string>;
  stopGeneration: () => Promise<boolean>;
  unloadModel: () => Promise<boolean>;
}

export const useLLM = (): UseLLMReturn => {
  const dispatch = useDispatch();
  const isGenerating = useSelector((state: RootState) => state.llm.isGenerating);
  
  const setIsGenerating = useCallback((val: boolean) => {
    dispatch(setReduxIsGenerating(val));
  }, [dispatch]);

  const [isLoaded, setIsLoaded] = useState(false);
  const [activeBackend, setActiveBackend] = useState<string | null>(null);
  const [streamedText, setStreamedText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const cleanupRef = useRef<(() => void) | null>(null);

  // Sync loaded state on mount
  useEffect(() => {
    LLMService.isModelLoaded().then(setIsLoaded).catch(() => setIsLoaded(false));

    return () => {
      if (cleanupRef.current) {
        cleanupRef.current();
      }
    };
  }, []);

  const loadModel = useCallback(
    async (
      modelPath: string,
      backend: BackendType = 'AUTO',
      supportedBackends: BackendType[] = ['CPU', 'GPU'],
      isVision: boolean = false,
      maxContextLength: number = 4096,
      isAudio: boolean = false,
      supportsFunctionCalling: boolean = false,
    ): Promise<InitializeResult> => {
      setError(null);
      try {
        const result = await LLMService.initialize(modelPath, backend, supportedBackends, isVision, maxContextLength, isAudio, supportsFunctionCalling);
        setIsLoaded(result.success);
        setActiveBackend(result.actualBackend);
        return result;
      } catch (err: any) {
        const msg = err?.message || 'Failed to initialize LLM model';
        setError(msg);
        setIsLoaded(false);
        setActiveBackend(null);
        throw err;
      }
    },
    []
  );

  const generate = useCallback(
    async (prompt: string, onToken?: (token: string) => void, turn?: ChatTurn): Promise<string> => {
      setError(null);
      setIsGenerating(true);
      setStreamedText('');

      return new Promise(async (resolve, reject) => {
        try {
          cleanupRef.current = await LLMService.startGeneration(
            prompt,
            (event: TokenEvent) => {
              setStreamedText(event.text);
              if (onToken) {
                onToken(event.token);
              }
            },
            (completeEvent) => {
              setIsGenerating(false);
              setStreamedText(completeEvent.fullText);
              if (cleanupRef.current) {
                cleanupRef.current();
                cleanupRef.current = null;
              }
              resolve(completeEvent.fullText);
            },
            (errorEvent) => {
              setIsGenerating(false);
              setError(errorEvent.error);
              if (cleanupRef.current) {
                cleanupRef.current();
                cleanupRef.current = null;
              }
              reject(new Error(errorEvent.error));
            }, '', turn
          );
      } catch (err: any) {
        setIsGenerating(false);
        setError(err?.message || 'Failed to start generation');
        reject(err);
      }
      });
    },
    [setIsGenerating]
  );

  const generateWithVision = useCallback(
    async (
      prompt: string,
      imagePath: string,
      onToken?: (token: string) => void,
      turn?: ChatTurn
    ): Promise<string> => {
      setError(null);
      setIsGenerating(true);
      setStreamedText('');

      try {
        const result = await LLMService.generateWithVision(
          prompt,
          imagePath,
          (chunk: string) => {
            setStreamedText((prev) => prev + chunk);
            if (onToken) {
              onToken(chunk);
            }
          }, '', turn
        );
        setIsGenerating(false);
        setStreamedText(result);
        return result;
      } catch (err: any) {
        setIsGenerating(false);
        setError(err?.message || 'Failed to generate with vision');
        throw err;
      }
    },
    [setIsGenerating]
  );

  const generateWithAudio = useCallback(
    async (
      prompt: string,
      audioPath: string,
      onToken?: (token: string) => void,
      turn?: ChatTurn
    ): Promise<string> => {
      setError(null);
      setIsGenerating(true);
      setStreamedText('');

      try {
        const result = await LLMService.generateWithAudio(
          prompt,
          audioPath,
          (chunk: string) => {
            setStreamedText((prev) => prev + chunk);
            if (onToken) {
              onToken(chunk);
            }
          }, '', turn
        );
        setIsGenerating(false);
        setStreamedText(result);
        return result;
      } catch (err: any) {
        setIsGenerating(false);
        setError(err?.message || 'Failed to generate with audio');
        throw err;
      }
    },
    [setIsGenerating]
  );

  const stopGeneration = useCallback(async () => {
    const stopped = await LLMService.stopGeneration();
    // NOTE: we intentionally do NOT remove the token/complete listeners here.
    // The native side emits a final onGenerationComplete (with the partial
    // text) when stopped, which resolves the pending generate() promise and
    // runs its own cleanup. Removing listeners now would drop that event and
    // leave the awaiting caller hanging forever.
    if (stopped) {
      setIsGenerating(false);
    }
    return stopped;
  }, [setIsGenerating]);

  const unloadModel = useCallback(async () => {
    // Stop any active generation first before unloading
    if (isGenerating) {
      try {
        await LLMService.stopGeneration();
      } catch {
        // Ignore — we're unloading anyway
      }
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
      setIsGenerating(false);
    }

    const success = await LLMService.unloadModel();
    if (success) {
      setIsLoaded(false);
      setIsGenerating(false);
      setActiveBackend(null);
      setStreamedText('');
    }
    return success;
  }, [isGenerating, setIsGenerating]);

  return {
    isLoaded,
    isGenerating,
    activeBackend,
    streamedText,
    error,
    loadModel,
    generate,
    generateWithVision,
    generateWithAudio,
    stopGeneration,
    unloadModel,
  };
};

export default useLLM;
