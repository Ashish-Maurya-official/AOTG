import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { notifyAlert } from '../services/appNotificationService';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Svg, { Path, Rect } from 'react-native-svg';
import Reanimated, {
  Easing,
  SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import {
  LiveCaptionTurn,
  LiveLanguage,
  LiveOutputRoute,
  LiveTalkSliceState,
  LiveTtsEnginePref,
  PhononVoiceOption,
  SpeechModelId,
  SpeechModelOption,
} from '../store/slices/liveTalkSlice';
import MicIcon from '../static/images/SVG/MicIcon';
import LiveIcon from '../static/images/SVG/LiveIcon';
import { ChevronDownIcon, CloseIcon, StopIcon } from './SharedIcons';
import AgentToolActivity from './AgentToolActivity';
import { InlineText } from './MessageBlocks/InlineText';
import { FrostedToastOverlay } from './FrostedNotificationHost';

export interface LiveTalkModalProps {
  liveTalk: LiveTalkSliceState;
  modelName: string;
  micLevelSV: SharedValue<number>;
  speakerLevelSV: SharedValue<number>;
  availableRoutes?: string[];
  onClose: () => void;
  onMinimize?: () => void;
  onToggleMute: () => void;
  onInterrupt: () => void;
  onCommitTurn: () => void;
  onCycleRoute: () => void;
  onSelectRoute?: (route: LiveOutputRoute) => void;
  onRetry: () => void;
  onDownloadPhonon: (variant?: 'q4' | 'fp32') => void;
  onCancelPhononDownload: () => void;
  onDeletePhonon: () => void;
  onDownloadSpeechModel?: (modelId: SpeechModelId, voiceId?: string) => void;
  onCancelSpeechModelDownload?: (modelId: SpeechModelId) => void;
  onDeleteSpeechModel?: (modelId: SpeechModelId) => void;
  onSelectTtsEngine: (engine: LiveTtsEnginePref) => void;
  onSelectVoice: (voiceId: string, engine?: LiveTtsEnginePref) => void;
  onSelectLanguage?: (language: LiveLanguage) => void;
}

interface RouteOptionSpec {
  id: LiveOutputRoute;
  title: string;
  subtitle: string;
  aecTag: string;
}

const ROUTE_OPTIONS: RouteOptionSpec[] = [
  {
    id: 'auto',
    title: 'Auto Smart Route',
    subtitle: 'Dynamically selects best acoustic output path',
    aecTag: 'HW-AEC LOCK',
  },
  {
    id: 'speaker',
    title: 'Phone Speaker',
    subtitle: 'Hands-free loudspeaker with echo cancellation',
    aecTag: 'AEC ACTIVE',
  },
  {
    id: 'earpiece',
    title: 'Earpiece',
    subtitle: 'Discreet close-ear private call output',
    aecTag: 'AEC ACTIVE',
  },
  {
    id: 'wired',
    title: 'Wired Headset',
    subtitle: 'USB-C or 3.5mm headset microphone & audio',
    aecTag: 'DIRECT PATH',
  },
  {
    id: 'bluetooth',
    title: 'Bluetooth Audio',
    subtitle: 'SCO / BLE wireless buds & headset audio',
    aecTag: 'AEC SUPPORTED',
  },
];

const TOP_DOWN_START = { x: 0.5, y: 0 };
const TOP_DOWN_END = { x: 0.5, y: 1 };

const WAVE_BAR_CONFIGS = [
  { index: 0, weight: 0.44, phaseOffset: 0.2 },
  { index: 1, weight: 0.78, phaseOffset: 0.9 },
  { index: 2, weight: 1.0, phaseOffset: 1.6 },
  { index: 3, weight: 0.74, phaseOffset: 2.3 },
  { index: 4, weight: 0.48, phaseOffset: 3.0 },
] as const;

const SpeakerGlyph = memo(({ color, size = 16 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const CaptionsGlyph = memo(({ color, size = 18 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect
      x={2.5}
      y={4.5}
      width={19}
      height={15}
      rx={3.5}
      stroke={color}
      strokeWidth={1.8}
    />
    <Path
      d="M10.5 10.1a2.3 2.3 0 00-3.3.3 2.5 2.5 0 000 3.2 2.3 2.3 0 003.3.3M17.5 10.1a2.3 2.3 0 00-3.3.3 2.5 2.5 0 000 3.2 2.3 2.3 0 003.3.3"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const VoiceStudioGlyph = memo(({ color, size = 17 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
    />
  </Svg>
));

const CheckGlyph = memo(({ color, size = 13 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M5 13l4 4L19 7"
      stroke={color}
      strokeWidth={2.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

interface HeroWaveBarProps {
  weight: number;
  phaseOffset: number;
  maxBarHeight: number;
  barWidth: number;
  isActive: boolean;
  isSpeaking: boolean;
  micLevelSV: SharedValue<number>;
  speakerLevelSV: SharedValue<number>;
  wavePhaseSV: SharedValue<number>;
  barColorStyle: object;
}

const HeroWaveBar = memo(
  ({
    weight,
    phaseOffset,
    maxBarHeight,
    barWidth,
    isActive,
    isSpeaking,
    micLevelSV,
    speakerLevelSV,
    wavePhaseSV,
    barColorStyle,
  }: HeroWaveBarProps) => {
    const animStyle = useAnimatedStyle(() => {
      const level = isSpeaking ? speakerLevelSV.value : isActive ? micLevelSV.value : 0;
      const ambientWave = isActive
        ? (Math.sin(wavePhaseSV.value + phaseOffset) + 1) * 0.5
        : 0.15;
      const ratio = isActive
        ? Math.min(1, 0.2 + weight * (0.22 * ambientWave + level * 0.95))
        : 0.22 * weight;
      const barHeight = Math.max(8, Math.round(maxBarHeight * ratio));
      return {
        height: barHeight,
        width: barWidth,
        borderRadius: barWidth / 2,
      };
    }, [barWidth, isActive, isSpeaking, maxBarHeight, phaseOffset, weight]);

    return <Reanimated.View style={[styles.heroWaveBar, barColorStyle, animStyle]} />;
  }
);

const BlinkingCursor = memo(
  ({ active, cursorColorStyle }: { active: boolean; cursorColorStyle: object }) => {
    const cursorOpacitySV = useSharedValue(1);

    useEffect(() => {
      if (!active) {
        cursorOpacitySV.value = 0;
        return;
      }
      cursorOpacitySV.value = withRepeat(
        withSequence(
          withTiming(0.15, { duration: 420, easing: Easing.inOut(Easing.ease) }),
          withTiming(1, { duration: 420, easing: Easing.inOut(Easing.ease) })
        ),
        -1,
        true
      );
    }, [active, cursorOpacitySV]);

    const animStyle = useAnimatedStyle(
      () => ({
        opacity: cursorOpacitySV.value,
      }),
      []
    );

    if (!active) return null;

    return <Reanimated.View style={[styles.liveCursorBar, cursorColorStyle, animStyle]} />;
  }
);

interface CaptionItemProps {
  turn: LiveCaptionTurn;
  isTablet: boolean;
  userBgStyle: object;
  assistantSurfaceStyle: object;
  textStyle: object;
  metaTextStyle: object;
  accentTextStyle: object;
}

const CaptionItem = memo(
  ({
    turn,
    isTablet,
    userBgStyle,
    assistantSurfaceStyle,
    textStyle,
    metaTextStyle,
    accentTextStyle,
  }: CaptionItemProps) => {
    const isUser = turn.role === 'user';
    if (isUser) {
      return (
        <View style={[styles.userBubble, userBgStyle]}>
          <Text style={[styles.transcriptKicker, metaTextStyle]}>YOU</Text>
          <Text style={[styles.transcriptBody, isTablet ? styles.transcriptBodyTablet : null, textStyle]}>
            {turn.text}
          </Text>
        </View>
      );
    }

    return (
      <View style={[styles.assistantEditorialBlock, assistantSurfaceStyle]}>
        <Text style={[styles.transcriptKicker, accentTextStyle]}>
          {turn.wasInterrupted ? 'AOTG · INTERRUPTED' : 'AOTG'}
        </Text>
        <Text style={[styles.transcriptBody, isTablet ? styles.transcriptBodyTablet : null, textStyle]}>
          <InlineText text={turn.text} />
        </Text>
      </View>
    );
  }
);

interface SpeakerCardProps {
  voice: PhononVoiceOption;
  selected: boolean;
  isTablet: boolean;
  cardStyle: object;
  selectedCardStyle: object;
  avatarStyle: object;
  selectedAvatarStyle: object;
  titleStyle: object;
  subStyle: object;
  accentStyle: object;
  onSelect: (voiceId: string) => void;
}

const SpeakerCard = memo(
  ({
    voice,
    selected,
    isTablet,
    cardStyle,
    selectedCardStyle,
    avatarStyle,
    selectedAvatarStyle,
    titleStyle,
    subStyle,
    accentStyle,
    onSelect,
  }: SpeakerCardProps) => {
    const handlePress = useCallback(() => {
      onSelect(voice.id);
    }, [onSelect, voice.id]);

    return (
      <Pressable
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`Voice ${voice.label}, ${voice.description}`}
        style={[
          styles.speakerCard,
          isTablet ? styles.speakerCardTablet : null,
          cardStyle,
          selected ? selectedCardStyle : null,
        ]}>
        <View style={styles.speakerCardTop}>
          <View style={styles.speakerTitleGroup}>
            <View style={[styles.speakerAvatar, avatarStyle, selected ? selectedAvatarStyle : null]}>
              <Text style={[styles.speakerAvatarText, selected ? accentStyle : titleStyle]}>
                {voice.label.charAt(0)}
              </Text>
            </View>
            <Text style={[styles.speakerName, titleStyle]}>{voice.label}</Text>
          </View>
          {selected ? (
            <View style={styles.speakerCheckActive}>
              <CheckGlyph color="#002113" size={11} />
            </View>
          ) : (
            <View style={styles.speakerRadioIdle} />
          )}
        </View>
        <Text numberOfLines={1} style={[styles.speakerDesc, subStyle]}>
          {voice.description}
        </Text>
        <View style={styles.speakerFooter}>
          <Text style={[styles.speakerMeta, selected ? accentStyle : subStyle]}>
            {selected ? '● ACTIVE' : voice.downloaded ? 'LOCAL READY' : 'DOWNLOAD ON TAP'}
          </Text>
        </View>
      </Pressable>
    );
  }
);

interface AnimatedBarProps {
  percent: number;
  trackStyle: object;
  fillStyle: object;
}

const AnimatedProgressBar = memo(({ percent, trackStyle, fillStyle }: AnimatedBarProps) => {
  const barSV = useSharedValue(0);

  useEffect(() => {
    barSV.value = withTiming(Math.max(0, Math.min(100, percent || 0)), { duration: 150 });
  }, [barSV, percent]);

  const animStyle = useAnimatedStyle(
    () => ({
      width: `${Math.round(barSV.value)}%`,
    }),
    []
  );

  return (
    <View style={[styles.progressTrack, trackStyle]}>
      <Reanimated.View style={[styles.progressFill, fillStyle, animStyle]} />
    </View>
  );
});

interface SpeechModelRowProps {
  model: SpeechModelOption;
  isSelected: boolean;
  isActiveBackend: boolean;
  errorText: string | null;
  cardStyle: object;
  selectedCardStyle: object;
  pillStyle: object;
  titleStyle: object;
  subStyle: object;
  accentStyle: object;
  errorBtnStyle: object;
  errorTextStyle: object;
  retryBtnStyle: object;
  progressTrackStyle: object;
  progressFillStyle: object;
  onSelect: (modelId: SpeechModelId) => void;
  onDownload: (modelId: SpeechModelId, voiceId: string) => void;
  onCancel: (modelId: SpeechModelId) => void;
  onConfirmDelete: (modelId: SpeechModelId, label: string, bytes: number) => void;
}

const SpeechModelRow = memo(
  ({
    model,
    isSelected,
    isActiveBackend,
    errorText,
    cardStyle,
    selectedCardStyle,
    pillStyle,
    titleStyle,
    subStyle,
    accentStyle,
    errorBtnStyle,
    errorTextStyle,
    retryBtnStyle,
    progressTrackStyle,
    progressFillStyle,
    onSelect,
    onDownload,
    onCancel,
    onConfirmDelete,
  }: SpeechModelRowProps) => {
    const sizeBytes =
      model.installed && model.installedBytes > 0 ? model.installedBytes : model.estimatedBytes;
    const sizeLabel = formatMegabytes(sizeBytes);
    const langTag =
      model.supportsHindi && model.supportsEnglish
        ? 'HI + EN'
        : model.supportsHindi
        ? 'HINDI'
        : 'ENGLISH';
    const srLabel =
      model.sampleRate === 22_050 ? '22 kHz' : `${Math.round(model.sampleRate / 1000)} kHz`;

    const handleUse = useCallback(() => {
      onSelect(model.id);
    }, [model.id, onSelect]);

    const handleDownload = useCallback(() => {
      onDownload(model.id, model.defaultVoiceId);
    }, [model.defaultVoiceId, model.id, onDownload]);

    const handleCancel = useCallback(() => {
      onCancel(model.id);
    }, [model.id, onCancel]);

    const handleDelete = useCallback(() => {
      onConfirmDelete(model.id, model.label, sizeBytes);
    }, [model.id, model.label, onConfirmDelete, sizeBytes]);

    return (
      <View
        style={[
          styles.studioTelemetryCard,
          cardStyle,
          isSelected || isActiveBackend ? selectedCardStyle : null,
        ]}>
        {model.downloading ? (
          <View style={styles.bannerDownloadCol}>
            <View style={styles.bannerTopRow}>
              <View style={styles.bannerLeftCol}>
                <Text numberOfLines={1} style={[styles.studioCardTitle, titleStyle]}>
                  {model.label}
                </Text>
                <Text style={[styles.bannerSubMono, subStyle]}>
                  Downloading · {model.percent}% · ~{sizeLabel} MB
                </Text>
              </View>
              <Pressable
                onPress={handleCancel}
                accessibilityRole="button"
                accessibilityLabel={`Cancel ${model.label} download`}
                style={[styles.studioOutlineBtn, errorBtnStyle]}>
                <Text style={[styles.studioOutlineBtnText, errorTextStyle]}>Cancel</Text>
              </Pressable>
            </View>
            <AnimatedProgressBar
              percent={model.percent}
              trackStyle={progressTrackStyle}
              fillStyle={progressFillStyle}
            />
          </View>
        ) : (
          <View style={styles.bannerTopRow}>
            <Pressable
              onPress={model.installed ? handleUse : undefined}
              disabled={!model.installed}
              style={styles.bannerLeftCol}>
              <View style={styles.bannerTitleRow}>
                {isSelected || isActiveBackend ? <View style={styles.dotEmerald} /> : null}
                <Text numberOfLines={1} style={[styles.studioCardTitle, titleStyle]}>
                  {model.label}
                </Text>
                <View style={[styles.modelLangPill, pillStyle]}>
                  <Text style={[styles.modelLangPillText, accentStyle]}>{langTag}</Text>
                </View>
              </View>
              <Text numberOfLines={2} style={[styles.bannerSub, subStyle]}>
                {errorText || `${model.subtitle} · ${srLabel} · ${sizeLabel} MB`}
              </Text>
            </Pressable>
            <View style={styles.bannerActions}>
              {model.installed ? (
                <>
                  <Pressable
                    onPress={handleUse}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    style={[styles.studioOutlineBtn, pillStyle]}>
                    <Text style={[styles.studioOutlineBtnText, isSelected ? accentStyle : titleStyle]}>
                      {isSelected ? 'Selected' : isActiveBackend ? 'Auto Active' : 'Use'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={handleDelete}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${model.label}`}
                    style={[styles.studioOutlineBtn, pillStyle]}>
                    <Text style={[styles.studioOutlineBtnText, errorTextStyle]}>Remove</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  onPress={handleDownload}
                  accessibilityRole="button"
                  accessibilityLabel={`Download ${model.label}`}
                  style={[styles.bannerCtaBtn, retryBtnStyle]}>
                  <Text style={styles.bannerCtaText}>{errorText ? 'Retry' : 'Download'}</Text>
                </Pressable>
              )}
            </View>
          </View>
        )}
      </View>
    );
  }
);

interface RouteOptionRowProps {
  item: RouteOptionSpec;
  selected: boolean;
  enabled: boolean;
  rowStyle: object;
  selectedRowStyle: object;
  titleStyle: object;
  subStyle: object;
  tagStyle: object;
  selectedTagStyle: object;
  accentStyle: object;
  onSelect: (route: LiveOutputRoute) => void;
}

const RouteOptionRow = memo(
  ({
    item,
    selected,
    enabled,
    rowStyle,
    selectedRowStyle,
    titleStyle,
    subStyle,
    tagStyle,
    selectedTagStyle,
    accentStyle,
    onSelect,
  }: RouteOptionRowProps) => {
    const handlePress = useCallback(() => {
      if (enabled) {
        onSelect(item.id);
      }
    }, [enabled, item.id, onSelect]);

    return (
      <Pressable
        onPress={handlePress}
        disabled={!enabled}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${enabled ? item.subtitle : 'Not currently connected'}`}
        accessibilityState={{ selected, disabled: !enabled }}
        style={[
          styles.routeRow,
          rowStyle,
          selected ? selectedRowStyle : null,
          !enabled ? styles.routeRowDisabled : null,
        ]}>
        <View style={styles.routeRowLeft}>
          <View style={[styles.radioOuter, selected ? styles.radioOuterActive : null]}>
            {selected ? <View style={styles.radioInner} /> : null}
          </View>
          <View style={styles.routeTextCol}>
            <View style={styles.routeTitleRow}>
              <Text style={[styles.routeTitle, titleStyle]}>{item.title}</Text>
              {item.id === 'auto' ? (
                <View style={styles.recommendedBadge}>
                  <Text style={[styles.recommendedBadgeText, accentStyle]}>RECOMMENDED</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.routeSubtitle, subStyle]}>
              {enabled ? item.subtitle : 'Not currently connected'}
            </Text>
          </View>
        </View>
        <View style={[styles.routeTagPill, tagStyle, selected ? selectedTagStyle : null]}>
          <Text style={[styles.routeTagText, selected ? accentStyle : subStyle]}>
            {enabled ? item.aecTag : 'OFFLINE'}
          </Text>
        </View>
      </Pressable>
    );
  }
);

function formatMegabytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0';
  return (bytes / (1024 * 1024)).toFixed(1);
}

function getRouteLabel(route: LiveOutputRoute, preferred: LiveOutputRoute): string {
  if (preferred === 'auto') {
    if (route === 'bluetooth') return 'Auto (BT)';
    if (route === 'wired') return 'Auto (Headset)';
    if (route === 'earpiece') return 'Auto (Ear)';
    return 'Speaker';
  }
  switch (route) {
    case 'bluetooth':
      return 'BT Audio';
    case 'wired':
      return 'Headset';
    case 'earpiece':
      return 'Earpiece';
    default:
      return 'Speaker';
  }
}

function getStateTitle(state: LiveTalkSliceState): string {
  if (state.isStarting) return 'Initializing Audio Pipeline...';
  if (state.isMuted) return 'Microphone Muted';
  switch (state.sessionState) {
    case 'LISTENING':
      return state.vadSpeechActive ? 'Listening to You...' : 'Listening';
    case 'THINKING':
      return 'Thinking...';
    case 'SPEAKING':
      return 'Speaking';
    case 'INTERRUPTED':
      return 'Interrupted';
    default:
      return 'Ready for Voice';
  }
}

export const LiveTalkModal: React.FC<LiveTalkModalProps> = memo(
  ({
    liveTalk,
    modelName,
    micLevelSV,
    speakerLevelSV,
    availableRoutes = ['speaker', 'earpiece'],
    onClose,
    onMinimize,
    onToggleMute,
    onInterrupt,
    onCommitTurn,
    onCycleRoute,
    onSelectRoute,
    onRetry,
    onDownloadPhonon,
    onCancelPhononDownload,
    onDeletePhonon,
    onDownloadSpeechModel,
    onCancelSpeechModelDownload,
    onDeleteSpeechModel,
    onSelectTtsEngine,
    onSelectVoice,
    onSelectLanguage,
  }) => {
    const { mode, colors } = useTheme();
    const insets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const isTablet = (width || Dimensions.get('window').width) >= 768;
    const isDark = mode === 'dark';

    const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
    const pulseSV = useSharedValue(1);
    const wavePhaseSV = useSharedValue(0);

    const [isCaptionsEnabled, setIsCaptionsEnabled] = useState(true);
    const [isVoiceStudioOpen, setIsVoiceStudioOpen] = useState(false);
    const [isRouteSheetOpen, setIsRouteSheetOpen] = useState(false);

    const isListening = liveTalk.sessionState === 'LISTENING';
    const isThinking = liveTalk.sessionState === 'THINKING';
    const isSpeaking = liveTalk.sessionState === 'SPEAKING';
    const isMuted = liveTalk.isMuted;

    useEffect(() => {
      if (!liveTalk.isVisible) {
        pulseSV.value = 1;
        wavePhaseSV.value = 0;
        setIsVoiceStudioOpen(false);
        setIsRouteSheetOpen(false);
        return;
      }
      if ((isListening && !isMuted) || isSpeaking) {
        wavePhaseSV.value = withRepeat(
          withTiming(Math.PI * 2, { duration: 1500, easing: Easing.linear }),
          -1,
          false
        );
      } else {
        wavePhaseSV.value = 0;
      }

      if (isThinking) {
        pulseSV.value = withRepeat(
          withSequence(
            withTiming(1.12, { duration: 540, easing: Easing.inOut(Easing.ease) }),
            withTiming(0.95, { duration: 540, easing: Easing.inOut(Easing.ease) })
          ),
          -1,
          true
        );
      } else if (isSpeaking) {
        pulseSV.value = withRepeat(
          withSequence(
            withTiming(1.08, { duration: 680, easing: Easing.inOut(Easing.ease) }),
            withTiming(0.98, { duration: 680, easing: Easing.inOut(Easing.ease) })
          ),
          -1,
          true
        );
      } else if (isListening && !isMuted) {
        pulseSV.value = withRepeat(
          withSequence(
            withTiming(1.05, { duration: 1150, easing: Easing.inOut(Easing.ease) }),
            withTiming(1.0, { duration: 1150, easing: Easing.inOut(Easing.ease) })
          ),
          -1,
          true
        );
      } else {
        pulseSV.value = withTiming(1.0, { duration: 220 });
      }
    }, [isListening, isMuted, isSpeaking, isThinking, liveTalk.isVisible, pulseSV, wavePhaseSV]);

    const outerHaloStyle = useAnimatedStyle(() => {
      const level = isSpeaking
        ? speakerLevelSV.value
        : isListening && !isMuted
        ? micLevelSV.value
        : 0;
      const scaleTarget = pulseSV.value + Math.min(0.45, level * 0.52);
      const opacityTarget = isMuted
        ? 0.08
        : Math.min(0.55, 0.14 + level * 0.38 + (isThinking ? 0.14 : 0));
      return {
        transform: [{ scale: scaleTarget }],
        opacity: opacityTarget,
      };
    }, [isListening, isMuted, isSpeaking, isThinking]);

    const midHaloStyle = useAnimatedStyle(() => {
      const level = isSpeaking
        ? speakerLevelSV.value
        : isListening && !isMuted
        ? micLevelSV.value
        : 0;
      const scaleTarget = (pulseSV.value + 0.02) + Math.min(0.32, level * 0.34);
      const opacityTarget = isMuted ? 0.12 : Math.min(0.65, 0.22 + level * 0.42);
      return {
        transform: [{ scale: scaleTarget }],
        opacity: opacityTarget,
      };
    }, [isListening, isMuted, isSpeaking]);

    const coreOrbAnimStyle = useAnimatedStyle(() => {
      const level = isSpeaking
        ? speakerLevelSV.value
        : isListening && !isMuted
        ? micLevelSV.value
        : 0;
      const scaleTarget = isMuted ? 0.94 : 1 + Math.min(0.15, level * 0.18);
      return {
        transform: [{ scale: scaleTarget }],
      };
    }, [isListening, isMuted, isSpeaking]);

    const bottomAuroraAnimStyle = useAnimatedStyle(() => {
      const level = isSpeaking
        ? speakerLevelSV.value
        : isListening && !isMuted
        ? micLevelSV.value
        : 0;
      const opacity = isMuted
        ? 0.18
        : isThinking
        ? 0.58
        : Math.min(0.95, 0.34 + level * 0.72);
      const scaleY = isMuted ? 0.8 : 0.9 + Math.min(0.48, level * 0.65);
      return {
        opacity,
        transform: [{ scaleY }],
      };
    }, [isListening, isMuted, isSpeaking, isThinking]);

    const dynamicStyles = useMemo(() => {
      const orbSize = isTablet ? 204 : 168;
      const midHaloSize = isTablet ? 256 : 212;
      const outerHaloSize = isTablet ? 316 : 262;
      const innerOrbSize = isTablet ? 172 : 142;
      const contentMaxWidth = isTablet ? 720 : 520;
      const sheetMaxWidth = isTablet ? 600 : 500;
      const topCircleSize = isTablet ? 44 : 38;
      const dockCircleSize = isTablet ? 62 : 56;

      const bgCanvas = isDark ? '#090A0F' : colors.background;
      const surfaceCard = isDark ? '#121318' : '#FFFFFF';
      const surfaceSheet = isDark ? '#14161E' : '#FFFFFF';
      const topCircleBg = isDark ? 'rgba(24, 26, 34, 0.9)' : '#FFFFFF';
      const userBubbleBg = isDark ? '#1A1C24' : '#FFFFFF';
      const userLiveBubbleBg = isDark ? '#141B1E' : '#F2FBF8';
      const borderSubtle = isDark ? '#262A38' : colors.border;
      const borderSheetGlow = isDark ? 'rgba(60, 221, 199, 0.28)' : colors.border;
      const liveEmerald = isDark ? '#4EDEA3' : colors.primary;
      const liveTeal = isDark ? '#3CDDC7' : colors.primary;

      const orbBorderColor = isMuted
        ? colors.error
        : isSpeaking
        ? '#3CDDC7'
        : isThinking
        ? '#F59E0B'
        : '#10B981';

      const haloOuterBg = isMuted
        ? 'rgba(255, 69, 58, 0.14)'
        : isSpeaking
        ? 'rgba(60, 221, 199, 0.20)'
        : isThinking
        ? 'rgba(245, 158, 11, 0.18)'
        : 'rgba(16, 185, 129, 0.18)';

      const haloMidBg = isMuted
        ? 'rgba(255, 69, 58, 0.20)'
        : isSpeaking
        ? 'rgba(60, 221, 199, 0.28)'
        : isThinking
        ? 'rgba(245, 158, 11, 0.25)'
        : 'rgba(16, 185, 129, 0.26)';

      return StyleSheet.create({
        rootBackground: {
          backgroundColor: bgCanvas,
          paddingTop: Math.max(insets.top + 8, 16),
        },
        dockPaddingBottom: {
          paddingBottom: Math.max(insets.bottom + 14, 22),
        },
        contentShell: {
          maxWidth: contentMaxWidth,
        },
        sheetShell: {
          maxWidth: sheetMaxWidth,
          paddingBottom: Math.max(insets.bottom + 16, 22),
        },
        sheetContainer: {
          backgroundColor: surfaceSheet,
          borderColor: borderSheetGlow,
        },
        sheetScrim: {
          backgroundColor: isDark ? 'rgba(9, 10, 15, 0.78)' : 'rgba(15, 23, 42, 0.45)',
        },
        topCircleBtn: {
          width: topCircleSize,
          height: topCircleSize,
          borderRadius: topCircleSize / 2,
          backgroundColor: topCircleBg,
          borderColor: borderSubtle,
        },
        topCircleBtnActive: {
          backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(16, 163, 127, 0.12)',
          borderColor: isDark ? 'rgba(78, 222, 163, 0.48)' : colors.primary,
        },
        cardSurface: {
          backgroundColor: surfaceCard,
          borderColor: borderSubtle,
        },
        dividerLine: {
          backgroundColor: borderSubtle,
        },
        muteSlashColor: {
          backgroundColor: colors.error,
        },
        elevatedPill: {
          backgroundColor: isDark ? '#1A1C24' : colors.card,
          borderColor: borderSubtle,
        },
        userSettledBubble: {
          backgroundColor: userBubbleBg,
          borderColor: borderSubtle,
        },
        userLiveBubble: {
          backgroundColor: userLiveBubbleBg,
          borderColor: isDark ? 'rgba(78, 222, 163, 0.48)' : colors.primary,
        },
        assistantEditorial: {
          borderLeftColor: liveTeal,
        },
        primaryText: {
          color: isDark ? '#F8FAFC' : colors.text,
        },
        secondaryText: {
          color: isDark ? '#94A3B8' : colors.secondaryText,
        },
        accentEmeraldText: {
          color: liveEmerald,
        },
        accentTealText: {
          color: liveTeal,
        },
        liveCursorColor: {
          backgroundColor: liveEmerald,
        },
        waveBarColor: {
          backgroundColor: isSpeaking ? liveTeal : liveEmerald,
        },
        statusDotColor: {
          backgroundColor: isMuted
            ? colors.error
            : isThinking
            ? '#F59E0B'
            : isSpeaking
            ? '#3CDDC7'
            : '#10B981',
        },
        errorBox: {
          backgroundColor: isDark ? 'rgba(147, 0, 10, 0.28)' : '#FEF2F2',
          borderColor: colors.error,
        },
        errorText: {
          color: isDark ? '#FFB4AB' : colors.error,
        },
        orbStageSize: {
          width: outerHaloSize,
          height: outerHaloSize,
        },
        orbOuterHalo: {
          width: outerHaloSize,
          height: outerHaloSize,
          borderRadius: outerHaloSize / 2,
          backgroundColor: haloOuterBg,
        },
        orbMidHalo: {
          width: midHaloSize,
          height: midHaloSize,
          borderRadius: midHaloSize / 2,
          backgroundColor: haloMidBg,
        },
        orbCore: {
          width: orbSize,
          height: orbSize,
          borderRadius: orbSize / 2,
          backgroundColor: isDark ? '#11161D' : '#FFFFFF',
          borderColor: orbBorderColor,
        },
        orbInnerCore: {
          width: innerOrbSize,
          height: innerOrbSize,
          borderRadius: innerOrbSize / 2,
          backgroundColor: isDark ? '#0B0F15' : colors.background,
          borderColor: isDark ? 'rgba(60, 221, 199, 0.24)' : colors.border,
        },
        dockCircleBtn: {
          width: dockCircleSize,
          height: dockCircleSize,
          borderRadius: dockCircleSize / 2,
          backgroundColor: isDark ? '#181A22' : '#FFFFFF',
          borderColor: borderSubtle,
        },
        dockMuteActive: {
          backgroundColor: isDark ? 'rgba(255, 69, 58, 0.24)' : '#FEE2E2',
          borderColor: colors.error,
        },
        dockCenterPill: {
          height: dockCircleSize,
          borderRadius: dockCircleSize / 2,
          backgroundColor: isSpeaking || isThinking
            ? isDark
              ? 'rgba(16, 185, 129, 0.22)'
              : 'rgba(16, 163, 127, 0.14)'
            : isDark
            ? 'rgba(16, 185, 129, 0.14)'
            : 'rgba(16, 163, 127, 0.10)',
          borderColor: isDark ? 'rgba(78, 222, 163, 0.45)' : colors.primary,
        },
        dockEndBtn: {
          width: dockCircleSize,
          height: dockCircleSize,
          borderRadius: dockCircleSize / 2,
          backgroundColor: '#DC2626',
          borderColor: '#EF4444',
        },
        retryBtn: {
          backgroundColor: '#10B981',
        },
        progressTrackSurface: {
          backgroundColor: isDark ? '#242735' : colors.border,
        },
        progressFillSurface: {
          backgroundColor: '#10B981',
        },
        segmentTrack: {
          backgroundColor: bgCanvas,
          borderColor: borderSubtle,
        },
        segmentSelected: {
          backgroundColor: isDark ? '#242735' : '#FFFFFF',
          borderColor: isDark ? 'rgba(60, 221, 199, 0.45)' : colors.primary,
        },
        segmentUnselected: {
          backgroundColor: 'transparent',
          borderColor: 'transparent',
        },
        speakerCardBase: {
          backgroundColor: bgCanvas,
          borderColor: borderSubtle,
        },
        speakerCardSelected: {
          backgroundColor: isDark ? '#151B22' : colors.card,
          borderColor: '#10B981',
        },
        speakerAvatarBase: {
          backgroundColor: isDark ? '#242735' : colors.card,
        },
        speakerAvatarSelected: {
          backgroundColor: 'rgba(16, 185, 129, 0.18)',
        },
        routeRowBase: {
          backgroundColor: bgCanvas,
          borderColor: borderSubtle,
        },
        routeRowSelected: {
          backgroundColor: isDark ? '#242735' : colors.card,
          borderColor: isDark ? 'rgba(60, 221, 199, 0.48)' : colors.primary,
        },
      });
    }, [colors, insets.bottom, insets.top, isDark, isMuted, isSpeaking, isTablet, isThinking]);

    const fadeGradientColors = useMemo(
      () =>
        isDark
          ? ['rgba(9, 10, 15, 0.98)', 'rgba(9, 10, 15, 0.65)', 'rgba(9, 10, 15, 0)']
          : ['rgba(248, 249, 250, 0.98)', 'rgba(248, 249, 250, 0.65)', 'rgba(248, 249, 250, 0)'],
      [isDark]
    );

    const auroraColors = useMemo(() => {
      if (isMuted) {
        return ['rgba(255, 69, 58, 0)', 'rgba(255, 69, 58, 0.12)', 'rgba(255, 69, 58, 0.24)'];
      }
      if (isThinking) {
        return ['rgba(245, 158, 11, 0)', 'rgba(245, 158, 11, 0.16)', 'rgba(245, 158, 11, 0.30)'];
      }
      if (isSpeaking) {
        return ['rgba(60, 221, 199, 0)', 'rgba(60, 221, 199, 0.18)', 'rgba(16, 185, 129, 0.32)'];
      }
      return ['rgba(16, 185, 129, 0)', 'rgba(16, 185, 129, 0.16)', 'rgba(60, 221, 199, 0.28)'];
    }, [isMuted, isSpeaking, isThinking]);

    const handleOrbPress = useCallback(() => {
      if (liveTalk.isStarting) return;
      if (isSpeaking || isThinking) {
        onInterrupt();
      } else if (isListening && !isMuted) {
        onCommitTurn();
      }
    }, [isListening, isMuted, isSpeaking, isThinking, liveTalk.isStarting, onCommitTurn, onInterrupt]);

    const handleToggleCaptions = useCallback(() => {
      setIsCaptionsEnabled((prev) => !prev);
    }, []);

    const handleCaptionContentSizeChange = useCallback(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, []);

    useEffect(() => {
      if (
        isCaptionsEnabled &&
        (liveTalk.userTranscript || liveTalk.assistantTranscript || liveTalk.turns.length > 0)
      ) {
        scrollRef.current?.scrollToEnd({ animated: true });
      }
    }, [
      isCaptionsEnabled,
      liveTalk.assistantTranscript,
      liveTalk.turns.length,
      liveTalk.userTranscript,
    ]);

    const handleOpenVoiceStudio = useCallback(() => {
      setIsVoiceStudioOpen(true);
    }, []);

    const handleCloseVoiceStudio = useCallback(() => {
      setIsVoiceStudioOpen(false);
    }, []);

    const handleOpenRouteSheet = useCallback(() => {
      if (onSelectRoute) {
        setIsRouteSheetOpen(true);
      } else {
        onCycleRoute();
      }
    }, [onCycleRoute, onSelectRoute]);

    const handleCloseRouteSheet = useCallback(() => {
      setIsRouteSheetOpen(false);
    }, []);

    const handleChooseRoute = useCallback(
      (route: LiveOutputRoute) => {
        onSelectRoute?.(route);
        setIsRouteSheetOpen(false);
      },
      [onSelectRoute]
    );

    const handleSelectAutoEngine = useCallback(() => {
      onSelectTtsEngine('auto');
    }, [onSelectTtsEngine]);

    const handleSelectDeviceEngine = useCallback(() => {
      onSelectTtsEngine('android_tts');
    }, [onSelectTtsEngine]);

    const handleDownloadModelPress = useCallback(
      (modelId: SpeechModelId, voiceId: string) => {
        if (onDownloadSpeechModel) {
          onDownloadSpeechModel(modelId, voiceId);
        } else if (modelId === 'phonon_31m') {
          onDownloadPhonon('q4');
        }
      },
      [onDownloadPhonon, onDownloadSpeechModel]
    );

    const handleCancelModelPress = useCallback(
      (modelId: SpeechModelId) => {
        if (onCancelSpeechModelDownload) {
          onCancelSpeechModelDownload(modelId);
        } else if (modelId === 'phonon_31m') {
          onCancelPhononDownload();
        }
      },
      [onCancelPhononDownload, onCancelSpeechModelDownload]
    );

    const handleDeleteModelConfirmed = useCallback(
      (modelId: SpeechModelId) => {
        if (onDeleteSpeechModel) {
          onDeleteSpeechModel(modelId);
        } else if (modelId === 'phonon_31m') {
          onDeletePhonon();
        }
      },
      [onDeletePhonon, onDeleteSpeechModel]
    );

    const handleConfirmDeleteModel = useCallback(
      (modelId: SpeechModelId, label: string, bytes: number) => {
        const mb = formatMegabytes(bytes);
        notifyAlert(
          `Remove ${label}?`,
          `This frees ~${mb} MB of on-device storage.`,
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Remove',
              style: 'destructive',
              onPress: () => handleDeleteModelConfirmed(modelId),
            },
          ]
        );
      },
      [handleDeleteModelConfirmed]
    );

    const handleSelectLangAuto = useCallback(() => {
      onSelectLanguage?.('auto');
    }, [onSelectLanguage]);

    const handleSelectLangEn = useCallback(() => {
      onSelectLanguage?.('en');
    }, [onSelectLanguage]);

    const handleSelectLangHi = useCallback(() => {
      onSelectLanguage?.('hi');
    }, [onSelectLanguage]);

    const handleCycleLanguage = useCallback(() => {
      if (!onSelectLanguage) return;
      const next: LiveLanguage =
        liveTalk.language === 'auto' ? 'en' : liveTalk.language === 'en' ? 'hi' : 'auto';
      onSelectLanguage(next);
    }, [liveTalk.language, onSelectLanguage]);

    const allSpeechCatalog = useMemo<SpeechModelOption[]>(() => {
      const phononEntry: SpeechModelOption = {
        id: 'phonon_31m',
        label: 'Phonon-31M Neural (EN)',
        subtitle: 'Ultra-low-latency 24 kHz CPU streaming · 8 personas',
        engineFamily: 'phonon',
        languages: ['en'],
        sampleRate: 24_000,
        estimatedBytes: liveTalk.phononExpectedBytes,
        installedBytes: liveTalk.phononDiskBytes,
        installed: liveTalk.phononInstalled,
        downloading: liveTalk.phononDownloading,
        percent: liveTalk.phononDownload.percent,
        supportsHindi: false,
        supportsEnglish: true,
        defaultVoiceId: 'easton',
        installedVoices: liveTalk.availableVoices.filter((v) => v.downloaded).map((v) => v.id),
        voices: liveTalk.availableVoices.map((v) => ({
          ...v,
          language: 'en',
        })),
      };
      return [...liveTalk.ttsModels, phononEntry];
    }, [
      liveTalk.availableVoices,
      liveTalk.phononDiskBytes,
      liveTalk.phononDownload.percent,
      liveTalk.phononDownloading,
      liveTalk.phononExpectedBytes,
      liveTalk.phononInstalled,
      liveTalk.ttsModels,
    ]);

    const installedNeuralCount = useMemo(
      () => allSpeechCatalog.filter((m) => m.installed).length,
      [allSpeechCatalog]
    );
    const activeDownloadingModel = useMemo(
      () => allSpeechCatalog.find((m) => m.downloading) || null,
      [allSpeechCatalog]
    );
    const activeBackendModel = useMemo(
      () => allSpeechCatalog.find((m) => m.id === liveTalk.ttsBackend) || null,
      [allSpeechCatalog, liveTalk.ttsBackend]
    );
    const inspectedModel = useMemo(() => {
      if (liveTalk.ttsEnginePref !== 'auto' && liveTalk.ttsEnginePref !== 'android_tts') {
        const pinned = allSpeechCatalog.find((m) => m.id === liveTalk.ttsEnginePref);
        if (pinned) return pinned;
      }
      if (activeBackendModel) return activeBackendModel;
      return allSpeechCatalog.find((m) => m.installed) || allSpeechCatalog[0];
    }, [activeBackendModel, allSpeechCatalog, liveTalk.ttsEnginePref]);

    const displayedVoices = useMemo<PhononVoiceOption[]>(() => {
      if (!inspectedModel) return liveTalk.availableVoices;
      return inspectedModel.voices.map((v) => ({
        id: v.id,
        label: v.label,
        description: v.description,
        downloaded: v.downloaded,
      }));
    }, [inspectedModel, liveTalk.availableVoices]);

    const handleCancelActiveBannerDownload = useCallback(() => {
      if (!activeDownloadingModel) return;
      handleCancelModelPress(activeDownloadingModel.id);
    }, [activeDownloadingModel, handleCancelModelPress]);

    const handleSelectSpeechEngine = useCallback(
      (modelId: SpeechModelId) => {
        onSelectTtsEngine(modelId);
      },
      [onSelectTtsEngine]
    );

    const handleSelectVoiceForInspectedModel = useCallback(
      (voiceId: string) => {
        onSelectVoice(voiceId, inspectedModel?.id);
      },
      [inspectedModel?.id, onSelectVoice]
    );

    const handleInterruptBeforeLink = useCallback(() => {
      if (isSpeaking || isThinking) {
        onInterrupt();
      }
    }, [isSpeaking, isThinking, onInterrupt]);

    const handleMinimizePress = onMinimize || onClose;

    const routeText = getRouteLabel(liveTalk.activeRoute, liveTalk.preferredRoute);
    const statusTitle = getStateTitle(liveTalk);
    const isUsingNeural = liveTalk.ttsBackend !== 'android_tts' && activeBackendModel != null;
    const activeVoiceLabel = useMemo(() => {
      const targetVoices = activeBackendModel?.voices || displayedVoices;
      const found = targetVoices.find((v) => v.id === liveTalk.selectedVoiceId);
      return found ? found.label : targetVoices[0]?.label || 'Default';
    }, [activeBackendModel, displayedVoices, liveTalk.selectedVoiceId]);

    const downloadedMbLabel = formatMegabytes(
      activeDownloadingModel?.id === 'phonon_31m'
        ? liveTalk.phononDownload.downloadedBytes
        : activeDownloadingModel
        ? liveTalk.speechDownloads[activeDownloadingModel.id]?.downloadedBytes || 0
        : liveTalk.phononDownload.downloadedBytes
    );
    const totalDownloadMbLabel = formatMegabytes(
      activeDownloadingModel?.id === 'phonon_31m'
        ? liveTalk.phononDownload.totalBytes || liveTalk.phononExpectedBytes
        : activeDownloadingModel
        ? liveTalk.speechDownloads[activeDownloadingModel.id]?.totalBytes ||
          activeDownloadingModel.estimatedBytes
        : liveTalk.phononExpectedBytes
    );

    const hasUserText = liveTalk.userTranscript.trim().length > 0;
    const hasAssistantText = liveTalk.assistantTranscript.trim().length > 0;
    const hasStreamingCaptions = liveTalk.turns.length > 0 || hasUserText || hasAssistantText;
    const showTranscriptStage = isCaptionsEnabled && hasStreamingCaptions;

    const languageBadgeText =
      liveTalk.language === 'hi' ? 'HI' : liveTalk.language === 'en' ? 'EN' : 'AUTO';
    const languageLongLabel =
      liveTalk.language === 'hi'
        ? 'हिन्दी (HI)'
        : liveTalk.language === 'en'
        ? 'English'
        : 'Auto';

    const heroIconColor = isMuted
      ? colors.error
      : isSpeaking
      ? isDark
        ? '#3CDDC7'
        : colors.primary
      : isDark
      ? '#4EDEA3'
      : colors.primary;

    const topButtonIconColor = isDark ? '#E3E1EC' : colors.text;
    const ccIconColor = isCaptionsEnabled
      ? isDark
        ? '#4EDEA3'
        : colors.primary
      : isDark
      ? '#94A3B8'
      : colors.secondaryText;

    return (
      <Modal
        visible={liveTalk.isVisible}
        animationType="slide"
        transparent={false}
        onRequestClose={handleMinimizePress}>
        <View style={[styles.container, dynamicStyles.rootBackground]}>
          {/* Reactive Bottom Audio Edge Glow */}
          <Reanimated.View pointerEvents="none" style={[styles.auroraWrap, bottomAuroraAnimStyle]}>
            <LinearGradient
              colors={auroraColors}
              start={TOP_DOWN_START}
              end={TOP_DOWN_END}
              style={styles.auroraGradient}
            />
          </Reanimated.View>

          <View style={[styles.shell, dynamicStyles.contentShell]}>
            {/* 1. Minimal Top Bar */}
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <View style={styles.liveWordmarkRow}>
                  <LiveIcon
                    size={isTablet ? 20 : 18}
                    color={isDark ? '#4EDEA3' : colors.primary}
                    isAnimated={isListening || isSpeaking}
                  />
                  <Text style={[styles.liveWordmarkText, dynamicStyles.primaryText]}>Live</Text>
                </View>
                <View style={[styles.headerDivider, dynamicStyles.dividerLine]} />
                <Text numberOfLines={1} style={[styles.headerModelName, dynamicStyles.secondaryText]}>
                  {modelName}
                </Text>
              </View>

              <View style={styles.headerRight}>
                <Pressable
                  testID="live-captions-toggle"
                  onPress={handleToggleCaptions}
                  accessibilityRole="button"
                  accessibilityState={{ checked: isCaptionsEnabled }}
                  accessibilityLabel={
                    isCaptionsEnabled ? 'Hide live captions' : 'Show live captions'
                  }
                  style={[
                    styles.topCircleBtn,
                    dynamicStyles.topCircleBtn,
                    isCaptionsEnabled ? dynamicStyles.topCircleBtnActive : null,
                  ]}>
                  <CaptionsGlyph color={ccIconColor} size={isTablet ? 20 : 17} />
                </Pressable>

                <Pressable
                  testID="live-voice-studio-btn"
                  onPress={handleOpenVoiceStudio}
                  accessibilityRole="button"
                  accessibilityLabel="Open Voice and Neural Engine Studio"
                  style={[styles.topCircleBtn, dynamicStyles.topCircleBtn]}>
                  <VoiceStudioGlyph
                    color={isUsingNeural ? (isDark ? '#3CDDC7' : colors.primary) : topButtonIconColor}
                    size={isTablet ? 19 : 16}
                  />
                  <View
                    style={[
                      styles.studioMiniDot,
                      activeDownloadingModel
                        ? styles.dotTeal
                        : isUsingNeural
                        ? styles.dotEmerald
                        : styles.dotAmber,
                    ]}
                  />
                </Pressable>

                <Pressable
                  testID="live-route-btn"
                  onPress={handleOpenRouteSheet}
                  accessibilityRole="button"
                  accessibilityLabel={`Audio output route ${routeText}`}
                  style={[styles.topCircleBtn, dynamicStyles.topCircleBtn]}>
                  <SpeakerGlyph
                    color={isDark ? '#4EDEA3' : colors.primary}
                    size={isTablet ? 19 : 16}
                  />
                </Pressable>

                <Pressable
                  testID="live-minimize-btn"
                  onPress={handleMinimizePress}
                  accessibilityRole="button"
                  accessibilityLabel="Minimize live voice session"
                  style={[styles.topCircleBtn, dynamicStyles.topCircleBtn]}>
                  <ChevronDownIcon color={topButtonIconColor} />
                </Pressable>
              </View>
            </View>

            {/* 2. Conditional Download Strip & Error Banner */}
            {activeDownloadingModel ? (
              <View style={[styles.slimProgressCard, dynamicStyles.cardSurface]}>
                <View style={styles.bannerDownloadCol}>
                  <View style={styles.bannerTopRow}>
                    <View style={styles.bannerLeftMeta}>
                      <View style={styles.dotTeal} />
                      <Text numberOfLines={1} style={[styles.bannerTitle, dynamicStyles.primaryText]}>
                        Downloading {activeDownloadingModel.label} ({activeDownloadingModel.percent}%)
                      </Text>
                    </View>
                    <View style={styles.bannerActions}>
                      <Pressable
                        onPress={handleOpenVoiceStudio}
                        accessibilityRole="button"
                        style={[styles.bannerSmallBtn, dynamicStyles.elevatedPill]}>
                        <Text style={[styles.bannerSmallBtnText, dynamicStyles.accentTealText]}>
                          Details
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={handleCancelActiveBannerDownload}
                        accessibilityRole="button"
                        style={[styles.bannerSmallBtn, dynamicStyles.elevatedPill]}>
                        <Text style={[styles.bannerSmallBtnText, dynamicStyles.errorText]}>
                          Cancel
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                  <Text style={[styles.bannerSubMono, dynamicStyles.secondaryText]}>
                    {downloadedMbLabel} / {totalDownloadMbLabel} MB
                  </Text>
                  <AnimatedProgressBar
                    percent={activeDownloadingModel.percent}
                    trackStyle={dynamicStyles.progressTrackSurface}
                    fillStyle={dynamicStyles.progressFillSurface}
                  />
                </View>
              </View>
            ) : null}

            {liveTalk.error ? (
              <View style={[styles.errorBanner, dynamicStyles.errorBox]}>
                <Text style={[styles.errorBannerText, dynamicStyles.errorText]}>
                  {liveTalk.error}
                </Text>
                {liveTalk.sessionState === 'IDLE' && !liveTalk.isStarting ? (
                  <Pressable
                    onPress={onRetry}
                    accessibilityRole="button"
                    accessibilityLabel="Retry voice session"
                    style={[styles.retryButton, dynamicStyles.retryBtn]}>
                    <Text style={styles.retryButtonText}>Retry</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {/* 3. Adaptive Main Stage */}
            {!showTranscriptStage ? (
              <View testID="live-hero-stage" style={styles.heroStage}>
                <View style={[styles.orbStageContainer, dynamicStyles.orbStageSize]}>
                  <Reanimated.View
                    style={[styles.haloCircle, dynamicStyles.orbOuterHalo, outerHaloStyle]}
                  />
                  <Reanimated.View
                    style={[styles.haloCircle, dynamicStyles.orbMidHalo, midHaloStyle]}
                  />
                  <Pressable
                    testID="live-hero-orb"
                    onPress={handleOrbPress}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isSpeaking || isThinking ? 'Interrupt response' : 'Finish speaking turn'
                    }>
                    <Reanimated.View style={[styles.orbCore, dynamicStyles.orbCore, coreOrbAnimStyle]}>
                      <View style={[styles.orbInnerCore, dynamicStyles.orbInnerCore]}>
                        {liveTalk.isStarting || isThinking ? (
                          <ActivityIndicator
                            size="large"
                            color={isThinking ? '#F59E0B' : '#10B981'}
                          />
                        ) : isMuted ? (
                          <MicIcon size={isTablet ? 40 : 34} color={heroIconColor} />
                        ) : (
                          <View style={styles.heroWaveRow}>
                            {WAVE_BAR_CONFIGS.map((bar) => (
                              <HeroWaveBar
                                key={bar.index}
                                weight={bar.weight}
                                phaseOffset={bar.phaseOffset}
                                maxBarHeight={isTablet ? 64 : 52}
                                barWidth={isTablet ? 8 : 7}
                                isActive={(isListening && !isMuted) || isSpeaking}
                                isSpeaking={isSpeaking}
                                micLevelSV={micLevelSV}
                                speakerLevelSV={speakerLevelSV}
                                wavePhaseSV={wavePhaseSV}
                                barColorStyle={dynamicStyles.waveBarColor}
                              />
                            ))}
                          </View>
                        )}
                      </View>
                    </Reanimated.View>
                  </Pressable>
                </View>

                <Text
                  style={[
                    styles.heroStatusTitle,
                    isTablet ? styles.heroStatusTitleTablet : null,
                    dynamicStyles.primaryText,
                  ]}>
                  {statusTitle}
                </Text>

                <View style={styles.heroMetaRow}>
                  <Text style={[styles.heroTelemetryText, dynamicStyles.secondaryText]}>
                    {liveTalk.aecEnabled ? 'AEC ACTIVE' : 'VOICE CHANNEL'}
                    {liveTalk.vadBackend === 'silero_onnx' ? ' · SILERO VAD' : ' · ADAPTIVE VAD'}
                    {isUsingNeural && activeBackendModel
                      ? ` · ${activeVoiceLabel.toUpperCase()}`
                      : ' · DEVICE TTS'}
                  </Text>
                  {onSelectLanguage ? (
                    <Pressable
                      testID="live-language-pill"
                      onPress={handleCycleLanguage}
                      accessibilityRole="button"
                      accessibilityLabel="Switch conversation language"
                      style={[styles.heroLangPill, dynamicStyles.elevatedPill]}>
                      <Text style={[styles.heroLangPillText, dynamicStyles.accentTealText]}>
                        {languageLongLabel}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <Text style={[styles.heroHintText, dynamicStyles.secondaryText]}>
                  {hasStreamingCaptions && !isCaptionsEnabled
                    ? 'Live captions are hidden · Tap CC above to view'
                    : 'Speak naturally anytime — words appear live as you speak'}
                </Text>
              </View>
            ) : (
              <View testID="live-transcript-stage" style={styles.transcriptStage}>
                {/* Compact Live Status Bar */}
                <View style={styles.compactStatusRow}>
                  <View style={[styles.compactStatusPill, dynamicStyles.elevatedPill]}>
                    <View style={[styles.statusPulseDot, dynamicStyles.statusDotColor]} />
                    <Text style={[styles.compactStatusText, dynamicStyles.primaryText]}>
                      {statusTitle}
                    </Text>
                  </View>

                  <View style={styles.compactMetaActions}>
                    {onSelectLanguage ? (
                      <Pressable
                        testID="live-compact-language-pill"
                        onPress={handleCycleLanguage}
                        accessibilityRole="button"
                        accessibilityLabel="Switch conversation language"
                        style={[styles.compactMetaBadge, dynamicStyles.elevatedPill]}>
                        <Text style={[styles.compactMetaBadgeText, dynamicStyles.accentTealText]}>
                          {languageBadgeText}
                        </Text>
                      </Pressable>
                    ) : null}
                    <View style={[styles.compactMetaBadge, dynamicStyles.elevatedPill]}>
                      <Text style={[styles.compactMetaBadgeText, dynamicStyles.secondaryText]}>
                        {routeText.toUpperCase()}
                      </Text>
                    </View>
                  </View>
                </View>

                <AgentToolActivity mode="live" onBeforeOpenUrl={handleInterruptBeforeLink} />

                {/* Editorial Scrollable Transcript Stream with Top Soft Fade */}
                <View style={styles.transcriptScrollWrap}>
                  <ScrollView
                    ref={scrollRef}
                    style={styles.captionScroll}
                    contentContainerStyle={styles.captionScrollContent}
                    onContentSizeChange={handleCaptionContentSizeChange}
                    showsVerticalScrollIndicator={false}>
                    {liveTalk.turns.map((turn) => (
                      <CaptionItem
                        key={turn.id}
                        turn={turn}
                        isTablet={isTablet}
                        userBgStyle={dynamicStyles.userSettledBubble}
                        assistantSurfaceStyle={dynamicStyles.assistantEditorial}
                        textStyle={dynamicStyles.primaryText}
                        metaTextStyle={dynamicStyles.secondaryText}
                        accentTextStyle={dynamicStyles.accentTealText}
                      />
                    ))}

                    {hasUserText ? (
                      <View
                        testID="live-user-streaming-card"
                        style={[
                          styles.userBubble,
                          liveTalk.userTranscriptIsFinal
                            ? dynamicStyles.userSettledBubble
                            : dynamicStyles.userLiveBubble,
                        ]}>
                        <View style={styles.liveKickerRow}>
                          {!liveTalk.userTranscriptIsFinal ? (
                            <View style={styles.dotEmerald} />
                          ) : null}
                          <Text
                            style={[
                              styles.transcriptKicker,
                              liveTalk.userTranscriptIsFinal
                                ? dynamicStyles.secondaryText
                                : dynamicStyles.accentEmeraldText,
                            ]}>
                            {liveTalk.userTranscriptIsFinal ? 'YOU' : 'YOU · SPEAKING LIVE'}
                          </Text>
                        </View>
                        <View style={styles.liveTextInlineRow}>
                          <Text
                            style={[
                              styles.transcriptBody,
                              isTablet ? styles.transcriptBodyTablet : null,
                              dynamicStyles.primaryText,
                            ]}>
                            {liveTalk.userTranscript}
                            {liveTalk.userTranscriptIsFinal ? '' : ' '}
                          </Text>
                          <BlinkingCursor
                            active={!liveTalk.userTranscriptIsFinal}
                            cursorColorStyle={dynamicStyles.liveCursorColor}
                          />
                        </View>
                      </View>
                    ) : null}

                    {isThinking && !hasAssistantText ? (
                      <View
                        testID="live-assistant-thinking-card"
                        style={[styles.assistantEditorialBlock, dynamicStyles.assistantEditorial]}>
                        <View style={styles.liveKickerRow}>
                          <ActivityIndicator size="small" color="#F59E0B" />
                          <Text style={[styles.transcriptKicker, styles.thinkingKickerText]}>
                            AOTG · THINKING
                          </Text>
                        </View>
                      </View>
                    ) : null}

                    {hasAssistantText ? (
                      <View
                        testID="live-assistant-streaming-card"
                        style={[styles.assistantEditorialBlock, dynamicStyles.assistantEditorial]}>
                        <View style={styles.liveKickerRow}>
                          {isSpeaking ? <View style={styles.dotTeal} /> : null}
                          <Text style={[styles.transcriptKicker, dynamicStyles.accentTealText]}>
                            {isSpeaking ? 'AOTG · SPEAKING' : 'AOTG'}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.transcriptBody,
                            isTablet ? styles.transcriptBodyTablet : null,
                            dynamicStyles.primaryText,
                          ]}>
                          <InlineText text={liveTalk.assistantTranscript} />
                        </Text>
                      </View>
                    ) : null}
                  </ScrollView>

                  <LinearGradient
                    colors={fadeGradientColors}
                    start={TOP_DOWN_START}
                    end={TOP_DOWN_END}
                    pointerEvents="none"
                    style={styles.topFadeMask}
                  />
                </View>
              </View>
            )}

            {/* 4. Gemini Live Balanced 3-Button Control Dock */}
            <View style={[styles.dockWrapper, dynamicStyles.dockPaddingBottom]}>
              <Pressable
                testID="live-mute-btn"
                onPress={onToggleMute}
                accessibilityRole="button"
                accessibilityState={{ selected: isMuted }}
                accessibilityLabel={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                style={[
                  styles.dockCircleBtn,
                  dynamicStyles.dockCircleBtn,
                  isMuted ? dynamicStyles.dockMuteActive : null,
                ]}>
                <MicIcon
                  size={isTablet ? 24 : 21}
                  color={isMuted ? colors.error : isDark ? '#F8FAFC' : colors.text}
                />
                {isMuted ? <View style={[styles.muteSlash, dynamicStyles.muteSlashColor]} /> : null}
              </Pressable>

              <Pressable
                testID="live-primary-action-btn"
                onPress={handleOrbPress}
                disabled={liveTalk.isStarting}
                accessibilityRole="button"
                accessibilityLabel={
                  isSpeaking || isThinking ? 'Interrupt reply' : 'Finish speaking turn'
                }
                style={[
                  styles.dockCenterPill,
                  dynamicStyles.dockCenterPill,
                  liveTalk.isStarting ? styles.controlBtnDisabled : null,
                ]}>
                {isSpeaking || isThinking ? (
                  <StopIcon size={14} radius={3} color={isDark ? '#4EDEA3' : colors.primary} />
                ) : (
                  <CheckGlyph color={isDark ? '#4EDEA3' : colors.primary} size={16} />
                )}
                <Text style={[styles.dockCenterPillText, dynamicStyles.accentEmeraldText]}>
                  {isSpeaking || isThinking ? 'Interrupt' : 'Finish Turn'}
                </Text>
              </Pressable>

              <Pressable
                testID="live-end-btn"
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close live voice talk"
                style={[styles.dockCircleBtn, dynamicStyles.dockEndBtn]}>
                <CloseIcon size={isTablet ? 20 : 18} color="#FFFFFF" />
              </Pressable>
            </View>
          </View>
        </View>

        {/* Sub-Modal 1: Voice & Neural Engine Studio Sheet */}
        <Modal
          visible={liveTalk.isVisible && isVoiceStudioOpen}
          animationType="slide"
          transparent={true}
          onRequestClose={handleCloseVoiceStudio}>
          <View style={[styles.sheetOverlay, dynamicStyles.sheetScrim]}>
            <Pressable style={styles.sheetScrimSpacer} onPress={handleCloseVoiceStudio} />
            <View style={[styles.sheetPanel, dynamicStyles.sheetContainer, dynamicStyles.sheetShell]}>
              <View style={styles.sheetHandleWrap}>
                <View style={styles.sheetHandle} />
              </View>

              <View style={styles.sheetHeader}>
                <View style={styles.sheetHeaderLeft}>
                  <View style={styles.sheetTitleRow}>
                    <View style={styles.dotTeal} />
                    <Text style={[styles.sheetTitle, dynamicStyles.primaryText]}>
                      Voice & Neural Engine
                    </Text>
                  </View>
                  <Text style={[styles.sheetSubtitle, dynamicStyles.secondaryText]}>
                    ON-DEVICE MULTILINGUAL SPEECH STUDIO
                  </Text>
                </View>

                <View style={styles.sheetHeaderRight}>
                  <View style={[styles.storageBadge, dynamicStyles.elevatedPill]}>
                    <Text style={[styles.storageBadgeText, dynamicStyles.accentTealText]}>
                      {installedNeuralCount}/{allSpeechCatalog.length} READY
                    </Text>
                  </View>
                  <Pressable
                    onPress={handleCloseVoiceStudio}
                    accessibilityRole="button"
                    accessibilityLabel="Close Voice Studio"
                    style={[styles.sheetCloseBtn, dynamicStyles.cardSurface]}>
                    <CloseIcon size={14} color={isDark ? '#E3E1EC' : colors.text} />
                  </Pressable>
                </View>
              </View>

              <ScrollView
                style={styles.sheetScroll}
                contentContainerStyle={styles.sheetScrollContent}
                showsVerticalScrollIndicator={false}>
                {onSelectLanguage ? (
                  <>
                    <Text style={[styles.personaSectionTitle, dynamicStyles.secondaryText]}>
                      CONVERSATION LANGUAGE
                    </Text>
                    <View style={[styles.engineSegmentTrack, dynamicStyles.segmentTrack]}>
                      <Pressable
                        onPress={handleSelectLangAuto}
                        accessibilityRole="button"
                        accessibilityLabel="Auto detect language"
                        style={[
                          styles.engineSegmentBtn,
                          liveTalk.language === 'auto'
                            ? dynamicStyles.segmentSelected
                            : dynamicStyles.segmentUnselected,
                        ]}>
                        <Text
                          style={[
                            styles.engineSegmentText,
                            liveTalk.language === 'auto'
                              ? dynamicStyles.primaryText
                              : dynamicStyles.secondaryText,
                          ]}>
                          Auto
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={handleSelectLangEn}
                        accessibilityRole="button"
                        accessibilityLabel="Select English"
                        style={[
                          styles.engineSegmentBtn,
                          liveTalk.language === 'en'
                            ? dynamicStyles.segmentSelected
                            : dynamicStyles.segmentUnselected,
                        ]}>
                        <Text
                          style={[
                            styles.engineSegmentText,
                            liveTalk.language === 'en'
                              ? dynamicStyles.primaryText
                              : dynamicStyles.secondaryText,
                          ]}>
                          English
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={handleSelectLangHi}
                        accessibilityRole="button"
                        accessibilityLabel="Select Hindi"
                        style={[
                          styles.engineSegmentBtn,
                          liveTalk.language === 'hi'
                            ? dynamicStyles.segmentSelected
                            : dynamicStyles.segmentUnselected,
                        ]}>
                        <Text
                          style={[
                            styles.engineSegmentText,
                            liveTalk.language === 'hi'
                              ? dynamicStyles.primaryText
                              : dynamicStyles.secondaryText,
                          ]}>
                          हिन्दी (Hindi)
                        </Text>
                      </Pressable>
                    </View>
                  </>
                ) : null}

                {/* Routing Mode Strip */}
                <Text style={[styles.personaSectionTitle, dynamicStyles.secondaryText]}>
                  SPEECH ROUTING MODE
                </Text>
                <View style={[styles.engineSegmentTrack, dynamicStyles.segmentTrack]}>
                  <Pressable
                    onPress={handleSelectAutoEngine}
                    accessibilityRole="button"
                    accessibilityLabel="Select Auto Smart Bilingual Speech Routing"
                    style={[
                      styles.engineSegmentBtn,
                      liveTalk.ttsEnginePref !== 'android_tts'
                        ? dynamicStyles.segmentSelected
                        : dynamicStyles.segmentUnselected,
                    ]}>
                    <Text
                      style={[
                        styles.engineSegmentText,
                        liveTalk.ttsEnginePref !== 'android_tts'
                          ? dynamicStyles.primaryText
                          : dynamicStyles.secondaryText,
                      ]}>
                      {liveTalk.ttsEnginePref === 'auto'
                        ? 'Auto Bilingual'
                        : inspectedModel?.label.split(' ')[0] || 'Neural Active'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={handleSelectDeviceEngine}
                    accessibilityRole="button"
                    accessibilityLabel="Select Android Device TTS"
                    style={[
                      styles.engineSegmentBtn,
                      liveTalk.ttsEnginePref === 'android_tts'
                        ? dynamicStyles.segmentSelected
                        : dynamicStyles.segmentUnselected,
                    ]}>
                    <Text
                      style={[
                        styles.engineSegmentText,
                        liveTalk.ttsEnginePref === 'android_tts'
                          ? dynamicStyles.primaryText
                          : dynamicStyles.secondaryText,
                      ]}>
                      Android Device TTS
                    </Text>
                  </Pressable>
                </View>

                {/* Downloadable & Selectable Neural Speech Models */}
                <View style={styles.personaSectionHeader}>
                  <Text style={[styles.personaSectionTitle, dynamicStyles.secondaryText]}>
                    NEURAL SPEECH MODELS (DOWNLOAD & SELECT)
                  </Text>
                  <View style={[styles.presetCountBadge, dynamicStyles.elevatedPill]}>
                    <Text style={[styles.presetCountText, dynamicStyles.secondaryText]}>
                      {allSpeechCatalog.length} MODELS
                    </Text>
                  </View>
                </View>

                {allSpeechCatalog.map((model) => {
                  const errMsg =
                    model.id === 'phonon_31m'
                      ? liveTalk.phononDownload.status === 'error'
                        ? liveTalk.phononDownload.error
                        : null
                      : liveTalk.speechDownloads[model.id]?.status === 'error'
                      ? liveTalk.speechDownloads[model.id]?.error || null
                      : null;
                  return (
                    <SpeechModelRow
                      key={model.id}
                      model={model}
                      isSelected={liveTalk.ttsEnginePref === model.id}
                      isActiveBackend={
                        liveTalk.ttsEnginePref === 'auto' && liveTalk.ttsBackend === model.id
                      }
                      errorText={errMsg}
                      cardStyle={dynamicStyles.cardSurface}
                      selectedCardStyle={dynamicStyles.speakerCardSelected}
                      pillStyle={dynamicStyles.elevatedPill}
                      titleStyle={dynamicStyles.primaryText}
                      subStyle={dynamicStyles.secondaryText}
                      accentStyle={dynamicStyles.accentEmeraldText}
                      errorBtnStyle={dynamicStyles.errorBox}
                      errorTextStyle={dynamicStyles.errorText}
                      retryBtnStyle={dynamicStyles.retryBtn}
                      progressTrackStyle={dynamicStyles.progressTrackSurface}
                      progressFillStyle={dynamicStyles.progressFillSurface}
                      onSelect={handleSelectSpeechEngine}
                      onDownload={handleDownloadModelPress}
                      onCancel={handleCancelModelPress}
                      onConfirmDelete={handleConfirmDeleteModel}
                    />
                  );
                })}

                {/* Speaker Persona Grid */}
                <View style={styles.personaSectionHeader}>
                  <Text style={[styles.personaSectionTitle, dynamicStyles.secondaryText]}>
                    {inspectedModel
                      ? `VOICES · ${inspectedModel.label.toUpperCase()}`
                      : 'ACTIVE ACOUSTIC PERSONA'}
                  </Text>
                  <View style={[styles.presetCountBadge, dynamicStyles.elevatedPill]}>
                    <Text style={[styles.presetCountText, dynamicStyles.secondaryText]}>
                      {displayedVoices.length} PRESETS
                    </Text>
                  </View>
                </View>

                <View style={styles.speakerGrid}>
                  {displayedVoices.map((voice) => (
                    <SpeakerCard
                      key={`${inspectedModel?.id || 'default'}_${voice.id}`}
                      voice={voice}
                      selected={liveTalk.selectedVoiceId === voice.id}
                      isTablet={isTablet}
                      cardStyle={dynamicStyles.speakerCardBase}
                      selectedCardStyle={dynamicStyles.speakerCardSelected}
                      avatarStyle={dynamicStyles.speakerAvatarBase}
                      selectedAvatarStyle={dynamicStyles.speakerAvatarSelected}
                      titleStyle={dynamicStyles.primaryText}
                      subStyle={dynamicStyles.secondaryText}
                      accentStyle={dynamicStyles.accentEmeraldText}
                      onSelect={handleSelectVoiceForInspectedModel}
                    />
                  ))}
                </View>
              </ScrollView>

              <View style={styles.sheetFooter}>
                <Pressable
                  onPress={handleCloseVoiceStudio}
                  accessibilityRole="button"
                  style={[styles.sheetPrimaryCta, dynamicStyles.retryBtn]}>
                  <Text style={styles.sheetPrimaryCtaText}>Done</Text>
                </Pressable>
              </View>
            </View>
          </View>
          <FrostedToastOverlay active={liveTalk.isVisible && isVoiceStudioOpen} />
        </Modal>

        {/* Sub-Modal 2: Audio Output Route Picker Sheet */}
        <Modal
          visible={liveTalk.isVisible && isRouteSheetOpen}
          animationType="slide"
          transparent={true}
          onRequestClose={handleCloseRouteSheet}>
          <View style={[styles.sheetOverlay, dynamicStyles.sheetScrim]}>
            <Pressable style={styles.sheetScrimSpacer} onPress={handleCloseRouteSheet} />
            <View style={[styles.sheetPanel, dynamicStyles.sheetContainer, dynamicStyles.sheetShell]}>
              <View style={styles.sheetHandleWrap}>
                <View style={styles.sheetHandle} />
              </View>

              <View style={styles.sheetHeader}>
                <View style={styles.sheetHeaderLeft}>
                  <View style={styles.sheetTitleRow}>
                    <SpeakerGlyph color={isDark ? '#3CDDC7' : colors.primary} size={17} />
                    <Text style={[styles.sheetTitle, dynamicStyles.primaryText]}>
                      Audio Output Route
                    </Text>
                  </View>
                  <Text style={[styles.sheetSubtitle, dynamicStyles.secondaryText]}>
                    HARDWARE ACOUSTIC ECHO CANCELLATION
                  </Text>
                </View>
                <Pressable
                  onPress={handleCloseRouteSheet}
                  accessibilityRole="button"
                  accessibilityLabel="Close Audio Route Picker"
                  style={[styles.sheetCloseBtn, dynamicStyles.cardSurface]}>
                  <CloseIcon size={14} color={isDark ? '#E3E1EC' : colors.text} />
                </Pressable>
              </View>

              <View style={[styles.aecBanner, dynamicStyles.cardSurface]}>
                <View style={styles.bannerLeftMeta}>
                  <View style={styles.dotEmerald} />
                  <Text style={[styles.aecBannerText, dynamicStyles.primaryText]}>
                    {liveTalk.aecEnabled
                      ? 'Hardware AEC + Silero VAD Locked'
                      : 'VoiceCommunication Stream Active'}
                  </Text>
                </View>
                <View style={[styles.storageBadge, dynamicStyles.elevatedPill]}>
                  <Text style={[styles.storageBadgeText, dynamicStyles.accentTealText]}>
                    LOW DRIFT
                  </Text>
                </View>
              </View>

              <View style={styles.routeList}>
                {ROUTE_OPTIONS.map((item) => {
                  const isAvailable =
                    item.id === 'auto' ||
                    item.id === 'speaker' ||
                    item.id === 'earpiece' ||
                    availableRoutes.includes(item.id);
                  const isSelected = liveTalk.preferredRoute === item.id;
                  return (
                    <RouteOptionRow
                      key={item.id}
                      item={item}
                      selected={isSelected}
                      enabled={isAvailable}
                      rowStyle={dynamicStyles.routeRowBase}
                      selectedRowStyle={dynamicStyles.routeRowSelected}
                      titleStyle={dynamicStyles.primaryText}
                      subStyle={dynamicStyles.secondaryText}
                      tagStyle={dynamicStyles.elevatedPill}
                      selectedTagStyle={dynamicStyles.segmentSelected}
                      accentStyle={dynamicStyles.accentTealText}
                      onSelect={handleChooseRoute}
                    />
                  );
                })}
              </View>

              <View style={styles.sheetFooter}>
                <Pressable
                  onPress={handleCloseRouteSheet}
                  accessibilityRole="button"
                  style={[styles.sheetSecondaryCta, dynamicStyles.elevatedPill]}>
                  <Text style={[styles.sheetSecondaryCtaText, dynamicStyles.primaryText]}>Done</Text>
                </Pressable>
              </View>
            </View>
          </View>
          <FrostedToastOverlay active={liveTalk.isVisible && isRouteSheetOpen} />
        </Modal>
        <FrostedToastOverlay active={liveTalk.isVisible} />
      </Modal>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
  },
  auroraWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 210,
  },
  auroraGradient: {
    flex: 1,
  },
  shell: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    marginBottom: 6,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    marginRight: 10,
  },
  liveWordmarkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveWordmarkText: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  headerDivider: {
    width: 1,
    height: 14,
  },
  headerModelName: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  topCircleBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  studioMiniDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dotEmerald: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  dotTeal: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#3CDDC7',
  },
  dotAmber: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#F59E0B',
  },
  slimProgressCard: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 8,
  },
  bannerDownloadCol: {
    gap: 7,
  },
  bannerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  bannerLeftCol: {
    flex: 1,
    gap: 2,
  },
  bannerLeftMeta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bannerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  bannerTitle: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  bannerSub: {
    fontSize: 11,
    lineHeight: 15,
  },
  bannerSubMono: {
    fontSize: 11,
    fontWeight: '500',
  },
  bannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bannerSmallBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bannerSmallBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  bannerCtaBtn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  bannerCtaText: {
    color: '#002113',
    fontSize: 12,
    fontWeight: '700',
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 8,
    gap: 10,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
  retryButton: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
  },
  retryButtonText: {
    color: '#002113',
    fontWeight: '700',
    fontSize: 12,
  },
  heroStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingBottom: 16,
  },
  orbStageContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
  },
  haloCircle: {
    position: 'absolute',
  },
  orbCore: {
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbInnerCore: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroWaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  heroWaveBar: {
    minHeight: 8,
  },
  heroStatusTitle: {
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.2,
    textAlign: 'center',
  },
  heroStatusTitleTablet: {
    fontSize: 26,
  },
  heroMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  heroTelemetryText: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.7,
    textAlign: 'center',
  },
  heroLangPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  heroLangPillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  heroHintText: {
    marginTop: 14,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 320,
    opacity: 0.85,
  },
  transcriptStage: {
    flex: 1,
    width: '100%',
    minHeight: 0,
  },
  compactStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    gap: 8,
  },
  compactStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  statusPulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  compactStatusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  compactMetaActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  compactMetaBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  compactMetaBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  transcriptScrollWrap: {
    flex: 1,
    position: 'relative',
  },
  captionScroll: {
    flex: 1,
  },
  captionScrollContent: {
    paddingTop: 22,
    paddingBottom: 20,
    gap: 16,
  },
  topFadeMask: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 26,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '86%',
    borderWidth: 1,
    borderRadius: 18,
    borderBottomRightRadius: 6,
    paddingHorizontal: 15,
    paddingVertical: 12,
    gap: 5,
  },
  assistantEditorialBlock: {
    alignSelf: 'stretch',
    borderLeftWidth: 3,
    paddingLeft: 14,
    paddingVertical: 4,
    gap: 5,
  },
  liveKickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  transcriptKicker: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  thinkingKickerText: {
    color: '#F59E0B',
  },
  liveTextInlineRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    flexWrap: 'wrap',
  },
  transcriptBody: {
    fontSize: 17,
    lineHeight: 25,
    fontWeight: '400',
  },
  transcriptBodyTablet: {
    fontSize: 18,
    lineHeight: 27,
  },
  liveCursorBar: {
    width: 2.5,
    height: 20,
    borderRadius: 1.5,
    marginBottom: 2,
  },
  dockWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
    paddingTop: 12,
  },
  dockCircleBtn: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  muteSlash: {
    position: 'absolute',
    width: 28,
    height: 2,
    borderRadius: 1,
    transform: [{ rotate: '-45deg' }],
  },
  dockCenterPill: {
    flex: 1,
    maxWidth: 210,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
  },
  dockCenterPillText: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  controlBtnDisabled: {
    opacity: 0.45,
  },
  sheetOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheetScrimSpacer: {
    flex: 1,
    width: '100%',
  },
  sheetPanel: {
    width: '100%',
    maxHeight: '86%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  sheetHandleWrap: {
    alignItems: 'center',
    marginBottom: 10,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(148, 163, 184, 0.35)',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sheetHeaderLeft: {
    flex: 1,
    gap: 2,
  },
  sheetHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  sheetSubtitle: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.8,
  },
  storageBadge: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  storageBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetScroll: {
    flexGrow: 0,
  },
  sheetScrollContent: {
    gap: 12,
    paddingBottom: 14,
  },
  engineSegmentTrack: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 14,
    padding: 4,
    gap: 4,
  },
  engineSegmentBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  engineSegmentText: {
    fontSize: 12,
    fontWeight: '600',
  },
  studioTelemetryCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    gap: 8,
  },
  studioCardTitle: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  studioOutlineBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  studioOutlineBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  modelLangPill: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  modelLangPillText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  personaSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  personaSectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  presetCountBadge: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  presetCountText: {
    fontSize: 10,
    fontWeight: '600',
  },
  speakerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  speakerCard: {
    width: '48.4%',
    borderWidth: 1,
    borderRadius: 14,
    padding: 11,
    gap: 6,
  },
  speakerCardTablet: {
    width: '23.8%',
  },
  speakerCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  speakerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  speakerAvatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speakerAvatarText: {
    fontSize: 12,
    fontWeight: '800',
  },
  speakerName: {
    fontSize: 14,
    fontWeight: '700',
  },
  speakerDesc: {
    fontSize: 11,
  },
  speakerFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  speakerMeta: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  speakerCheckActive: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
  },
  speakerRadioIdle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: 'rgba(148, 163, 184, 0.35)',
  },
  aecBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  aecBannerText: {
    fontSize: 12,
    fontWeight: '600',
  },
  routeList: {
    gap: 9,
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 12,
    gap: 10,
  },
  routeRowDisabled: {
    opacity: 0.45,
  },
  routeRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    flex: 1,
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: 'rgba(148, 163, 184, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterActive: {
    borderColor: '#3CDDC7',
  },
  radioInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#3CDDC7',
  },
  routeTextCol: {
    flex: 1,
    gap: 2,
  },
  routeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  routeTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  recommendedBadge: {
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    backgroundColor: 'rgba(60, 221, 199, 0.14)',
  },
  recommendedBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  routeSubtitle: {
    fontSize: 11,
  },
  routeTagPill: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  routeTagText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  sheetFooter: {
    marginTop: 14,
  },
  sheetPrimaryCta: {
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  sheetPrimaryCtaText: {
    color: '#002113',
    fontSize: 14,
    fontWeight: '800',
  },
  sheetSecondaryCta: {
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  sheetSecondaryCtaText: {
    fontSize: 14,
    fontWeight: '700',
  },
});

export default LiveTalkModal;
