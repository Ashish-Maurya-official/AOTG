import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import {
  checkPermission,
  openAppPermissionSettings,
  requestPermission,
  subscribePermissionResumeRecheck,
} from '../services/permissionService';
import { useSharedValue, withTiming } from 'react-native-reanimated';
import { RootState } from '../store/store';
import { clearToolActivity, getToolsEnabled, prepareModelTools } from '../agentCore/toolRuntime';
import { formatSourceFooter } from '../agentCore/sourceFooter';
import { buildSessionSeedHistory, formatPersonalizationContext } from '../prompts/contextBuilders';
import {
  AVAILABLE_MODELS,
  clearExternalPath,
  deleteModel,
  removeCustomModel,
  setLoadedModel,
  setModelLoadFailed,
  startLoadingModel,
  unloadModel,
} from '../store/slices/llmSlice';
import {
  applyTranscriptDelta,
  applyTtsCapabilities,
  AssistantLaunchTrigger,
  AssistantModeStatus,
  closeLiveTalkModal,
  commitLiveTurn,
  isValidTtsEnginePref,
  LiveLanguage,
  LiveOutputRoute,
  LiveTalkState,
  LiveTtsBackend,
  LiveTtsEnginePref,
  LiveVadBackend,
  minimizeLiveTalkModal,
  openLiveTalkModal,
  restoreLiveTalkModal,
  seedModalTurns,
  sessionStarted,
  setAssistantModeStatus,
  setLiveLanguage,
  setLiveTalkError,
  setMicMuted,
  setPhononDownloadProgress,
  setPreferredRoute,
  setSessionStarting,
  setSessionState,
  setSpeechModelDownloadProgress,
  setTtsPreference,
  setVadSpeechActive,
  SpeechModelId,
  syncFromNativeSnapshot,
  updateRouteOrFocus,
} from '../store/slices/liveTalkSlice';
import LLMService from '../services/llmService';
import { notifyAlert, showAppToast } from '../services/appNotificationService';
import { assessVoiceMemoryFit } from '../services/memory/memoryBudget';
import {
  removeCustomModelStorage,
  removeExternalModelPath,
} from '../services/modelStorageService';
import liveAudioService from '../services/liveAudioService';
import type { PendingBackgroundTurnPayload } from '../native/turbo_modules/LiveAudio/NativeLiveAudio';
import { ChatMessage, isIncognitoSessionId } from '../services/chatStorageService';

export interface UseLiveAudioOptions {
  activeSessionIdRef: React.MutableRefObject<string | null>;
  isIncognitoRef?: React.MutableRefObject<boolean>;
  messagesRef: React.MutableRefObject<ChatMessage[]>;
  sessionHydrationPromiseRef?: React.MutableRefObject<Promise<void>>;
  onOpenModelSelector: () => void;
  onSessionTurnsPersisted: (sessionId: string, addedMessages: ChatMessage[]) => void;
}

export interface MicPermissionPromptState {
  visible: boolean;
  isPermanentlyDenied: boolean;
  onGrant: () => void;
  onCancel: () => void;
}

export function useLiveAudio(options: UseLiveAudioOptions) {
  const {
    activeSessionIdRef,
    isIncognitoRef,
    messagesRef,
    sessionHydrationPromiseRef,
    onOpenModelSelector,
    onSessionTurnsPersisted,
  } = options;

  const dispatch = useDispatch();
  const liveTalk = useSelector((state: RootState) => state.liveTalk);
  const selectedModelId = useSelector((state: RootState) => state.llm.selectedModelId);
  const customModels = useSelector((state: RootState) => state.llm.customModels);
  const modelStatuses = useSelector((state: RootState) => state.llm.modelStatuses);
  const preferredBackend = useSelector((state: RootState) => state.llm.preferredBackend);
  const activeBackend = useSelector((state: RootState) => state.llm.activeBackend);
  const isGenerating = useSelector((state: RootState) => state.llm.isGenerating);
  const inferencePrefs = useSelector((state: RootState) => state.llm.inferencePrefs);
  const personalization = useSelector((state: RootState) => state.personalization);

  const selectedModel = useMemo(() => {
    return (
      AVAILABLE_MODELS.find((m) => m.id === selectedModelId) ||
      customModels.find((m) => m.id === selectedModelId) ||
      AVAILABLE_MODELS[0]
    );
  }, [selectedModelId, customModels]);

  // 30Hz UI-runtime scalars driven directly in Reanimated without Redux re-renders.
  const micLevelSV = useSharedValue(0);
  const speakerLevelSV = useSharedValue(0);

  const [availableRoutes, setAvailableRoutes] = useState<string[]>(['speaker']);
  const [micPermissionState, setMicPermissionState] = useState<{
    visible: boolean;
    isPermanentlyDenied: boolean;
  }>({ visible: false, isPermanentlyDenied: false });

  const sessionRunningRef = useRef(false);
  const sessionStartingRef = useRef(false);
  const sessionAttemptIdRef = useRef(0);
  const speechActiveRef = useRef(false);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const persistedTurnIdsRef = useRef<Set<string>>(new Set());
  const unsubscribersRef = useRef<Array<() => void>>([]);
  const selectedModelRef = useRef(selectedModel);
  selectedModelRef.current = selectedModel;
  const activeBackendRef = useRef(activeBackend || 'GPU');
  activeBackendRef.current = activeBackend || 'GPU';
  const ttsEnginePrefRef = useRef<LiveTtsEnginePref>(liveTalk.ttsEnginePref);
  ttsEnginePrefRef.current = liveTalk.ttsEnginePref;
  const selectedVoiceIdRef = useRef<string>(liveTalk.selectedVoiceId);
  selectedVoiceIdRef.current = liveTalk.selectedVoiceId;
  const isAppActiveRef = useRef(
    AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
  );
  const languagePrefRef = useRef<LiveLanguage>(liveTalk.language);
  languagePrefRef.current = liveTalk.language;
  const ttsModelsRef = useRef(liveTalk.ttsModels);
  ttsModelsRef.current = liveTalk.ttsModels;
  const phononInstalledRef = useRef(liveTalk.phononInstalled);
  phononInstalledRef.current = liveTalk.phononInstalled;
  const assistantModeRef = useRef<AssistantModeStatus>(liveTalk.assistantModeStatus);
  assistantModeRef.current = liveTalk.assistantModeStatus;
  const prefsHydrationPromiseRef = useRef<Promise<{ ttsEngine: LiveTtsEnginePref; voiceId: string }> | null>(null);

  const cleanupListeners = useCallback(() => {
    unsubscribersRef.current.forEach((u) => u());
    unsubscribersRef.current = [];
  }, []);

  const syncReduxIfNativeUnloaded = useCallback(async () => {
    try {
      const stillLoaded = await LLMService.isModelLoaded();
      if (!stillLoaded) {
        dispatch(unloadModel());
      }
    } catch {
      dispatch(unloadModel());
    }
  }, [dispatch]);

  const enqueuePersistTurn = useCallback(
    (params: {
      turnId: string;
      userText: string;
      assistantText: string;
      modelName?: string;
      backend?: string;
    }) => {
      if (!params.turnId || persistedTurnIdsRef.current.has(params.turnId)) {
        if (params.turnId) {
          liveAudioService.ackCommittedTurn(params.turnId).catch(() => {});
        }
        return;
      }
      persistedTurnIdsRef.current.add(params.turnId);

      persistQueueRef.current = persistQueueRef.current
        .then(async () => {
          if (sessionHydrationPromiseRef?.current) {
            await sessionHydrationPromiseRef.current.catch(() => {});
          }
          const persisted = await liveAudioService.persistLiveTurnToStorage({
            sessionId: activeSessionIdRef.current,
            currentMessages: messagesRef.current,
            userText: params.userText,
            assistantText: params.assistantText,
            modelName: params.modelName || selectedModelRef.current.name,
            backend: params.backend || activeBackendRef.current,
            isIncognito:
              Boolean(isIncognitoRef?.current) ||
              isIncognitoSessionId(activeSessionIdRef.current),
          });
          if (persisted.addedMessages.length > 0 && persisted.sessionId) {
            onSessionTurnsPersisted(persisted.sessionId, persisted.addedMessages);
          }
          await liveAudioService.ackCommittedTurn(params.turnId).catch(() => {});
        })
        .catch((persistErr) => {
          console.warn('[useLiveAudio] Failed to persist live turn:', persistErr);
        });
    },
    [activeSessionIdRef, isIncognitoRef, messagesRef, onSessionTurnsPersisted, sessionHydrationPromiseRef],
  );

  const drainPendingBackgroundTurns = useCallback(
    (pendingTurns: PendingBackgroundTurnPayload[]) => {
      for (const t of pendingTurns) {
        const fullAssistantText = t.assistantText + formatSourceFooter(t.sourcesJson);
        enqueuePersistTurn({
          turnId: t.turnId,
          userText: t.userText,
          assistantText: fullAssistantText,
          modelName: t.modelName,
          backend: t.backend,
        });
      }
    },
    [enqueuePersistTurn],
  );

  const attachSessionListeners = useCallback(() => {
    if (unsubscribersRef.current.length > 0) {
      return;
    }
    const subs = [
      liveAudioService.onAudioLevel((ev) => {
        if (!isAppActiveRef.current) {
          return;
        }
        micLevelSV.value = withTiming(ev.micLevel, { duration: 45 });
        speakerLevelSV.value = withTiming(ev.speakerLevel, { duration: 45 });
        if (speechActiveRef.current !== ev.speechActive) {
          speechActiveRef.current = ev.speechActive;
          dispatch(setVadSpeechActive(ev.speechActive));
        }
      }),
      liveAudioService.onStateChange((ev) => {
        if (ev.state === 'LISTENING' || ev.state === 'THINKING' || ev.state === 'IDLE') {
          speechActiveRef.current = false;
        }
        if (ev.state === 'IDLE') {
          sessionRunningRef.current = false;
          micLevelSV.value = 0;
          speakerLevelSV.value = 0;
        }
        dispatch(setSessionState(ev.state as LiveTalkState));
      }),
      liveAudioService.onTranscriptDelta((ev) => {
        dispatch(
          applyTranscriptDelta({
            turnId: ev.turnId,
            role: ev.role,
            fullText: ev.fullText,
            isFinal: ev.isFinal,
          }),
        );
      }),
      liveAudioService.onTurnCommitted((ev) => {
        dispatch(
          commitLiveTurn({
            turnId: ev.turnId,
            userText: ev.userText,
            assistantText: ev.assistantText,
            sourcesJson: ev.sourcesJson,
            wasInterrupted: ev.wasInterrupted,
          }),
        );
        enqueuePersistTurn({
          turnId: ev.turnId,
          userText: ev.userText,
          assistantText: ev.assistantText + formatSourceFooter(ev.sourcesJson, ev.assistantText),
        });
      }),
      liveAudioService.onRouteOrFocusChange((ev) => {
        dispatch(
          updateRouteOrFocus({
            route: ev.route as LiveOutputRoute,
            aecEnabled: ev.aecEnabled,
          }),
        );
        if (ev.focusState === 'focus_lost') {
          dispatch(setLiveTalkError('Audio paused by another app.'));
        } else if (ev.focusState === 'focus_gained') {
          dispatch(setLiveTalkError(null));
        }
      }),
      liveAudioService.onError((ev) => {
        dispatch(setLiveTalkError(ev.message));
        if (!ev.recoverable) {
          sessionRunningRef.current = false;
          sessionStartingRef.current = false;
          cleanupListeners();
          if (ev.code === 'ERR_MODEL_LOST' || ev.code === 'ERR_MODEL_NOT_LOADED') {
            syncReduxIfNativeUnloaded();
          }
        }
      }),
    ];
    unsubscribersRef.current = subs;
  }, [cleanupListeners, dispatch, enqueuePersistTurn, micLevelSV, speakerLevelSV, syncReduxIfNativeUnloaded]);

  const rehydrateActiveSession = useCallback(
    async (forceOpenModal: boolean = false) => {
      if (!liveAudioService.isSupported()) return;
      try {
        const snapshot = await liveAudioService.getSessionSnapshot();
        if (!snapshot) return;

        if (snapshot.pendingBackgroundTurns?.length) {
          drainPendingBackgroundTurns(snapshot.pendingBackgroundTurns);
        }

        const mode = (snapshot.assistantMode || 'STOPPED') as AssistantModeStatus;
        dispatch(
          syncFromNativeSnapshot({
            assistantMode: mode,
            isActive: snapshot.isActive,
            standbyPaused: snapshot.standbyPaused,
            launchTrigger: (snapshot.launchTrigger || 'ui') as AssistantLaunchTrigger,
            state: (snapshot.state || 'IDLE') as LiveTalkState,
            vadBackend: (snapshot.vadBackend as LiveVadBackend) || 'dsp_fallback',
            ttsBackend:
              isValidTtsEnginePref(snapshot.ttsBackend) && snapshot.ttsBackend !== 'auto'
                ? (snapshot.ttsBackend as LiveTtsBackend)
                : 'android_tts',
            voiceId: snapshot.voiceId,
            activeRoute: (snapshot.activeRoute as LiveOutputRoute) || 'speaker',
            activeModelName: snapshot.activeModelName,
            activeBackend: snapshot.activeBackend,
            aecEnabled: snapshot.aecEnabled,
            isMuted: snapshot.isMuted,
            vadSpeechActive: snapshot.vadSpeechActive,
            language: (snapshot.language as LiveLanguage) || 'auto',
            activeTurnId: snapshot.activeTurnId,
            activeTurnUserText: snapshot.activeTurnUserText,
            activeTurnAssistantText: snapshot.activeTurnAssistantText,
            sessionTurns: snapshot.sessionTurns,
          }),
        );

        if (snapshot.isActive) {
          sessionRunningRef.current = mode === 'ACTIVE_CONVERSATION';
          sessionStartingRef.current = mode === 'LOADING_MODEL';
          attachSessionListeners();
        } else {
          sessionRunningRef.current = false;
          sessionStartingRef.current = false;
          cleanupListeners();
        }

        if (forceOpenModal || snapshot.openRequested) {
          dispatch(restoreLiveTalkModal());
          liveAudioService.setUiModalVisible(true);
        }
      } catch (err) {
        console.warn('[useLiveAudio] rehydrateActiveSession warning:', err);
      }
    },
    [attachSessionListeners, cleanupListeners, dispatch, drainPendingBackgroundTurns],
  );

  const stopLiveSession = useCallback(async () => {
    sessionAttemptIdRef.current += 1;
    sessionStartingRef.current = false;
    sessionRunningRef.current = false;
    speechActiveRef.current = false;
    cleanupListeners();
    clearToolActivity('live');
    micLevelSV.value = 0;
    speakerLevelSV.value = 0;
    liveAudioService.setUiModalVisible(false);
    try {
      await liveAudioService.stopSession();
    } catch (err) {
      console.warn('[useLiveAudio] stopSession warning:', err);
    }
    dispatch(closeLiveTalkModal());
    await rehydrateActiveSession(false);
    await syncReduxIfNativeUnloaded();
  }, [cleanupListeners, dispatch, micLevelSV, rehydrateActiveSession, speakerLevelSV, syncReduxIfNativeUnloaded]);

  const minimizeLiveSession = useCallback(() => {
    dispatch(minimizeLiveTalkModal());
    liveAudioService.setUiModalVisible(false);
  }, [dispatch]);

  const restoreLiveSession = useCallback(() => {
    dispatch(restoreLiveTalkModal());
    liveAudioService.setUiModalVisible(true);
    rehydrateActiveSession(true).catch(() => {});
  }, [dispatch, rehydrateActiveSession]);

  useEffect(() => {
    liveAudioService.setUiModalVisible(liveTalk.isVisible);
  }, [liveTalk.isVisible]);

  useEffect(() => {
    liveAudioService.loadLanguagePreference().then((lang) => {
      languagePrefRef.current = lang;
      dispatch(setLiveLanguage(lang));
    });
    const p = liveAudioService.loadTtsPreferences().then((prefs) => {
      ttsEnginePrefRef.current = prefs.ttsEngine;
      selectedVoiceIdRef.current = prefs.voiceId;
      dispatch(
        setTtsPreference({
          ttsEnginePref: prefs.ttsEngine,
          selectedVoiceId: prefs.voiceId,
        }),
      );
      return prefs;
    });
    prefsHydrationPromiseRef.current = p;

    rehydrateActiveSession(false).catch(() => {});

    const unsubAssistant = liveAudioService.onAssistantStateChanged((ev) => {
      dispatch(
        setAssistantModeStatus({
          mode: ev.assistantMode,
          standbyPaused: ev.standbyPaused,
          trigger: ev.launchTrigger,
        }),
      );
      if (ev.assistantMode === 'ACTIVE_CONVERSATION' || ev.assistantMode === 'LOADING_MODEL') {
        sessionRunningRef.current = ev.assistantMode === 'ACTIVE_CONVERSATION';
        sessionStartingRef.current = ev.assistantMode === 'LOADING_MODEL';
        attachSessionListeners();
        rehydrateActiveSession(false).catch(() => {});
      } else {
        sessionRunningRef.current = false;
        sessionStartingRef.current = false;
        cleanupListeners();
        clearToolActivity('live');
        micLevelSV.value = 0;
        speakerLevelSV.value = 0;
        syncReduxIfNativeUnloaded();
      }
    });

    const unsubOpenReq = liveAudioService.onOpenLiveTalkRequested(() => {
      rehydrateActiveSession(true).catch(() => {});
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      const active = nextState === 'active';
      isAppActiveRef.current = active;
      if (active) {
        rehydrateActiveSession(false).catch(() => {});
      } else {
        micLevelSV.value = 0;
        speakerLevelSV.value = 0;
      }
    });

    return () => {
      // Navigating between HomePage, SettingsPage, or AgentPage must NOT kill active Live Talk!
      sessionAttemptIdRef.current += 1;
      unsubAssistant();
      unsubOpenReq();
      appStateSub.remove();
      cleanupListeners();
    };
  }, [
    attachSessionListeners,
    cleanupListeners,
    customModels,
    dispatch,
    micLevelSV,
    rehydrateActiveSession,
    speakerLevelSV,
    syncReduxIfNativeUnloaded,
  ]);

  useEffect(() => {
    if (!liveTalk.isVisible || !liveAudioService.isSupported()) {
      return;
    }
    let active = true;
    (async () => {
      try {
        const prefs = prefsHydrationPromiseRef.current
          ? await prefsHydrationPromiseRef.current
          : await liveAudioService.loadTtsPreferences();
        if (!active) return;
        const caps = await liveAudioService.setTtsConfig(prefs.ttsEngine, prefs.voiceId);
        if (active) {
          dispatch(applyTtsCapabilities(caps));
        }
      } catch (err) {
        console.warn('[useLiveAudio] Failed to sync TTS capabilities:', err);
      }
    })();
    return () => {
      active = false;
    };
  }, [dispatch, liveTalk.isVisible]);

  const hasActiveSpeechDownload = useMemo(
    () => liveTalk.phononDownloading || liveTalk.ttsModels.some((m) => m.downloading),
    [liveTalk.phononDownloading, liveTalk.ttsModels]
  );

  useEffect(() => {
    if ((!liveTalk.isVisible && !hasActiveSpeechDownload) || !liveAudioService.isSupported()) {
      return;
    }
    const unsubProgress = liveAudioService.onTtsDownloadProgress((ev) => {
      const normalizedStatus = ev.status === 'completed' ? 'ready' : ev.status;
      if (!ev.modelId || ev.modelId === 'phonon_31m') {
        dispatch(
          setPhononDownloadProgress({
            status: normalizedStatus,
            percent: ev.percent,
            downloadedBytes: ev.downloadedBytes,
            totalBytes: ev.totalBytes,
            currentFile: ev.currentFile,
            error: ev.error,
          })
        );
      } else {
        dispatch(
          setSpeechModelDownloadProgress({
            modelId: ev.modelId,
            status: normalizedStatus,
            percent: ev.percent,
            downloadedBytes: ev.downloadedBytes,
            totalBytes: ev.totalBytes,
            error: ev.error,
          })
        );
      }
    });
    const unsubConfig = liveAudioService.onTtsConfigChanged((caps) => {
      dispatch(applyTtsCapabilities(caps));
    });
    return () => {
      unsubProgress();
      unsubConfig();
    };
  }, [dispatch, hasActiveSpeechDownload, liveTalk.isVisible]);

  const checkMicPermission = useCallback(async (): Promise<'granted' | 'prompt' | 'denied'> => {
    const state = await checkPermission('microphone');
    if (state === 'granted') {
      return 'granted';
    }
    return state === 'blocked' ? 'denied' : 'prompt';
  }, []);

  const requestSystemMicPermission = useCallback(async (): Promise<'granted' | 'never_ask_again' | 'denied'> => {
    const state = await requestPermission('microphone');
    if (state === 'granted') {
      // Request optional Bluetooth connect permission on Android 12+ without blocking session
      await requestPermission('bluetooth').catch(() => {});
      return 'granted';
    }
    if (state === 'blocked') {
      return 'never_ask_again';
    }
    return 'denied';
  }, []);

  const startNativeLiveSession = useCallback(async () => {
    if (sessionRunningRef.current || sessionStartingRef.current) return;
    sessionStartingRef.current = true;
    const attemptId = ++sessionAttemptIdRef.current;
    const model = selectedModelRef.current;

    dispatch(openLiveTalkModal());
    dispatch(setSessionStarting(true));

    // Seed overlay captions from current chat history (last 8 messages)
    const existingTurns = messagesRef.current.slice(-8).map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      isFinal: true,
    }));
    dispatch(seedModalTurns(existingTurns));

    try {
      const status = modelStatuses[model.id]?.status || 'not_downloaded';
      if (status === 'loading') {
        throw new Error(`"${model.name}" is still loading. Please wait a moment.`);
      }
      let needModelInit = status !== 'loaded';
      if (!needModelInit) {
        const nativeLoaded = await LLMService.isModelLoaded();
        if (sessionAttemptIdRef.current !== attemptId) return;
        needModelInit = !nativeLoaded;
      }
      if (needModelInit) {
        if (status !== 'downloaded' && status !== 'loaded') {
          dispatch(closeLiveTalkModal());
          notifyAlert(
            'Model Not Downloaded',
            `Download "${model.name}" before starting Live Voice.`,
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Select Model', onPress: onOpenModelSelector },
            ]
          );
          return;
        }

        const modelPath = modelStatuses[model.id]?.localPath || model.fileName;
        const fileExists = await LLMService.checkFileExists(modelPath);
        if (sessionAttemptIdRef.current !== attemptId) return;
        if (!fileExists) {
          await removeExternalModelPath(model.id).catch(() => {});
          dispatch(clearExternalPath(model.id));
          if (customModels.some((m) => m.id === model.id)) {
            await removeCustomModelStorage(model.id).catch(() => {});
            dispatch(removeCustomModel(model.id));
          } else {
            dispatch(deleteModel(model.id));
          }
          dispatch(closeLiveTalkModal());
          notifyAlert(
            'Model File Not Found',
            `"${model.name}" could not be found at ${modelPath}.`,
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Select Model', onPress: onOpenModelSelector },
            ]
          );
          return;
        }
        dispatch(startLoadingModel(model.id));
        try {
          // Live Talk loads with isVision=false and isAudio=false (Device STT primary path)
          const initRes = await LLMService.initialize(
            modelPath,
            preferredBackend,
            model.supportedBackends,
            false,
            model.maxContextLength,
            false,
            model.supportsFunctionCalling,
            inferencePrefs.contextCap,
          );
          dispatch(
            setLoadedModel({
              modelId: model.id,
              backend: initRes.actualBackend,
            })
          );
          if (sessionAttemptIdRef.current !== attemptId) return;
        } catch (loadErr: any) {
          dispatch(
            setModelLoadFailed({
              modelId: model.id,
              error: loadErr?.message || 'Failed to load model',
            })
          );
          throw loadErr;
        }
      }

      const prefs = prefsHydrationPromiseRef.current
        ? await prefsHydrationPromiseRef.current
        : { ttsEngine: ttsEnginePrefRef.current, voiceId: selectedVoiceIdRef.current };
      if (sessionAttemptIdRef.current !== attemptId) return;

      await prepareModelTools(model.supportsFunctionCalling);
      clearToolActivity('live');
      if (sessionAttemptIdRef.current !== attemptId) return;
      const caps = await liveAudioService.getCapabilities();
      if (sessionAttemptIdRef.current !== attemptId) return;
      dispatch(applyTtsCapabilities(caps));
      if (caps.availableRoutes?.length) {
        setAvailableRoutes(caps.availableRoutes);
      }

      let allowExternalSpeech = false;
      if (caps.localSpeechAvailable === false && caps.canStreamPipeStt) {
        allowExternalSpeech = await new Promise<boolean>(resolve => {
          notifyAlert('Use your Android speech service?',
            'On-device recognition is unavailable. For this conversation your Android speech provider may send microphone audio to its servers for transcription, including while Live Talk is minimized. Wake listening never uses this fallback.',
            [
              { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Allow this session', onPress: () => resolve(true) },
            ], { cancelable: false });
        });
        if (sessionAttemptIdRef.current !== attemptId) return;
        if (!allowExternalSpeech) {
          dispatch(setSessionStarting(false));
          dispatch(closeLiveTalkModal());
          return;
        }
      }

      cleanupListeners();
      speechActiveRef.current = false;
      attachSessionListeners();

      const seedHistory = buildSessionSeedHistory(messagesRef.current, {
        maxHistoryTokens: 650,
        maxPairs: 5,
      }).turns;
      const personalizationSummary = formatPersonalizationContext(personalization, 280);
      const liveToolsEnabled = (await getToolsEnabled().catch(() => false)) && !!model.supportsFunctionCalling;

      const currentSessionId = activeSessionIdRef.current ?? '';
      const currentIsIncognito =
        Boolean(isIncognitoRef?.current) || isIncognitoSessionId(currentSessionId);
      const voiceFit = await assessVoiceMemoryFit({ ttsEngine: prefs.ttsEngine }).catch(() => null);
      let effectiveTtsEngine = prefs.ttsEngine;
      if (voiceFit?.fit === 'wont_fit' && prefs.ttsEngine !== 'android_tts') {
        effectiveTtsEngine = 'android_tts';
        showAppToast({
          title: 'Low RAM Safeguard',
          message: 'Switched to Device Voice so Live Talk runs smoothly.',
          tone: 'warning',
          durationMs: 3200,
        });
      }

      const modelPath = modelStatuses[model.id]?.localPath || model.fileName;
      const startRes = await liveAudioService.startSession({
        allowExternalSpeech,
        modelPath,
        modelName: model.name,
        backend: preferredBackend,
        maxContextLength: model.maxContextLength,
        systemInstruction: '',
        toolsEnabled: liveToolsEnabled,
        prefs: {
          responseTone: inferencePrefs.responseTone,
          language: languagePrefRef.current,
          ...(personalizationSummary ? { personalizationSummary } : {}),
        },
        seedHistory,
        vadSensitivity: 0.55,
        speakerRoute: liveTalk.preferredRoute,
        disableVision: true,
        ttsEngine: effectiveTtsEngine,
        voiceId: prefs.voiceId,
        language: languagePrefRef.current,
        sessionId: currentSessionId,
        isIncognito: currentIsIncognito,
        holdFirstChunkMs: 900,
      });

      if (sessionAttemptIdRef.current !== attemptId) {
        cleanupListeners();
        liveAudioService.stopSession().catch(() => {});
        return;
      }

      sessionRunningRef.current = true;
      dispatch(
        setAssistantModeStatus({
          mode: 'ACTIVE_CONVERSATION',
          standbyPaused: false,
          trigger: 'ui',
        }),
      );
      dispatch(
        sessionStarted({
          inputMode: startRes.inputMode === 'offline_stt' ? 'offline_stt' : 'device_stt',
          vadBackend: (startRes.vadBackend as LiveVadBackend) || 'dsp_fallback',
          activeRoute: (startRes.activeRoute as LiveOutputRoute) || 'speaker',
          modelName: model.name,
          backend: activeBackendRef.current,
          aecEnabled: startRes.aecEnabled,
          ttsBackend:
            isValidTtsEnginePref(startRes.ttsBackend) && startRes.ttsBackend !== 'auto'
              ? (startRes.ttsBackend as LiveTtsBackend)
              : 'android_tts',
          voiceId: startRes.voiceId || prefs.voiceId,
        })
      );
      dispatch(setVadSpeechActive(false));
    } catch (err: any) {
      cleanupListeners();
      sessionRunningRef.current = false;
      await syncReduxIfNativeUnloaded();
      if (sessionAttemptIdRef.current === attemptId) {
        dispatch(setLiveTalkError(err?.message || 'Failed to start Live Talk.'));
      }
    } finally {
      if (sessionAttemptIdRef.current === attemptId) {
        sessionStartingRef.current = false;
      }
    }
  }, [
    attachSessionListeners,
    cleanupListeners,
    customModels,
    dispatch,
    inferencePrefs.contextCap,
    inferencePrefs.responseTone,
    liveTalk.preferredRoute,
    activeSessionIdRef,
    isIncognitoRef,
    messagesRef,
    modelStatuses,
    onOpenModelSelector,
    personalization,
    preferredBackend,
    syncReduxIfNativeUnloaded,
  ]);

  const openLiveTalk = useCallback(async () => {
    if (
      assistantModeRef.current === 'ACTIVE_CONVERSATION' ||
      assistantModeRef.current === 'LOADING_MODEL'
    ) {
      restoreLiveSession();
      return;
    }
    if (isGenerating) return;

    if (!liveAudioService.isSupported()) {
      notifyAlert(
        'Unavailable',
        'Live Voice is supported on Android devices.'
      );
      return;
    }

    if (
      selectedModel.isEmbedding ||
      selectedModel.isASR ||
      selectedModel.isOCR ||
      selectedModel.isDraftModel ||
      selectedModel.isExperimental
    ) {
      notifyAlert(
        'Unsupported Model',
        `"${selectedModel.name}" cannot be used for voice conversation. Please choose a chat model.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Select Model', onPress: onOpenModelSelector },
        ]
      );
      return;
    }

    const perm = await checkMicPermission();
    if (perm === 'granted') {
      await startNativeLiveSession();
    } else {
      setMicPermissionState({ visible: true, isPermanentlyDenied: perm === 'denied' });
    }
  }, [
    checkMicPermission,
    isGenerating,
    onOpenModelSelector,
    restoreLiveSession,
    selectedModel,
    startNativeLiveSession,
  ]);

  useEffect(() => {
    if (!micPermissionState.visible) return undefined;
    return subscribePermissionResumeRecheck('microphone', (state) => {
      if (state === 'granted') {
        setMicPermissionState({ visible: false, isPermanentlyDenied: false });
      }
    });
  }, [micPermissionState.visible]);

  const handleGrantMicPermission = useCallback(async () => {
    if (micPermissionState.isPermanentlyDenied) {
      setMicPermissionState({ visible: false, isPermanentlyDenied: false });
      await openAppPermissionSettings();
      return;
    }

    const outcome = await requestSystemMicPermission();
    if (outcome === 'granted') {
      setMicPermissionState({ visible: false, isPermanentlyDenied: false });
      await startNativeLiveSession();
    } else if (outcome === 'never_ask_again') {
      setMicPermissionState({ visible: true, isPermanentlyDenied: true });
    } else {
      setMicPermissionState({ visible: false, isPermanentlyDenied: false });
    }
  }, [
    micPermissionState.isPermanentlyDenied,
    requestSystemMicPermission,
    startNativeLiveSession,
  ]);

  const handleCancelMicPermission = useCallback(() => {
    setMicPermissionState({ visible: false, isPermanentlyDenied: false });
  }, []);

  const toggleMute = useCallback(async () => {
    const next = !liveTalk.isMuted;
    try {
      await liveAudioService.muteMic(next);
      dispatch(setMicMuted(next));
    } catch (err) {
      console.warn('[useLiveAudio] muteMic error:', err);
    }
  }, [dispatch, liveTalk.isMuted]);

  const triggerInterrupt = useCallback(async () => {
    try {
      await liveAudioService.interrupt();
    } catch (err) {
      console.warn('[useLiveAudio] interrupt error:', err);
    }
  }, []);

  const commitManualTurn = useCallback(async () => {
    try {
      await liveAudioService.commitTurn();
    } catch (err) {
      console.warn('[useLiveAudio] commitTurn error:', err);
    }
  }, []);

  const cycleOutputRoute = useCallback(async () => {
    const order: LiveOutputRoute[] = ['auto', 'speaker', 'earpiece', 'bluetooth'];
    const filtered = order.filter(
      (r) => r === 'auto' || availableRoutes.includes(r) || r === 'speaker'
    );
    const idx = filtered.indexOf(liveTalk.preferredRoute);
    const nextRoute = filtered[(idx + 1) % filtered.length] || 'speaker';
    dispatch(setPreferredRoute(nextRoute));
    try {
      const applied = await liveAudioService.setOutputRoute(nextRoute);
      dispatch(updateRouteOrFocus({ route: (applied as LiveOutputRoute) || 'speaker' }));
    } catch (err) {
      console.warn('[useLiveAudio] setOutputRoute error:', err);
    }
  }, [availableRoutes, dispatch, liveTalk.preferredRoute]);

  const downloadPhononModel = useCallback(
    async (variant: 'q4' | 'fp32' = 'q4', explicitVoice?: string) => {
      if (!liveAudioService.isSupported()) return;
      const candidateVoice = explicitVoice || selectedVoiceIdRef.current || 'easton';
      const voiceId = liveTalk.availableVoices.some((v) => v.id === candidateVoice)
        ? candidateVoice
        : 'easton';
      dispatch(
        setPhononDownloadProgress({
          status: 'downloading',
          percent: 0,
          downloadedBytes: 0,
          totalBytes: liveTalk.phononExpectedBytes,
          currentFile: null,
          error: null,
        })
      );
      try {
        const ok = await liveAudioService.downloadPhononModel(variant, voiceId);
        if (ok) {
          ttsEnginePrefRef.current = 'phonon_31m';
          selectedVoiceIdRef.current = voiceId;
          dispatch(setTtsPreference({ ttsEnginePref: 'phonon_31m', selectedVoiceId: voiceId }));
          await liveAudioService.saveTtsPreferences({ ttsEngine: 'phonon_31m', voiceId });
          const caps = await liveAudioService.setTtsConfig('phonon_31m', voiceId);
          dispatch(applyTtsCapabilities(caps));
        } else {
          const caps = await liveAudioService.getCapabilities();
          dispatch(applyTtsCapabilities(caps));
        }
      } catch (err: any) {
        dispatch(
          setPhononDownloadProgress({
            status: 'error',
            percent: 0,
            downloadedBytes: 0,
            totalBytes: liveTalk.phononExpectedBytes,
            currentFile: null,
            error: err?.message || 'Failed to download Phonon-31M.',
          })
        );
      }
    },
    [dispatch, liveTalk.availableVoices, liveTalk.phononExpectedBytes]
  );

  const cancelPhononDownload = useCallback(async () => {
    try {
      await liveAudioService.cancelPhononDownload();
    } catch (err) {
      console.warn('[useLiveAudio] cancelPhononDownload error:', err);
    }
  }, []);

  const deletePhononModel = useCallback(async () => {
    try {
      const voiceId = selectedVoiceIdRef.current || 'easton';
      ttsEnginePrefRef.current = 'auto';
      dispatch(setTtsPreference({ ttsEnginePref: 'auto' }));
      await liveAudioService.saveTtsPreferences({ ttsEngine: 'auto', voiceId });
      await liveAudioService.deletePhononModel();
      const caps = await liveAudioService.getCapabilities();
      dispatch(applyTtsCapabilities(caps));
    } catch (err) {
      console.warn('[useLiveAudio] deletePhononModel error:', err);
    }
  }, [dispatch]);

  const downloadSpeechModel = useCallback(
    async (modelId: SpeechModelId, explicitVoice?: string) => {
      if (!liveAudioService.isSupported()) return;
      if (modelId === 'phonon_31m') {
        await downloadPhononModel('q4', explicitVoice);
        return;
      }
      const spec = ttsModelsRef.current.find((m) => m.id === modelId);
      const fallbackVoice = spec?.defaultVoiceId || 'default';
      const chosenVoice =
        explicitVoice && spec?.voices.some((v) => v.id === explicitVoice)
          ? explicitVoice
          : fallbackVoice;
      dispatch(
        setSpeechModelDownloadProgress({
          modelId,
          status: 'downloading',
          percent: 0,
          downloadedBytes: 0,
          totalBytes: spec?.estimatedBytes || 0,
          error: null,
        })
      );
      try {
        const ok = await liveAudioService.downloadTtsModel(modelId, chosenVoice);
        if (ok) {
          ttsEnginePrefRef.current = modelId;
          selectedVoiceIdRef.current = chosenVoice;
          dispatch(setTtsPreference({ ttsEnginePref: modelId, selectedVoiceId: chosenVoice }));
          await liveAudioService.saveTtsPreferences({ ttsEngine: modelId, voiceId: chosenVoice });
          const caps = await liveAudioService.setTtsConfig(modelId, chosenVoice);
          dispatch(applyTtsCapabilities(caps));
        } else {
          const caps = await liveAudioService.getCapabilities();
          dispatch(applyTtsCapabilities(caps));
        }
      } catch (err: any) {
        dispatch(
          setSpeechModelDownloadProgress({
            modelId,
            status: 'error',
            percent: 0,
            downloadedBytes: 0,
            totalBytes: spec?.estimatedBytes || 0,
            error: err?.message || `Failed to download ${spec?.label || modelId}.`,
          })
        );
      }
    },
    [dispatch, downloadPhononModel]
  );

  const cancelSpeechModelDownload = useCallback(
    async (modelId: SpeechModelId) => {
      if (modelId === 'phonon_31m') {
        await cancelPhononDownload();
        return;
      }
      try {
        await liveAudioService.cancelTtsModelDownload(modelId);
      } catch (err) {
        console.warn('[useLiveAudio] cancelSpeechModelDownload error:', err);
      }
    },
    [cancelPhononDownload]
  );

  const deleteSpeechModel = useCallback(
    async (modelId: SpeechModelId) => {
      if (modelId === 'phonon_31m') {
        await deletePhononModel();
        return;
      }
      try {
        if (ttsEnginePrefRef.current === modelId) {
          ttsEnginePrefRef.current = 'auto';
          dispatch(setTtsPreference({ ttsEnginePref: 'auto' }));
          await liveAudioService.saveTtsPreferences({
            ttsEngine: 'auto',
            voiceId: selectedVoiceIdRef.current || 'easton',
          });
        }
        await liveAudioService.deleteTtsModel(modelId);
        const caps = await liveAudioService.getCapabilities();
        dispatch(applyTtsCapabilities(caps));
      } catch (err) {
        console.warn('[useLiveAudio] deleteSpeechModel error:', err);
      }
    },
    [deletePhononModel, dispatch]
  );

  const resolveVoiceForEngine = useCallback((engine: LiveTtsEnginePref, currentVoice: string): string => {
    if (engine === 'phonon_31m') {
      return liveTalk.availableVoices.some((v) => v.id === currentVoice) ? currentVoice : 'easton';
    }
    const spec = ttsModelsRef.current.find((m) => m.id === engine);
    if (spec) {
      return spec.voices.some((v) => v.id === currentVoice) ? currentVoice : spec.defaultVoiceId;
    }
    return currentVoice || 'easton';
  }, [liveTalk.availableVoices]);

  const selectTtsEngine = useCallback(
    async (engine: LiveTtsEnginePref) => {
      const voiceId = resolveVoiceForEngine(engine, selectedVoiceIdRef.current);
      ttsEnginePrefRef.current = engine;
      selectedVoiceIdRef.current = voiceId;
      dispatch(setTtsPreference({ ttsEnginePref: engine, selectedVoiceId: voiceId }));
      await liveAudioService.saveTtsPreferences({ ttsEngine: engine, voiceId });
      try {
        const caps = await liveAudioService.setTtsConfig(engine, voiceId);
        dispatch(applyTtsCapabilities(caps));
      } catch (err) {
        console.warn('[useLiveAudio] selectTtsEngine error:', err);
      }
    },
    [dispatch, resolveVoiceForEngine]
  );

  const selectVoice = useCallback(
    async (voiceId: string, explicitEngine?: LiveTtsEnginePref) => {
      let engine: LiveTtsEnginePref =
        explicitEngine ||
        (ttsEnginePrefRef.current === 'android_tts' ? 'phonon_31m' : ttsEnginePrefRef.current);
      if (engine === 'auto') {
        const installedSpeech = ttsModelsRef.current.find(
          (m) => m.installed && m.voices.some((v) => v.id === voiceId)
        );
        if (installedSpeech) {
          engine = installedSpeech.id;
        } else if (phononInstalledRef.current) {
          engine = 'phonon_31m';
        } else {
          engine = 'phonon_31m';
        }
      }
      const spec = ttsModelsRef.current.find((m) => m.id === engine);
      const voiceMeta = spec?.voices.find((v) => v.id === voiceId);
      if (spec && voiceMeta && !voiceMeta.downloaded && (spec.id === 'piper_hi' || spec.id === 'piper_en')) {
        await downloadSpeechModel(spec.id, voiceId);
        return;
      }
      ttsEnginePrefRef.current = engine;
      selectedVoiceIdRef.current = voiceId;
      dispatch(setTtsPreference({ ttsEnginePref: engine, selectedVoiceId: voiceId }));
      await liveAudioService.saveTtsPreferences({ ttsEngine: engine, voiceId });
      try {
        const caps = await liveAudioService.setTtsConfig(engine, voiceId);
        dispatch(applyTtsCapabilities(caps));
      } catch (err) {
        console.warn('[useLiveAudio] selectVoice error:', err);
      }
    },
    [dispatch, downloadSpeechModel]
  );

  const selectOutputRoute = useCallback(
    async (route: LiveOutputRoute) => {
      dispatch(setPreferredRoute(route));
      try {
        const applied = await liveAudioService.setOutputRoute(route);
        dispatch(updateRouteOrFocus({ route: (applied as LiveOutputRoute) || 'speaker' }));
      } catch (err) {
        console.warn('[useLiveAudio] selectOutputRoute error:', err);
      }
    },
    [dispatch]
  );

  const selectLanguage = useCallback(
    async (language: LiveLanguage) => {
      languagePrefRef.current = language;
      dispatch(setLiveLanguage(language));
      await liveAudioService.saveLanguagePreference(language);
      try {
        await liveAudioService.setLanguage(language);
      } catch (err) {
        console.warn('[useLiveAudio] selectLanguage error:', err);
      }
    },
    [dispatch]
  );

  return {
    liveTalk,
    selectedModel,
    micLevelSV,
    speakerLevelSV,
    availableRoutes,
    openLiveTalk,
    stopLiveSession,
    minimizeLiveSession,
    restoreLiveSession,
    rehydrateActiveSession,
    toggleMute,
    triggerInterrupt,
    commitManualTurn,
    cycleOutputRoute,
    selectOutputRoute,
    retrySession: startNativeLiveSession,
    downloadPhononModel,
    cancelPhononDownload,
    deletePhononModel,
    downloadSpeechModel,
    cancelSpeechModelDownload,
    deleteSpeechModel,
    selectTtsEngine,
    selectVoice,
    selectLanguage,
    micPermissionModal: {
      visible: micPermissionState.visible,
      isPermanentlyDenied: micPermissionState.isPermanentlyDenied,
      onGrant: handleGrantMicPermission,
      onCancel: handleCancelMicPermission,
    } as MicPermissionPromptState,
  };
}

export default useLiveAudio;
