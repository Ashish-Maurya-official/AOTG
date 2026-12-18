import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import CameraPickerView from '../native/turbo_modules/CameraPicker/CameraPickerViewNativeComponent';
import cameraPickerService from '../services/cameraPickerService';
import LLMService from '../services/llmService';
import liveAudioService from '../services/liveAudioService';
import { stripThinkingTags } from '../prompts/contextBuilders';
import { useTheme } from '../theme/ThemeProvider';
import { CloseIcon } from './SharedIcons';
import CameraIcon from '../static/images/SVG/CameraIcon';
import SpeakerIcon from '../static/images/SVG/SpeakerIcon';

export interface LiveVisionModalProps {
  visible: boolean;
  onClose: () => void;
  modelName: string;
  supportsVision: boolean;
  isModelLoaded: boolean;
  onEnsureModelLoaded: () => Promise<boolean>;
  onOpenModelSelector: () => void;
  onSaveObservation?: (prompt: string, observation: string) => void;
}

const INTERVAL_OPTIONS: Array<{ label: string; ms: number }> = [
  { label: '1.5s', ms: 1500 },
  { label: '3s', ms: 3000 },
  { label: '5s', ms: 5000 },
];

const QUICK_PROMPTS = [
  {
    label: 'Describe',
    prompt: 'Briefly describe what you see in front of the camera in 1-2 short sentences.',
  },
  {
    label: 'Read text',
    prompt: 'Read any visible text or labels in the camera frame accurately and concisely.',
  },
  {
    label: 'Identify',
    prompt: 'Identify the main object in view and state what it is used for in 1 sentence.',
  },
];

const LIVE_VISION_SYSTEM_PROMPT =
  'You are Live Vision, a real-time camera assistant running on-device. Answer directly and concisely in 1-2 plain sentences based strictly on what is visible in the latest camera frame.';

const LiveVisionModal: React.FC<LiveVisionModalProps> = ({
  visible,
  onClose,
  modelName,
  supportsVision,
  isModelLoaded,
  onEnsureModelLoaded,
  onOpenModelSelector,
  onSaveObservation,
}) => {
  const { mode: themeMode } = useTheme();
  const isDark = themeMode === 'dark';
  const insets = useSafeAreaInsets();

  const [permissionState, setPermissionState] = useState<'checking' | 'granted' | 'denied'>('checking');
  const [isRunning, setIsRunning] = useState(false);
  const [isAnalyzingFrame, setIsAnalyzingFrame] = useState(false);
  const [intervalMs, setIntervalMs] = useState(3000);
  const [focusPrompt, setFocusPrompt] = useState(QUICK_PROMPTS[0].prompt);
  const [speakAloud, setSpeakAloud] = useState(false);
  const [captionText, setCaptionText] = useState('');
  const [metricsLabel, setMetricsLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loopEpochRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intervalMsRef = useRef(intervalMs);
  intervalMsRef.current = intervalMs;
  const focusPromptRef = useRef(focusPrompt);
  focusPromptRef.current = focusPrompt;
  const speakAloudRef = useRef(speakAloud);
  speakAloudRef.current = speakAloud;
  const isModelLoadedRef = useRef(isModelLoaded);
  isModelLoadedRef.current = isModelLoaded;
  const captionTextRef = useRef(captionText);
  captionTextRef.current = captionText;

  const stopLoopResources = useCallback(() => {
    loopEpochRef.current += 1;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIsRunning(false);
    setIsAnalyzingFrame(false);
    LLMService.stopGeneration?.().catch(() => {});
    liveAudioService?.stopSpeakingMessage?.().catch?.(() => {});
  }, []);

  const handleClose = useCallback(() => {
    stopLoopResources();
    cameraPickerService.cleanupTempMedia().catch(() => {});
    LLMService.resetConversation?.().catch(() => {});
    onClose();
  }, [onClose, stopLoopResources]);

  useEffect(() => {
    if (!visible) {
      stopLoopResources();
      setCaptionText('');
      setMetricsLabel('');
      setErrorMsg(null);
      setPermissionState('checking');
      return;
    }

    let cancelled = false;
    setPermissionState('checking');
    cameraPickerService
      .requestPermissions(false, false)
      .then((status) => {
        if (!cancelled) {
          setPermissionState(status.camera ? 'granted' : 'denied');
        }
      })
      .catch(() => {
        if (!cancelled) setPermissionState('denied');
      });

    return () => {
      cancelled = true;
    };
  }, [stopLoopResources, visible]);

  const scheduleNextCapture = useCallback(
    (epoch: number, delayMs: number, stepFn: (ep: number) => void) => {
      if (loopEpochRef.current !== epoch) return;
      timerRef.current = setTimeout(() => {
        if (loopEpochRef.current === epoch) {
          stepFn(epoch);
        }
      }, delayMs);
    },
    [],
  );

  const runCaptureStep = useCallback(
    async (epoch: number) => {
      if (loopEpochRef.current !== epoch) return;
      setIsAnalyzingFrame(true);
      setErrorMsg(null);

      try {
        if (!isModelLoadedRef.current) {
          const loaded = await onEnsureModelLoaded();
          if (loopEpochRef.current !== epoch) return;
          if (!loaded) {
            setErrorMsg('Model is not ready. Check Downloads or RAM in Model Selector.');
            stopLoopResources();
            return;
          }
          isModelLoadedRef.current = true;
        }

        const frame = await cameraPickerService.captureSnapshotFrame(640);
        if (loopEpochRef.current !== epoch) return;
        if (!frame?.path) {
          setIsAnalyzingFrame(false);
          scheduleNextCapture(epoch, 500, runCaptureStep);
          return;
        }

        const configured = await LLMService.configureConversation({
          systemInstruction: LIVE_VISION_SYSTEM_PROMPT,
          seedHistory: [],
          enableThinking: false,
          temperature: 0.35,
          enableTools: false,
        });
        if (loopEpochRef.current !== epoch) return;
        if (!configured) {
          setErrorMsg('Could not prepare vision conversation.');
          stopLoopResources();
          return;
        }

        let liveRaw = '';
        const promptText =
          focusPromptRef.current.trim() || QUICK_PROMPTS[0].prompt;
        const inferenceStartedAtMs = Date.now();
        const resultText = await LLMService.generateWithVision(
          promptText,
          frame.path,
          (delta: string) => {
            if (loopEpochRef.current !== epoch) return;
            liveRaw += delta;
            const cleanStream = stripThinkingTags(liveRaw).trim();
            if (cleanStream) {
              setCaptionText(cleanStream);
            }
          },
        );
        if (loopEpochRef.current !== epoch) return;

        const cleanFinal = stripThinkingTags(resultText || liveRaw).trim();
        if (cleanFinal) {
          setCaptionText(cleanFinal);
          if (
            speakAloudRef.current &&
            liveAudioService?.isSupported?.() &&
            typeof liveAudioService.speakMessageText === 'function'
          ) {
            liveAudioService.speakMessageText('live_vision', cleanFinal).catch(() => {});
          }
        }
        const rawMetrics = LLMService.consumeLastGenerationMetrics?.();
        const elapsedMs = Math.max(1, Date.now() - inferenceStartedAtMs);
        if (rawMetrics?.decodeTokPerSec) {
          setMetricsLabel(
            `${rawMetrics.decodeTokPerSec.toFixed(1)} tok/s · ${Math.round(elapsedMs)} ms`,
          );
        } else {
          setMetricsLabel(`${Math.round(elapsedMs)} ms`);
        }
      } catch (err: any) {
        if (loopEpochRef.current !== epoch) return;
        setErrorMsg(err?.message || 'Frame analysis error.');
      } finally {
        if (loopEpochRef.current === epoch) {
          setIsAnalyzingFrame(false);
          scheduleNextCapture(epoch, intervalMsRef.current, runCaptureStep);
        }
      }
    },
    [onEnsureModelLoaded, scheduleNextCapture, stopLoopResources],
  );

  const handleToggleRunning = useCallback(() => {
    if (isRunning) {
      stopLoopResources();
      return;
    }
    if (!supportsVision || permissionState !== 'granted') return;
    const nextEpoch = ++loopEpochRef.current;
    setIsRunning(true);
    setErrorMsg(null);
    runCaptureStep(nextEpoch);
  }, [isRunning, permissionState, runCaptureStep, stopLoopResources, supportsVision]);

  const handleFlipCamera = useCallback(() => {
    cameraPickerService.flipPreviewCamera().catch(() => {});
  }, []);

  const handleSaveToChat = useCallback(() => {
    const obs = captionTextRef.current.trim();
    if (!obs || !onSaveObservation) return;
    const prompt = focusPromptRef.current.trim() || QUICK_PROMPTS[0].prompt;
    handleClose();
    onSaveObservation(prompt, obs);
  }, [handleClose, onSaveObservation]);

  const handleSwitchModel = useCallback(() => {
    handleClose();
    onOpenModelSelector();
  }, [handleClose, onOpenModelSelector]);

  if (!visible) return null;

  const canStreamCamera = Platform.OS === 'android' && permissionState === 'granted';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View style={styles.container}>
        {canStreamCamera ? (
          <CameraPickerView
            style={StyleSheet.absoluteFill}
            lockedMode="photo"
            enablePhoto
            enableVideo={false}
            enableVideoNote={false}
            previewOnly
            active={visible && permissionState === 'granted'}
          />
        ) : (
          <View style={styles.fallbackStage}>
            <CameraIcon size={40} color="#9CA3AF" />
            <Text style={styles.fallbackTitle}>
              {Platform.OS !== 'android'
                ? 'Live Vision requires native Android camera'
                : permissionState === 'checking'
                  ? 'Checking camera permission…'
                  : 'Camera Permission Needed'}
            </Text>
            {permissionState === 'denied' ? (
              <Pressable
                style={styles.fallbackActionBtn}
                onPress={() => cameraPickerService.openAppSettings().catch(() => {})}
              >
                <Text style={styles.fallbackActionText}>Open App Settings</Text>
              </Pressable>
            ) : null}
          </View>
        )}

        {/* Top Controls Overlay */}
        <View style={[styles.topOverlay, { paddingTop: Math.max(insets.top + 8, 16) }]}>
          <View style={styles.topBadgeRow}>
            <View style={[styles.livePill, isRunning ? styles.livePillActive : null]}>
              <View style={[styles.liveDot, { backgroundColor: isRunning ? '#FFFFFF' : '#71717A' }]} />
              <Text style={styles.livePillText}>
                {isRunning ? 'LIVE VISION' : 'READY'}
              </Text>
            </View>
            <Text style={styles.modelLabel} numberOfLines={1} ellipsizeMode="tail">
              {modelName}
            </Text>
          </View>

          <View style={styles.topBtnRow}>
            {canStreamCamera ? (
              <Pressable
                testID="live-vision-flip-btn"
                onPress={handleFlipCamera}
                style={styles.iconPillBtn}
              >
                <Text style={styles.iconPillText}>Flip</Text>
              </Pressable>
            ) : null}
            <Pressable
              testID="live-vision-close-btn"
              onPress={handleClose}
              style={styles.closeBtn}
            >
              <CloseIcon color="#FFFFFF" size={16} />
            </Pressable>
          </View>
        </View>

        {/* Bottom Interactive Controls & Caption Card */}
        <View
          style={[
            styles.bottomPanel,
            {
              paddingBottom: Math.max(insets.bottom + 12, 20),
              backgroundColor: isDark ? 'rgba(12,13,16,0.90)' : 'rgba(18,19,23,0.90)',
            },
          ]}
        >
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.bottomPanelScroll}
          >
            {!supportsVision ? (
              <View testID="live-vision-unsupported-banner" style={styles.unsupportedCard}>
                <Text style={styles.unsupportedTitle}>Vision Model Required</Text>
                <Text style={styles.unsupportedBody}>
                  {`"${modelName}" is text-only. Switch to a vision-capable model (such as Gemma 4 or Gemma 3n) for continuous camera understanding.`}
                </Text>
                <Pressable
                  testID="live-vision-switch-model-btn"
                  onPress={handleSwitchModel}
                  style={[styles.primaryCtaBtn, styles.solidWhiteBtn]}
                >
                  <Text style={styles.solidWhiteBtnText}>Choose Vision Model</Text>
                </Pressable>
              </View>
            ) : (
              <>
                {/* Live Observation Caption */}
                <View style={styles.captionBox}>
                  <View style={styles.captionHeaderRow}>
                    <Text style={styles.captionTitle}>
                      {isAnalyzingFrame ? 'Analyzing frame…' : 'Observation'}
                    </Text>
                    {metricsLabel ? <Text style={styles.metricsText}>{metricsLabel}</Text> : null}
                  </View>
                  <ScrollView style={styles.captionScroll}>
                    <Text testID="live-vision-caption" style={styles.captionText}>
                      {errorMsg ||
                        captionText ||
                        'Tap Start below to continuously analyze frames from the camera.'}
                    </Text>
                  </ScrollView>
                  {captionText && onSaveObservation ? (
                    <Pressable onPress={handleSaveToChat} style={styles.saveObsBtn}>
                      <Text style={styles.saveObsText}>Send Observation to Chat</Text>
                    </Pressable>
                  ) : null}
                </View>

                {/* Quick Prompts */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipsRow}
                >
                  {QUICK_PROMPTS.map((item) => {
                    const selected = focusPrompt.trim() === item.prompt;
                    return (
                      <Pressable
                        key={item.label}
                        onPress={() => setFocusPrompt(item.prompt)}
                        style={[styles.chipBtn, selected ? styles.chipBtnActive : null]}
                      >
                        <Text style={[styles.chipText, selected ? styles.chipTextActive : null]}>
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                  {INTERVAL_OPTIONS.map((opt) => {
                    const selected = intervalMs === opt.ms;
                    return (
                      <Pressable
                        key={opt.label}
                        onPress={() => setIntervalMs(opt.ms)}
                        style={[styles.chipBtn, selected ? styles.chipBtnActive : null]}
                      >
                        <Text style={[styles.chipText, selected ? styles.chipTextActive : null]}>
                          {`Every ${opt.label}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {/* Focus Prompt Input */}
                <TextInput
                  testID="live-vision-prompt-input"
                  value={focusPrompt}
                  onChangeText={setFocusPrompt}
                  placeholder="Ask Live Vision what to watch for..."
                  placeholderTextColor="#A1A1AA"
                  style={styles.promptInput}
                  returnKeyType="done"
                />

                {/* Action Footer */}
                <View style={styles.footerActions}>
                  {liveAudioService?.isSupported?.() ? (
                    <Pressable
                      testID="live-vision-speak-btn"
                      onPress={() => {
                        const next = !speakAloud;
                        setSpeakAloud(next);
                        if (!next) {
                          liveAudioService.stopSpeakingMessage?.().catch(() => {});
                        }
                      }}
                      style={[styles.secondaryBtn, speakAloud ? styles.secondaryBtnActive : null]}
                    >
                      <SpeakerIcon color="#FFFFFF" size={14} />
                      <Text style={styles.secondaryBtnText}>
                        {speakAloud ? 'Voice On' : 'Muted'}
                      </Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    testID="live-vision-toggle-btn"
                    disabled={permissionState !== 'granted'}
                    onPress={handleToggleRunning}
                    style={[
                      styles.primaryCtaBtn,
                      styles.ctaFlex,
                      isRunning ? styles.pauseOutlineBtn : styles.solidWhiteBtn,
                      permissionState !== 'granted' ? styles.disabledBtn : null,
                    ]}
                  >
                    {isAnalyzingFrame && !captionText ? (
                      <ActivityIndicator size="small" color={isRunning ? '#FFFFFF' : '#090A0D'} />
                    ) : null}
                    <Text style={isRunning ? styles.primaryCtaText : styles.solidWhiteBtnText}>
                      {isRunning ? 'Pause Live Vision' : 'Start Live Vision'}
                    </Text>
                  </Pressable>
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000000' },
  fallbackStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  fallbackTitle: {
    color: '#E5E7EB',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  fallbackActionBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
  },
  fallbackActionText: { color: '#090A0D', fontSize: 13, fontWeight: '700' },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  topBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(12,13,16,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  livePillActive: {
    borderColor: 'rgba(255,255,255,0.52)',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  liveDot: { width: 7, height: 7, borderRadius: 3.5 },
  livePillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  modelLabel: { color: '#F3F4F6', fontSize: 12, fontWeight: '600', flexShrink: 1 },
  topBtnRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  iconPillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(12,13,16,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  iconPillText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(12,13,16,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomPanel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '52%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  bottomPanelScroll: {
    gap: 10,
  },
  unsupportedCard: { gap: 10, paddingVertical: 6 },
  unsupportedTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  unsupportedBody: { color: '#D4D4D8', fontSize: 13.5, lineHeight: 19 },
  captionBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    padding: 12,
    gap: 6,
  },
  captionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  captionTitle: { color: '#D4D4D8', fontSize: 11.5, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase' },
  metricsText: { color: '#A1A1AA', fontSize: 11, fontWeight: '600' },
  captionScroll: { maxHeight: 84 },
  captionText: { color: '#F9FAFB', fontSize: 14, lineHeight: 20 },
  saveObsBtn: { alignSelf: 'flex-start', paddingTop: 2 },
  saveObsText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700', textDecorationLine: 'underline' },
  chipsRow: { gap: 8, paddingVertical: 2 },
  chipBtn: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.20)',
    backgroundColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  chipBtnActive: {
    borderColor: '#FFFFFF',
    backgroundColor: '#FFFFFF',
  },
  chipText: { color: '#F3F4F6', fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#090A0D' },
  promptInput: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: 'rgba(255,255,255,0.08)',
    color: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  footerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  secondaryBtnActive: {
    borderColor: 'rgba(255,255,255,0.55)',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  secondaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  primaryCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  ctaFlex: { flex: 1 },
  solidWhiteBtn: { backgroundColor: '#FFFFFF' },
  solidWhiteBtnText: { color: '#090A0D', fontSize: 14, fontWeight: '700' },
  pauseOutlineBtn: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  disabledBtn: { opacity: 0.5 },
  primaryCtaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});

export default memo(LiveVisionModal);
