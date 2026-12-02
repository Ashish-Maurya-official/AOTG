import { useState, useCallback, useRef, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../store/store';
import { setIsGenerating as setReduxIsGenerating } from '../store/slices/llmSlice';
import LLMService, { BackendType, TokenEvent } from '../services/llmService';
import { InitializeResult } from '../native/turbo_modules/LLM/NativeLLM';

export interface UseLLMReturn {
  isLoaded: boolean;
  isGenerating: boolean;
  activeBackend: string | null;
  streamedText: string;
  error: string | null;
  resetStreamedText: () => void;
  loadModel: (modelPath: string, backend?: BackendType, supportedBackends?: BackendType[], isVision?: boolean, maxContextLength?: number, isAudio?: boolean, supportsFunctionCalling?: boolean, contextCap?: number) => Promise<InitializeResult>;
  generate: (prompt: string, onToken?: (token: string) => void) => Promise<string>;
  generateWithVision: (prompt: string, imagePath: string, onToken?: (token: string) => void) => Promise<string>;
  generateWithAudio: (prompt: string, audioPath: string, onToken?: (token: string) => void) => Promise<string>;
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
  const activeCallSeqRef = useRef(0);
  const isMountedRef = useRef(true);

  const resetStreamedText = useCallback(() => {
    activeCallSeqRef.current += 1;
    if (cleanupRef.current) {
      cleanupRef.current();
      cleanupRef.current = null;
    }
    setStreamedText('');
    setError(null);
  }, []);

  // Sync loaded state on mount
  useEffect(() => {
    isMountedRef.current = true;
    LLMService.isModelLoaded()
      .then((loaded) => {
        if (isMountedRef.current) setIsLoaded(loaded);
      })
      .catch(() => {
        if (isMountedRef.current) setIsLoaded(false);
      });

    return () => {
      isMountedRef.current = false;
      activeCallSeqRef.current += 1;
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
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
      contextCap?: number,
    ): Promise<InitializeResult> => {
      const callSeq = ++activeCallSeqRef.current;
      setError(null);
      setStreamedText('');
      try {
        const result = await LLMService.initialize(modelPath, backend, supportedBackends, isVision, maxContextLength, isAudio, supportsFunctionCalling, contextCap);
        if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
          setIsLoaded(result.success);
          setActiveBackend(result.actualBackend);
        }
        return result;
      } catch (err: any) {
        const msg = err?.message || 'Failed to initialize LLM model';
        if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
          setError(msg);
          setIsLoaded(false);
          setActiveBackend(null);
        }
        throw err;
      }
    },
    []
  );

  const generate = useCallback(
    async (prompt: string, onToken?: (token: string) => void): Promise<string> => {
      const callSeq = ++activeCallSeqRef.current;
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
      setError(null);
      setIsGenerating(true);
      setStreamedText('');

      return new Promise(async (resolve, reject) => {
        let localSettled = false;
        let localUnsub: (() => void) | null = null;
        try {
          const unsub = await LLMService.startGeneration(
            prompt,
            (event: TokenEvent) => {
              if (!isMountedRef.current || activeCallSeqRef.current !== callSeq) return;
              setStreamedText(event.text);
              if (onToken) {
                onToken(event.token);
              }
            },
            (completeEvent) => {
              localSettled = true;
              if (localUnsub) {
                if (cleanupRef.current === localUnsub) cleanupRef.current = null;
                localUnsub();
              }
              if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
                setIsGenerating(false);
                setStreamedText(completeEvent.fullText);
              }
              resolve(completeEvent.fullText);
            },
            (errorEvent) => {
              localSettled = true;
              if (localUnsub) {
                if (cleanupRef.current === localUnsub) cleanupRef.current = null;
                localUnsub();
              }
              if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
                setIsGenerating(false);
                setError(errorEvent.error);
              }
              reject(new Error(errorEvent.error));
            }
          );
          localUnsub = unsub;
          if (localSettled || !isMountedRef.current || activeCallSeqRef.current !== callSeq) {
            unsub();
          } else {
            cleanupRef.current = unsub;
          }
      } catch (err: any) {
        if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
          setIsGenerating(false);
          setError(err?.message || 'Failed to start generation');
        }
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
      onToken?: (token: string) => void
    ): Promise<string> => {
      const callSeq = ++activeCallSeqRef.current;
      setError(null);
      setIsGenerating(true);
      setStreamedText('');
      let accumulated = '';

      try {
        const result = await LLMService.generateWithVision(
          prompt,
          imagePath,
          (chunk: string) => {
            if (!isMountedRef.current || activeCallSeqRef.current !== callSeq) return;
            accumulated += chunk;
            setStreamedText(accumulated);
            if (onToken) {
              onToken(chunk);
            }
          }
        );
        if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
          setIsGenerating(false);
          setStreamedText(result);
        }
        return result;
      } catch (err: any) {
        if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
          setIsGenerating(false);
          setError(err?.message || 'Failed to generate with vision');
        }
        throw err;
      }
    },
    [setIsGenerating]
  );

  const generateWithAudio = useCallback(
    async (
      prompt: string,
      audioPath: string,
      onToken?: (token: string) => void
    ): Promise<string> => {
      const callSeq = ++activeCallSeqRef.current;
      setError(null);
      setIsGenerating(true);
      setStreamedText('');
      let accumulated = '';

      try {
        const result = await LLMService.generateWithAudio(
          prompt,
          audioPath,
          (chunk: string) => {
            if (!isMountedRef.current || activeCallSeqRef.current !== callSeq) return;
            accumulated += chunk;
            setStreamedText(accumulated);
            if (onToken) {
              onToken(chunk);
            }
          }
        );
        if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
          setIsGenerating(false);
          setStreamedText(result);
        }
        return result;
      } catch (err: any) {
        if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
          setIsGenerating(false);
          setError(err?.message || 'Failed to generate with audio');
        }
        throw err;
      }
    },
    [setIsGenerating]
  );

  const stopGeneration = useCallback(async () => {
    const callSeq = ++activeCallSeqRef.current;
    const stopped = await LLMService.stopGeneration();
    // NOTE: we intentionally do NOT remove the token/complete listeners here.
    // The native side emits a final onGenerationComplete (with the partial
    // text) when stopped, which resolves the pending generate() promise and
    // runs its own cleanup. Removing listeners now would drop that event and
    // leave the awaiting caller hanging forever.
    if (stopped && isMountedRef.current && activeCallSeqRef.current === callSeq) {
      setIsGenerating(false);
    }
    return stopped;
  }, [setIsGenerating]);

  const unloadModel = useCallback(async () => {
    const callSeq = ++activeCallSeqRef.current;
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
      if (isMountedRef.current && activeCallSeqRef.current === callSeq) {
        setIsGenerating(false);
      }
    }

    const success = await LLMService.unloadModel();
    if (success && isMountedRef.current && activeCallSeqRef.current === callSeq) {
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
    resetStreamedText,
    loadModel,
    generate,
    generateWithVision,
    generateWithAudio,
    stopGeneration,
    unloadModel,
  };
};

export default useLLM;
