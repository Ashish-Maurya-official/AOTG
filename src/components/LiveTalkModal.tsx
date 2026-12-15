import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReportResponse from './ReportResponse';
import {
  AppState,
  Dimensions,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import Reanimated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeInDown,
  interpolate,
  SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { notifyAlert } from '../services/appNotificationService';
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
import LiveIcon from '../static/images/SVG/LiveIcon';
import DownloadIcon from '../static/images/SVG/DownloadIcon';
import DeleteIcon from '../static/images/SVG/DeleteIcon';
import ReloadIcon from '../static/images/SVG/ReloadIcon';
import { ChevronDownIcon, CloseIcon, StopIcon } from './SharedIcons';
import AgentToolActivity from './AgentToolActivity';
import GroupedSourcesBar from './GroupedSourcesBar';
import { mergeUniqueSources, splitSourceFooter } from '../agentCore/sourceFooter';
import ColorOsWaveProgressBar from './ColorOsWaveProgressBar';
import MonochromeSegmentedPills, { PillOption } from './MonochromeSegmentedPills';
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
}

const ROUTE_OPTIONS: RouteOptionSpec[] = [
  {
    id: 'auto',
    title: 'Auto',
    subtitle: 'Best available output',
  },
  {
    id: 'speaker',
    title: 'Phone Speaker',
    subtitle: 'Device loudspeaker',
  },
  {
    id: 'earpiece',
    title: 'Earpiece',
    subtitle: 'Private ear speaker',
  },
  {
    id: 'wired',
    title: 'Wired Headset',
    subtitle: 'Wired headphones',
  },
  {
    id: 'bluetooth',
    title: 'Bluetooth Audio',
    subtitle: 'Wireless earbuds & headset',
  },
];

const LANGUAGE_PILL_OPTIONS: Array<PillOption<LiveLanguage>> = [
  { key: 'auto', label: 'Auto' },
  { key: 'en', label: 'English' },
  { key: 'hi', label: 'हिन्दी' },
];

type EngineModeKey = 'auto' | 'android_tts';

const ENGINE_PILL_OPTIONS: Array<PillOption<EngineModeKey>> = [
  { key: 'auto', label: 'Auto' },
  { key: 'android_tts', label: 'System' },
];

const GLASS_SHEEN_START = { x: 0.5, y: 0 };
const GLASS_SHEEN_END = { x: 0.5, y: 1 };
const DARK_GLASS_SHEEN = ['rgba(255, 255, 255, 0.10)', 'rgba(255, 255, 255, 0)'];
const LIGHT_GLASS_SHEEN = ['rgba(255, 255, 255, 0.92)', 'rgba(255, 255, 255, 0)'];

const PRESS_SPRING = { damping: 16, stiffness: 320, mass: 0.7 };
const SHEET_SPRING = { damping: 22, stiffness: 250, mass: 0.85 };

const TURN_ENTERING =
  typeof FadeInDown?.duration === 'function' ? FadeInDown.duration(220) : undefined;
const BANNER_ENTERING =
  typeof FadeIn?.duration === 'function' ? FadeIn.duration(180) : undefined;

const HERO_WAVE_BAR_CONFIGS = [
  { index: 0, weight: 0.36, phaseOffset: 0.0 },
  { index: 1, weight: 0.54, phaseOffset: 0.55 },
  { index: 2, weight: 0.74, phaseOffset: 1.1 },
  { index: 3, weight: 0.90, phaseOffset: 1.65 },
  { index: 4, weight: 1.00, phaseOffset: 2.2 },
  { index: 5, weight: 0.90, phaseOffset: 2.75 },
  { index: 6, weight: 0.74, phaseOffset: 3.3 },
  { index: 7, weight: 0.54, phaseOffset: 3.85 },
  { index: 8, weight: 0.36, phaseOffset: 4.4 },
] as const;

const MINI_WAVE_BAR_CONFIGS = [
  { index: 0, weight: 0.55, phaseOffset: 0.0 },
  { index: 1, weight: 1.00, phaseOffset: 0.85 },
  { index: 2, weight: 0.85, phaseOffset: 1.7 },
  { index: 3, weight: 0.62, phaseOffset: 2.55 },
] as const;

const MicrophoneGlyph = memo(({ color, size = 22 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect
      x={9}
      y={3}
      width={6}
      height={11}
      rx={3}
      stroke={color}
      strokeWidth={2}
    />
    <Path
      d="M5 10.5a7 7 0 0014 0M12 17.5V21M9 21h6"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const MicOffGlyph = memo(({ color, size = 22 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M9 9.5v1.5a3 3 0 005.12 2.12M15 9.3V6a3 3 0 00-5.67-1.36"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M17.2 15.8A7 7 0 015 10.5M19 10.5a6.97 6.97 0 01-.55 2.72M12 17.5V21M9 21h6"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M3.5 3.5l17 17"
      stroke={color}
      strokeWidth={2.2}
      strokeLinecap="round"
    />
  </Svg>
));

const PhoneEndGlyph = memo(({ color, size = 22 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M3.2 13.7c4.9-3.9 12.7-3.9 17.6 0l.9.9a1.8 1.8 0 01.1 2.5l-1.5 1.5a1.6 1.6 0 01-2.1.1l-2.3-1.7a1.5 1.5 0 01-.6-1.2v-1.2a13.4 13.4 0 00-6.6 0v1.2c0 .5-.2.9-.6 1.2l-2.3 1.7a1.6 1.6 0 01-2.1-.1l-1.5-1.5a1.8 1.8 0 01.1-2.5l1.1-.9z"
      fill={color}
    />
  </Svg>
));

const AutoRouteGlyph = memo(({ color, size = 18 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const SpeakerGlyph = memo(({ color, size = 18 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M15.5 8.5a5 5 0 010 7m2.8-9.8a9 9 0 010 12.6M5.6 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.6l4.7-4.7c.6-.6 1.7-.2 1.7.7v14c0 .9-1.1 1.3-1.7.7L5.6 15z"
      stroke={color}
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const EarpieceGlyph = memo(({ color, size = 18 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M6.5 8.5A5.5 5.5 0 0117.5 8.5c0 2.6-1.5 3.8-2.5 5.1-.7.9-.8 2.1-1.3 3.2a2.6 2.6 0 01-4.8-.2"
      stroke={color}
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M9.8 8.8a2.3 2.3 0 014.4 0c0 1.2-1 1.8-1.4 2.8"
      stroke={color}
      strokeWidth={1.9}
      strokeLinecap="round"
    />
  </Svg>
));

const HeadsetGlyph = memo(({ color, size = 18 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4 14v-2a8 8 0 0116 0v2"
      stroke={color}
      strokeWidth={1.9}
      strokeLinecap="round"
    />
    <Rect x={3} y={13} width={4} height={6.5} rx={2} stroke={color} strokeWidth={1.9} />
    <Rect x={17} y={13} width={4} height={6.5} rx={2} stroke={color} strokeWidth={1.9} />
  </Svg>
));

const BluetoothGlyph = memo(({ color, size = 18 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9"
      stroke={color}
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const RouteDeviceGlyph = memo(
  ({ route, color, size = 18 }: { route: LiveOutputRoute; color: string; size?: number }) => {
    switch (route) {
      case 'auto':
        return <AutoRouteGlyph color={color} size={size} />;
      case 'bluetooth':
        return <BluetoothGlyph color={color} size={size} />;
      case 'wired':
        return <HeadsetGlyph color={color} size={size} />;
      case 'earpiece':
        return <EarpieceGlyph color={color} size={size} />;
      default:
        return <SpeakerGlyph color={color} size={size} />;
    }
  }
);

const GlobeGlyph = memo(({ color, size = 14 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={1.9} />
    <Path
      d="M3.5 12h17M12 3a13.5 13.5 0 010 18M12 3a13.5 13.5 0 000 18"
      stroke={color}
      strokeWidth={1.7}
      strokeLinecap="round"
    />
  </Svg>
));

const CaptionsGlyph = memo(({ color, size = 17 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect
      x={2.5}
      y={4.5}
      width={19}
      height={15}
      rx={3.5}
      stroke={color}
      strokeWidth={1.9}
    />
    <Path
      d="M10.5 10.1a2.3 2.3 0 00-3.3.3 2.5 2.5 0 000 3.2 2.3 2.3 0 003.3.3M17.5 10.1a2.3 2.3 0 00-3.3.3 2.5 2.5 0 000 3.2 2.3 2.3 0 003.3.3"
      stroke={color}
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const VoiceStudioGlyph = memo(({ color, size = 16 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4 10v4M8 6.5v11M12 3.5v17M16 7v10M20 10v4"
      stroke={color}
      strokeWidth={2.1}
      strokeLinecap="round"
    />
  </Svg>
));

const CheckGlyph = memo(({ color, size = 14 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M5 13l4.2 4.2L19 7"
      stroke={color}
      strokeWidth={2.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

interface ScalePressableProps {
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  pressableStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
  hitSlop?: number;
  testID?: string;
  accessibilityRole?: 'button';
  accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean };
  accessibilityLabel?: string;
  children: React.ReactNode;
}

const ScalePressable = memo(
  ({
    onPress,
    disabled,
    style,
    pressableStyle,
    scaleTo = 0.94,
    hitSlop,
    testID,
    accessibilityRole,
    accessibilityState,
    accessibilityLabel,
    children,
  }: ScalePressableProps) => {
    const scaleSV = useSharedValue(1);

    const handlePressIn = useCallback(() => {
      if (disabled) return;
      scaleSV.value = withSpring(scaleTo, PRESS_SPRING);
    }, [disabled, scaleSV, scaleTo]);

    const handlePressOut = useCallback(() => {
      scaleSV.value = withSpring(1, PRESS_SPRING);
    }, [scaleSV]);

    const scaleAnimStyle = useAnimatedStyle(
      () => ({
        transform: [{ scale: scaleSV.value }],
      }),
      []
    );

    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={disabled}
        hitSlop={hitSlop}
        accessibilityRole={accessibilityRole}
        accessibilityState={accessibilityState}
        accessibilityLabel={accessibilityLabel}
        style={pressableStyle}>
        <Reanimated.View style={[style, scaleAnimStyle]}>{children}</Reanimated.View>
      </Pressable>
    );
  }
);

interface HeroWaveBarProps {
  index: number;
  weight: number;
  phaseOffset: number;
  maxBarHeight: number;
  barWidth: number;
  isLiveWave: boolean;
  isThinkingWave: boolean;
  isSpeaking: boolean;
  micLevelSV: SharedValue<number>;
  speakerLevelSV: SharedValue<number>;
  wavePhaseSV: SharedValue<number>;
  thinkingSweepSV: SharedValue<number>;
  barColorStyle: object;
}

const HeroWaveBar = memo(
  ({
    index,
    weight,
    phaseOffset,
    maxBarHeight,
    barWidth,
    isLiveWave,
    isThinkingWave,
    isSpeaking,
    micLevelSV,
    speakerLevelSV,
    wavePhaseSV,
    thinkingSweepSV,
    barColorStyle,
  }: HeroWaveBarProps) => {
    const animStyle = useAnimatedStyle(() => {
      if (isThinkingWave) {
        const sweepPos = thinkingSweepSV.value * 8;
        const gaussian = Math.exp(-Math.pow((sweepPos - index) / 1.75, 2));
        const ratio = 0.16 + weight * (0.20 + gaussian * 0.62);
        return {
          height: Math.max(8, Math.round(maxBarHeight * ratio)),
          width: barWidth,
          borderRadius: barWidth / 2,
          opacity: 0.42 + gaussian * 0.58,
        };
      }
      const level = isSpeaking ? speakerLevelSV.value : isLiveWave ? micLevelSV.value : 0;
      const harmonic = isLiveWave
        ? (Math.sin(wavePhaseSV.value + phaseOffset) + 1) * 0.5
        : 0.16;
      const ratio = isLiveWave
        ? Math.min(1, 0.16 + weight * (0.22 * harmonic + level * 0.92))
        : 0.18 + 0.16 * weight;
      return {
        height: Math.max(8, Math.round(maxBarHeight * ratio)),
        width: barWidth,
        borderRadius: barWidth / 2,
        opacity: isLiveWave ? 0.78 + Math.min(0.22, level * 0.22) : 0.65,
      };
    }, [barWidth, index, isLiveWave, isSpeaking, isThinkingWave, maxBarHeight, phaseOffset, weight]);

    return <Reanimated.View style={[styles.heroWaveBar, barColorStyle, animStyle]} />;
  }
);

interface MiniWaveBarProps {
  index: number;
  weight: number;
  phaseOffset: number;
  isLiveWave: boolean;
  isThinkingWave: boolean;
  isSpeaking: boolean;
  isMuted: boolean;
  micLevelSV: SharedValue<number>;
  speakerLevelSV: SharedValue<number>;
  wavePhaseSV: SharedValue<number>;
  thinkingSweepSV: SharedValue<number>;
  barColorStyle: object;
}

const MiniWaveBar = memo(
  ({
    index,
    weight,
    phaseOffset,
    isLiveWave,
    isThinkingWave,
    isSpeaking,
    isMuted,
    micLevelSV,
    speakerLevelSV,
    wavePhaseSV,
    thinkingSweepSV,
    barColorStyle,
  }: MiniWaveBarProps) => {
    const animStyle = useAnimatedStyle(() => {
      if (isMuted) {
        return { height: 4, opacity: 0.55 };
      }
      if (isThinkingWave) {
        const sweepPos = thinkingSweepSV.value * 3;
        const pulse = Math.exp(-Math.pow((sweepPos - index) / 1.1, 2));
        return {
          height: Math.round(5 + pulse * 10),
          opacity: 0.45 + pulse * 0.55,
        };
      }
      const level = isSpeaking ? speakerLevelSV.value : isLiveWave ? micLevelSV.value : 0;
      const harmonic = isLiveWave
        ? (Math.sin(wavePhaseSV.value + phaseOffset) + 1) * 0.5
        : 0.2;
      const barH = 4 + Math.round(12 * weight * (0.28 * harmonic + level * 0.85));
      return {
        height: Math.min(16, Math.max(4, barH)),
        opacity: 0.9,
      };
    }, [index, isLiveWave, isMuted, isSpeaking, isThinkingWave, phaseOffset, weight]);

    return <Reanimated.View style={[styles.miniWaveBar, barColorStyle, animStyle]} />;
  }
);

const BlinkingCursor = memo(
  ({ active, cursorColorStyle }: { active: boolean; cursorColorStyle: object }) => {
    const cursorOpacitySV = useSharedValue(1);

    useEffect(() => {
      if (!active) {
        cancelAnimation(cursorOpacitySV);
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
      return () => {
        cancelAnimation(cursorOpacitySV);
      };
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
  isDark: boolean;
  userBgStyle: object;
  assistantSurfaceStyle: object;
  textStyle: object;
  metaTextStyle: object;
  onBeforeOpenUrl?: () => void;
}

const CaptionItem = memo(
  ({
    turn,
    isTablet,
    isDark,
    userBgStyle,
    assistantSurfaceStyle,
    textStyle,
    metaTextStyle,
    onBeforeOpenUrl,
  }: CaptionItemProps) => {
    const sheenColors = isDark ? DARK_GLASS_SHEEN : LIGHT_GLASS_SHEEN;
    const isAssistant = turn.role === 'assistant';
    const [sourcesSheetState, setSourcesSheetState] = useState<{
      visible: boolean;
      citation: number | null;
    }>({ visible: false, citation: null });

    const { bodyText, footerSources } = useMemo(
      () => (isAssistant ? splitSourceFooter(turn.text) : { bodyText: turn.text, footerSources: [] }),
      [isAssistant, turn.text]
    );
    const groupedSources = useMemo(
      () => (isAssistant ? mergeUniqueSources(turn.sources, footerSources) : []),
      [footerSources, isAssistant, turn.sources]
    );

    const handlePressCitation = useCallback((citationNumber: number) => {
      setSourcesSheetState({ visible: true, citation: citationNumber });
    }, []);
    const handleOpenSourcesSheet = useCallback(() => {
      setSourcesSheetState({ visible: true, citation: null });
    }, []);
    const handleCloseSourcesSheet = useCallback(() => {
      setSourcesSheetState((prev) => (prev.visible ? { visible: false, citation: null } : prev));
    }, []);

    if (turn.role === 'user') {
      return (
        <Reanimated.View entering={TURN_ENTERING} style={[styles.userBubble, userBgStyle]}>
          <LinearGradient
            colors={sheenColors}
            start={GLASS_SHEEN_START}
            end={GLASS_SHEEN_END}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
          <Text style={[styles.transcriptKicker, metaTextStyle]}>YOU</Text>
          <Text style={[styles.transcriptBody, isTablet ? styles.transcriptBodyTablet : null, textStyle]}>
            {turn.text}
          </Text>
        </Reanimated.View>
      );
    }

    return (
      <Reanimated.View entering={TURN_ENTERING} style={[styles.assistantEditorialBlock, assistantSurfaceStyle]}>
        <Text style={[styles.transcriptKicker, metaTextStyle]}>
          {turn.wasInterrupted ? 'AOTG · STOPPED' : 'AOTG'}
        </Text>
        <Text style={[styles.transcriptBody, isTablet ? styles.transcriptBodyTablet : null, textStyle]}>
          <InlineText
            text={bodyText}
            sources={groupedSources}
            onPressCitation={handlePressCitation}
          />
        </Text>
        {turn.isFinal && <ReportResponse text={bodyText} />}
        {groupedSources.length > 0 ? (
          <GroupedSourcesBar
            sources={groupedSources}
            highlightedCitationIndex={sourcesSheetState.citation}
            sheetVisible={sourcesSheetState.visible}
            onOpenSheet={handleOpenSourcesSheet}
            onCloseSheet={handleCloseSourcesSheet}
            onBeforeOpenUrl={onBeforeOpenUrl}
          />
        ) : null}
      </Reanimated.View>
    );
  }
);

interface SpeakerCardProps {
  voice: PhononVoiceOption;
  selected: boolean;
  isTablet: boolean;
  cardStyle: object;
  selectedCardStyle: object;
  titleStyle: object;
  subStyle: object;
  solidCircleStyle: object;
  radioIdleStyle: object;
  invertedInk: string;
  onSelect: (voiceId: string) => void;
}

const SpeakerCard = memo(
  ({
    voice,
    selected,
    isTablet,
    cardStyle,
    selectedCardStyle,
    titleStyle,
    subStyle,
    solidCircleStyle,
    radioIdleStyle,
    invertedInk,
    onSelect,
  }: SpeakerCardProps) => {
    const handlePress = useCallback(() => {
      onSelect(voice.id);
    }, [onSelect, voice.id]);

    return (
      <ScalePressable
        onPress={handlePress}
        scaleTo={0.96}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`Voice ${voice.label}, ${voice.description}`}
        pressableStyle={isTablet ? styles.speakerCardWrapTablet : styles.speakerCardWrapPhone}
        style={[
          styles.speakerCard,
          cardStyle,
          selected ? selectedCardStyle : null,
        ]}>
        <View style={styles.speakerCardTop}>
          <Text numberOfLines={1} style={[styles.speakerName, titleStyle]}>
            {voice.label}
          </Text>
          {selected ? (
            <View style={[styles.checkCircleFilled, solidCircleStyle]}>
              <CheckGlyph color={invertedInk} size={11} />
            </View>
          ) : (
            <View style={[styles.checkCircleIdle, radioIdleStyle]} />
          )}
        </View>
        <Text numberOfLines={1} style={[styles.speakerDesc, subStyle]}>
          {voice.description}
        </Text>
      </ScalePressable>
    );
  }
);

interface SpeechModelRowProps {
  model: SpeechModelOption;
  isDark: boolean;
  isSelected: boolean;
  isActiveBackend: boolean;
  errorText: string | null;
  cardStyle: object;
  selectedCardStyle: object;
  pillStyle: object;
  solidCircleStyle: object;
  titleStyle: object;
  subStyle: object;
  accentStyle: object;
  invertedInk: string;
  primaryInk: string;
  errorColor: string;
  errorPillStyle: object;
  errorTextStyle: object;
  onSelect: (modelId: SpeechModelId) => void;
  onDownload: (modelId: SpeechModelId, voiceId: string) => void;
  onCancel: (modelId: SpeechModelId) => void;
  onConfirmDelete: (modelId: SpeechModelId, label: string, bytes: number) => void;
}

const SpeechModelRow = memo(
  ({
    model,
    isDark,
    isSelected,
    isActiveBackend,
    errorText,
    cardStyle,
    selectedCardStyle,
    pillStyle,
    solidCircleStyle,
    titleStyle,
    subStyle,
    accentStyle,
    invertedInk,
    primaryInk,
    errorColor,
    errorPillStyle,
    errorTextStyle,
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
        ? 'HI · EN'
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
          styles.studioModelCard,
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
                <Text numberOfLines={1} style={[styles.bannerSubMono, subStyle]}>
                  Downloading · {model.percent}% · {sizeLabel} MB
                </Text>
              </View>
              <ScalePressable
                onPress={handleCancel}
                accessibilityRole="button"
                accessibilityLabel={`Cancel ${model.label} download`}
                style={[styles.studioOutlineBtn, pillStyle]}>
                <Text style={[styles.studioOutlineBtnText, titleStyle]}>Cancel</Text>
              </ScalePressable>
            </View>
            <ColorOsWaveProgressBar progress={model.percent} active isDark={isDark} />
          </View>
        ) : (
          <View style={styles.bannerTopRow}>
            {model.installed ? (
              <View style={[styles.checkCircleFilled, solidCircleStyle]}>
                <CheckGlyph color={invertedInk} size={11} />
              </View>
            ) : null}
            <Pressable
              onPress={model.installed ? handleUse : undefined}
              disabled={!model.installed}
              style={styles.bannerLeftCol}>
              <View style={styles.bannerTitleRow}>
                <Text numberOfLines={1} style={[styles.studioCardTitle, titleStyle]}>
                  {model.label}
                </Text>
                <View style={[styles.modelLangPill, pillStyle]}>
                  <Text style={[styles.modelLangPillText, subStyle]}>{langTag}</Text>
                </View>
              </View>
              <Text
                numberOfLines={2}
                style={[styles.bannerSub, errorText ? errorTextStyle : subStyle]}>
                {errorText || `${model.subtitle} · ${srLabel} · ${sizeLabel} MB`}
              </Text>
            </Pressable>
            <View style={styles.bannerActions}>
              {model.installed ? (
                <>
                  <ScalePressable
                    onPress={handleUse}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    style={[
                      styles.studioOutlineBtn,
                      pillStyle,
                      isSelected ? selectedCardStyle : null,
                    ]}>
                    <Text style={[styles.studioOutlineBtnText, isSelected ? accentStyle : titleStyle]}>
                      {isSelected ? 'Selected' : isActiveBackend ? 'Active' : 'Use'}
                    </Text>
                  </ScalePressable>
                  <ScalePressable
                    onPress={handleDelete}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${model.label}`}
                    style={[styles.iconActionCircle, errorPillStyle]}>
                    <DeleteIcon size={15} color={errorColor} />
                  </ScalePressable>
                </>
              ) : (
                <ScalePressable
                  onPress={handleDownload}
                  accessibilityRole="button"
                  accessibilityLabel={`Download ${model.label}`}
                  style={[styles.iconActionCircle, pillStyle]}>
                  {errorText ? (
                    <ReloadIcon size={15} color={primaryInk} />
                  ) : (
                    <DownloadIcon size={15} color={primaryInk} />
                  )}
                </ScalePressable>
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
  primaryInk: string;
  mutedInk: string;
  invertedInk: string;
  rowStyle: object;
  selectedRowStyle: object;
  iconWellStyle: object;
  pillStyle: object;
  solidCircleStyle: object;
  radioIdleStyle: object;
  titleStyle: object;
  subStyle: object;
  onSelect: (route: LiveOutputRoute) => void;
}

const RouteOptionRow = memo(
  ({
    item,
    selected,
    enabled,
    primaryInk,
    mutedInk,
    invertedInk,
    rowStyle,
    selectedRowStyle,
    iconWellStyle,
    pillStyle,
    solidCircleStyle,
    radioIdleStyle,
    titleStyle,
    subStyle,
    onSelect,
  }: RouteOptionRowProps) => {
    const handlePress = useCallback(() => {
      if (enabled) {
        onSelect(item.id);
      }
    }, [enabled, item.id, onSelect]);

    return (
      <ScalePressable
        onPress={handlePress}
        disabled={!enabled}
        scaleTo={0.97}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${enabled ? item.subtitle : 'Unavailable'}`}
        accessibilityState={{ selected, disabled: !enabled }}
        style={[
          styles.routeRow,
          rowStyle,
          selected ? selectedRowStyle : null,
          !enabled ? styles.routeRowDisabled : null,
        ]}>
        <View style={styles.routeRowLeft}>
          <View style={[styles.routeIconWell, iconWellStyle]}>
            <RouteDeviceGlyph
              route={item.id}
              color={enabled ? primaryInk : mutedInk}
              size={18}
            />
          </View>
          <View style={styles.routeTextCol}>
            <Text style={[styles.routeTitle, titleStyle]}>{item.title}</Text>
            <Text style={[styles.routeSubtitle, subStyle]}>{item.subtitle}</Text>
          </View>
        </View>
        {!enabled ? (
          <View style={[styles.unavailableBadge, pillStyle]}>
            <Text style={[styles.unavailableText, subStyle]}>Unavailable</Text>
          </View>
        ) : selected ? (
          <View style={[styles.checkCircleFilledLarge, solidCircleStyle]}>
            <CheckGlyph color={invertedInk} size={12} />
          </View>
        ) : (
          <View style={[styles.checkCircleIdleLarge, radioIdleStyle]} />
        )}
      </ScalePressable>
    );
  }
);

interface FrostedBottomSheetProps {
  visible: boolean;
  isDark: boolean;
  isTablet: boolean;
  sheetTestID: string;
  dismissLabel: string;
  scrimStyle: object;
  sheetStyle: object;
  sheetShellStyle: object;
  handleStyle: object;
  headerContent: React.ReactNode;
  onDismiss: () => void;
  children: React.ReactNode;
}

const FrostedBottomSheet = memo(
  ({
    visible,
    isDark,
    isTablet,
    sheetTestID,
    dismissLabel,
    scrimStyle,
    sheetStyle,
    sheetShellStyle,
    handleStyle,
    headerContent,
    onDismiss,
    children,
  }: FrostedBottomSheetProps) => {
    const progressSV = useSharedValue(0);
    const dragYSV = useSharedValue(0);
    const onDismissRef = useRef(onDismiss);
    onDismissRef.current = onDismiss;

    useEffect(() => {
      if (visible) {
        dragYSV.value = 0;
        progressSV.value = 0;
        progressSV.value = withSpring(1, SHEET_SPRING);
      } else {
        cancelAnimation(progressSV);
        cancelAnimation(dragYSV);
        progressSV.value = 0;
        dragYSV.value = 0;
      }
    }, [dragYSV, progressSV, visible]);

    const panResponder = useMemo(
      () =>
        PanResponder.create({
          onMoveShouldSetPanResponder: (_, gesture) =>
            gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
          onPanResponderMove: (_, gesture) => {
            if (gesture.dy > 0) {
              dragYSV.value = gesture.dy;
            }
          },
          onPanResponderRelease: (_, gesture) => {
            if (gesture.dy > 90 || gesture.vy > 0.45) {
              onDismissRef.current();
            } else {
              dragYSV.value = withSpring(0, SHEET_SPRING);
            }
          },
          onPanResponderTerminate: () => {
            dragYSV.value = withSpring(0, SHEET_SPRING);
          },
        }),
      [dragYSV]
    );

    const backdropAnimStyle = useAnimatedStyle(
      () => ({
        opacity: interpolate(progressSV.value, [0, 1], [0, 1]),
      }),
      []
    );

    const sheetAnimStyle = useAnimatedStyle(
      () => ({
        opacity: interpolate(progressSV.value, [0, 1], [0.25, 1]),
        transform: [
          {
            translateY:
              interpolate(progressSV.value, [0, 1], [48, 0]) + dragYSV.value,
          },
          { scale: isTablet ? interpolate(progressSV.value, [0, 1], [0.96, 1]) : 1 },
        ],
      }),
      [isTablet]
    );

    const sheenColors = isDark ? DARK_GLASS_SHEEN : LIGHT_GLASS_SHEEN;

    return (
      <Modal
        visible={visible}
        animationType="none"
        transparent
        onRequestClose={onDismiss}>
        <View style={[styles.sheetOverlay, isTablet ? styles.sheetOverlayTablet : null]}>
          <Reanimated.View style={[styles.sheetBackdrop, scrimStyle, backdropAnimStyle]}>
            <Pressable
              style={styles.sheetBackdropHit}
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel={dismissLabel}
            />
          </Reanimated.View>

          <Reanimated.View
            testID={sheetTestID}
            style={[
              styles.sheetPanel,
              isTablet ? styles.sheetPanelTablet : null,
              sheetStyle,
              sheetShellStyle,
              sheetAnimStyle,
            ]}>
            <LinearGradient
              colors={sheenColors}
              start={GLASS_SHEEN_START}
              end={GLASS_SHEEN_END}
              pointerEvents="none"
              style={styles.sheetTopSheen}
            />
            <View {...panResponder.panHandlers}>
              <View style={styles.sheetHandleWrap}>
                <View style={[styles.sheetHandle, handleStyle]} />
              </View>
              {headerContent}
            </View>
            {children}
          </Reanimated.View>
        </View>
        <FrostedToastOverlay active={visible} />
      </Modal>
    );
  }
);

function formatMegabytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0';
  return (bytes / (1024 * 1024)).toFixed(1);
}

function getRouteLabel(route: LiveOutputRoute, preferred: LiveOutputRoute): string {
  if (preferred === 'auto') {
    if (route === 'bluetooth') return 'Bluetooth';
    if (route === 'wired') return 'Headset';
    if (route === 'earpiece') return 'Earpiece';
    return 'Speaker';
  }
  switch (route) {
    case 'bluetooth':
      return 'Bluetooth';
    case 'wired':
      return 'Headset';
    case 'earpiece':
      return 'Earpiece';
    default:
      return 'Speaker';
  }
}

function getStateTitle(state: LiveTalkSliceState): string {
  if (state.isStarting) return 'Preparing voice';
  if (state.isMuted) return 'Muted';
  switch (state.sessionState) {
    case 'LISTENING':
      return 'Listening';
    case 'THINKING':
      return 'Thinking';
    case 'SPEAKING':
      return 'Speaking';
    default:
      return 'Ready';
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
    const { mode } = useTheme();
    const insets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const isTablet = (width || Dimensions.get('window').width) >= 768;
    const isDark = mode === 'dark';

    const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
    const pulseSV = useSharedValue(1);
    const wavePhaseSV = useSharedValue(0);
    const thinkingSweepSV = useSharedValue(0);
    const sonarSV = useSharedValue(0);

    const [isCaptionsEnabled, setIsCaptionsEnabled] = useState(true);
    const [isVoiceStudioOpen, setIsVoiceStudioOpen] = useState(false);
    const [isRouteSheetOpen, setIsRouteSheetOpen] = useState(false);
    const [isAppActive, setIsAppActive] = useState(
      () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
    );

    useEffect(() => {
      const sub = AppState.addEventListener('change', (nextState) => {
        setIsAppActive(nextState === 'active');
      });
      return () => {
        sub.remove();
      };
    }, []);

    const isListening = liveTalk.sessionState === 'LISTENING';
    const isThinking = liveTalk.sessionState === 'THINKING';
    const isSpeaking = liveTalk.sessionState === 'SPEAKING';
    const isMuted = liveTalk.isMuted;
    const isThinkingWave = liveTalk.isStarting || isThinking;
    const isLiveWave = !isMuted && !isThinkingWave && (isListening || isSpeaking);
    const isSonarActive =
      !isMuted && (isSpeaking || (isListening && liveTalk.vadSpeechActive));

    useEffect(() => {
      if (!liveTalk.isVisible || !isAppActive) {
        cancelAnimation(pulseSV);
        cancelAnimation(wavePhaseSV);
        cancelAnimation(thinkingSweepSV);
        cancelAnimation(sonarSV);
        pulseSV.value = 1;
        wavePhaseSV.value = 0;
        thinkingSweepSV.value = 0;
        sonarSV.value = 0;
        if (!liveTalk.isVisible) {
          setIsVoiceStudioOpen(false);
          setIsRouteSheetOpen(false);
        }
        return;
      }

      if (isLiveWave) {
        wavePhaseSV.value = withRepeat(
          withTiming(Math.PI * 2, { duration: 1350, easing: Easing.linear }),
          -1,
          false
        );
      } else {
        cancelAnimation(wavePhaseSV);
        wavePhaseSV.value = 0;
      }

      if (isThinkingWave) {
        thinkingSweepSV.value = 0;
        thinkingSweepSV.value = withRepeat(
          withTiming(1, { duration: 1050, easing: Easing.inOut(Easing.ease) }),
          -1,
          true
        );
      } else {
        cancelAnimation(thinkingSweepSV);
        thinkingSweepSV.value = 0;
      }

      if (isSonarActive) {
        sonarSV.value = 0;
        sonarSV.value = withRepeat(
          withTiming(1, { duration: 1500, easing: Easing.out(Easing.cubic) }),
          -1,
          false
        );
      } else {
        cancelAnimation(sonarSV);
        sonarSV.value = withTiming(0, { duration: 180 });
      }

      if (isThinkingWave) {
        pulseSV.value = withRepeat(
          withSequence(
            withTiming(1.06, { duration: 600, easing: Easing.inOut(Easing.ease) }),
            withTiming(0.98, { duration: 600, easing: Easing.inOut(Easing.ease) })
          ),
          -1,
          true
        );
      } else if (isSpeaking) {
        pulseSV.value = withRepeat(
          withSequence(
            withTiming(1.05, { duration: 650, easing: Easing.inOut(Easing.ease) }),
            withTiming(0.99, { duration: 650, easing: Easing.inOut(Easing.ease) })
          ),
          -1,
          true
        );
      } else if (isListening && !isMuted) {
        pulseSV.value = withRepeat(
          withSequence(
            withTiming(1.03, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
            withTiming(1.0, { duration: 1200, easing: Easing.inOut(Easing.ease) })
          ),
          -1,
          true
        );
      } else {
        pulseSV.value = withTiming(1.0, { duration: 220 });
      }

      return () => {
        cancelAnimation(pulseSV);
        cancelAnimation(wavePhaseSV);
        cancelAnimation(thinkingSweepSV);
        cancelAnimation(sonarSV);
      };
    }, [
      isListening,
      isLiveWave,
      isMuted,
      isAppActive,
      isSonarActive,
      isSpeaking,
      isThinkingWave,
      liveTalk.isVisible,
      pulseSV,
      sonarSV,
      thinkingSweepSV,
      wavePhaseSV,
    ]);

    const outerHaloStyle = useAnimatedStyle(() => {
      const level = isSpeaking
        ? speakerLevelSV.value
        : isListening && !isMuted
        ? micLevelSV.value
        : 0;
      const scaleTarget = pulseSV.value + Math.min(0.26, level * 0.34);
      const opacityTarget = isMuted
        ? 0.25
        : Math.min(0.95, 0.45 + level * 0.45 + (isThinkingWave ? 0.15 : 0));
      return {
        transform: [{ scale: scaleTarget }],
        opacity: opacityTarget,
      };
    }, [isListening, isMuted, isSpeaking, isThinkingWave]);

    const midHaloStyle = useAnimatedStyle(() => {
      const level = isSpeaking
        ? speakerLevelSV.value
        : isListening && !isMuted
        ? micLevelSV.value
        : 0;
      const scaleTarget = pulseSV.value + Math.min(0.18, level * 0.24);
      const opacityTarget = isMuted ? 0.32 : Math.min(1, 0.58 + level * 0.38);
      return {
        transform: [{ scale: scaleTarget }],
        opacity: opacityTarget,
      };
    }, [isListening, isMuted, isSpeaking]);

    const sonarRingStyle = useAnimatedStyle(
      () => ({
        transform: [{ scale: interpolate(sonarSV.value, [0, 1], [1, 1.24]) }],
        opacity: isSonarActive ? interpolate(sonarSV.value, [0, 0.2, 1], [0.42, 0.36, 0]) : 0,
      }),
      [isSonarActive]
    );

    const coreOrbAnimStyle = useAnimatedStyle(() => {
      const level = isSpeaking
        ? speakerLevelSV.value
        : isListening && !isMuted
        ? micLevelSV.value
        : 0;
      const scaleTarget = isMuted ? 0.96 : 1 + Math.min(0.08, level * 0.12);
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
      const opacity = isMuted ? 0.15 : isThinkingWave ? 0.48 : Math.min(0.85, 0.28 + level * 0.52);
      const scaleY = isMuted ? 0.85 : 0.92 + Math.min(0.32, level * 0.45);
      return {
        opacity,
        transform: [{ scaleY }],
      };
    }, [isListening, isMuted, isSpeaking, isThinkingWave]);

    const primaryInk = isDark ? '#FFFFFF' : '#111111';
    const mutedInk = isDark ? '#A1A1AA' : '#52525B';
    const invertedInk = isDark ? '#090A0D' : '#FFFFFF';
    const semanticRed = isDark ? '#FF453A' : '#FF3B30';
    const glassSheenColors = isDark ? DARK_GLASS_SHEEN : LIGHT_GLASS_SHEEN;

    const dynamicStyles = useMemo(() => {
      const orbSize = isTablet ? 204 : 168;
      const midHaloSize = isTablet ? 256 : 212;
      const outerHaloSize = isTablet ? 316 : 262;
      const innerOrbSize = isTablet ? 174 : 144;
      const contentMaxWidth = isTablet ? 720 : 520;
      const sheetMaxWidth = isTablet ? 580 : 500;
      const topCircleSize = isTablet ? 40 : 36;
      const dockCircleSize = isTablet ? 58 : 52;

      const bgCanvas = isDark ? '#090A0D' : '#F6F6F8';
      const glassCardBg = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.88)';
      const glassPillBg = isDark ? 'rgba(255, 255, 255, 0.075)' : 'rgba(255, 255, 255, 0.84)';
      const glassStrongBg = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(255, 255, 255, 0.96)';
      const glassSheetBg = isDark ? 'rgba(18, 19, 23, 0.96)' : 'rgba(246, 246, 248, 0.97)';
      const glassBorder = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(9, 10, 13, 0.10)';
      const glassActiveBorder = isDark ? 'rgba(255, 255, 255, 0.42)' : 'rgba(9, 10, 13, 0.34)';
      const solidFillBg = isDark ? '#FFFFFF' : '#111111';

      return StyleSheet.create({
        rootBackground: {
          backgroundColor: bgCanvas,
          paddingTop: Math.max(insets.top + 8, 16),
        },
        dockPaddingBottom: {
          paddingBottom: Math.max(insets.bottom + 14, 20),
        },
        contentShell: {
          maxWidth: contentMaxWidth,
        },
        headerCapsule: {
          backgroundColor: glassCardBg,
          borderColor: glassBorder,
        },
        topCircleBtn: {
          width: topCircleSize,
          height: topCircleSize,
          borderRadius: topCircleSize / 2,
          backgroundColor: glassPillBg,
          borderColor: glassBorder,
        },
        topCircleBtnActive: {
          backgroundColor: solidFillBg,
          borderColor: solidFillBg,
        },
        cardSurface: {
          backgroundColor: glassCardBg,
          borderColor: glassBorder,
        },
        pillSurface: {
          backgroundColor: glassPillBg,
          borderColor: glassBorder,
        },
        selectedCardSurface: {
          backgroundColor: glassStrongBg,
          borderColor: glassActiveBorder,
        },
        dividerLine: {
          backgroundColor: glassBorder,
        },
        userSettledBubble: {
          backgroundColor: glassPillBg,
          borderColor: glassBorder,
        },
        userLiveBubble: {
          backgroundColor: glassStrongBg,
          borderColor: glassActiveBorder,
        },
        assistantEditorial: {
          borderLeftColor: primaryInk,
        },
        primaryText: {
          color: primaryInk,
        },
        secondaryText: {
          color: mutedInk,
        },
        invertedText: {
          color: invertedInk,
        },
        solidSurface: {
          backgroundColor: solidFillBg,
        },
        radioIdle: {
          borderColor: isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(9, 10, 13, 0.22)',
        },
        waveBarColor: {
          backgroundColor: isMuted ? semanticRed : primaryInk,
        },
        liveCursorColor: {
          backgroundColor: primaryInk,
        },
        errorBox: {
          backgroundColor: isDark ? 'rgba(255, 69, 58, 0.14)' : 'rgba(255, 59, 48, 0.09)',
          borderColor: isDark ? 'rgba(255, 69, 58, 0.36)' : 'rgba(255, 59, 48, 0.28)',
        },
        errorText: {
          color: semanticRed,
        },
        orbStageSize: {
          width: outerHaloSize,
          height: outerHaloSize,
        },
        orbOuterHalo: {
          width: outerHaloSize,
          height: outerHaloSize,
          borderRadius: outerHaloSize / 2,
          borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(9, 10, 13, 0.07)',
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.015)' : 'rgba(255, 255, 255, 0.35)',
        },
        orbMidHalo: {
          width: midHaloSize,
          height: midHaloSize,
          borderRadius: midHaloSize / 2,
          borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(9, 10, 13, 0.10)',
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.025)' : 'rgba(255, 255, 255, 0.55)',
        },
        sonarRing: {
          width: orbSize,
          height: orbSize,
          borderRadius: orbSize / 2,
          borderColor: isDark ? 'rgba(255, 255, 255, 0.28)' : 'rgba(9, 10, 13, 0.22)',
        },
        orbCore: {
          width: orbSize,
          height: orbSize,
          borderRadius: orbSize / 2,
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.92)',
          borderColor: isMuted
            ? isDark
              ? 'rgba(255, 69, 58, 0.48)'
              : 'rgba(255, 59, 48, 0.42)'
            : isDark
            ? 'rgba(255, 255, 255, 0.24)'
            : 'rgba(9, 10, 13, 0.14)',
        },
        orbInnerCore: {
          width: innerOrbSize,
          height: innerOrbSize,
          borderRadius: innerOrbSize / 2,
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(9, 10, 13, 0.03)',
          borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(9, 10, 13, 0.07)',
        },
        dockCapsule: {
          backgroundColor: glassCardBg,
          borderColor: glassBorder,
        },
        dockCircleBtn: {
          width: dockCircleSize,
          height: dockCircleSize,
          borderRadius: dockCircleSize / 2,
          backgroundColor: glassPillBg,
          borderColor: glassBorder,
        },
        dockMuteActive: {
          backgroundColor: isDark ? 'rgba(255, 69, 58, 0.18)' : 'rgba(255, 59, 48, 0.12)',
          borderColor: isDark ? 'rgba(255, 69, 58, 0.44)' : 'rgba(255, 59, 48, 0.36)',
        },
        dockCenterPill: {
          height: dockCircleSize,
          borderRadius: dockCircleSize / 2,
          backgroundColor: solidFillBg,
          borderColor: solidFillBg,
        },
        dockEndBtn: {
          width: dockCircleSize,
          height: dockCircleSize,
          borderRadius: dockCircleSize / 2,
          backgroundColor: isDark ? 'rgba(255, 69, 58, 0.14)' : 'rgba(255, 59, 48, 0.10)',
          borderColor: isDark ? 'rgba(255, 69, 58, 0.34)' : 'rgba(255, 59, 48, 0.26)',
        },
        sheetScrim: {
          backgroundColor: isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(9, 10, 13, 0.42)',
        },
        sheetShell: {
          maxWidth: sheetMaxWidth,
          paddingBottom: Math.max(insets.bottom + 18, 24),
        },
        sheetContainer: {
          backgroundColor: glassSheetBg,
          borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(9, 10, 13, 0.12)',
        },
        sheetHandlePill: {
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(9, 10, 13, 0.18)',
        },
        routeIconWell: {
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(9, 10, 13, 0.05)',
          borderColor: glassBorder,
        },
        sheetPrimaryCta: {
          backgroundColor: solidFillBg,
          borderColor: solidFillBg,
        },
        sheetOutlineCta: {
          backgroundColor: glassPillBg,
          borderColor: glassBorder,
        },
      });
    }, [insets.bottom, insets.top, invertedInk, isDark, isMuted, isTablet, mutedInk, primaryInk, semanticRed]);

    const fadeGradientColors = useMemo(
      () =>
        isDark
          ? ['rgba(9, 10, 13, 0.98)', 'rgba(9, 10, 13, 0.65)', 'rgba(9, 10, 13, 0)']
          : ['rgba(246, 246, 248, 0.98)', 'rgba(246, 246, 248, 0.65)', 'rgba(246, 246, 248, 0)'],
      [isDark]
    );

    const auroraColors = useMemo(() => {
      if (isMuted) {
        return ['rgba(255, 69, 58, 0)', 'rgba(255, 69, 58, 0.08)', 'rgba(255, 69, 58, 0.16)'];
      }
      if (isDark) {
        return ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.05)', 'rgba(255, 255, 255, 0.10)'];
      }
      return ['rgba(9, 10, 13, 0)', 'rgba(9, 10, 13, 0.03)', 'rgba(9, 10, 13, 0.07)'];
    }, [isDark, isMuted]);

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

    const handleSelectEngineMode = useCallback(
      (engineKey: EngineModeKey) => {
        onSelectTtsEngine(engineKey);
      },
      [onSelectTtsEngine]
    );

    const handleSelectLang = useCallback(
      (lang: LiveLanguage) => {
        onSelectLanguage?.(lang);
      },
      [onSelectLanguage]
    );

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
          `Frees ~${mb} MB of device storage.`,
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

    const handleCycleLanguage = useCallback(() => {
      if (!onSelectLanguage) return;
      const next: LiveLanguage =
        liveTalk.language === 'auto' ? 'en' : liveTalk.language === 'en' ? 'hi' : 'auto';
      onSelectLanguage(next);
    }, [liveTalk.language, onSelectLanguage]);

    const allSpeechCatalog = useMemo<SpeechModelOption[]>(() => {
      const phononEntry: SpeechModelOption = {
        id: 'phonon_31m',
        label: 'Phonon-31M Neural',
        subtitle: 'Streaming English · 8 voices · 24 kHz',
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

    const swipeMinimizePanResponder = useMemo(
      () =>
        PanResponder.create({
          onMoveShouldSetPanResponder: (_evt, gesture) =>
            gesture.dy > 16 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.5,
          onPanResponderRelease: (_evt, gesture) => {
            if (gesture.dy > 70 || gesture.vy > 0.35) {
              handleMinimizePress();
            }
          },
        }),
      [handleMinimizePress]
    );

    const routeText = getRouteLabel(liveTalk.activeRoute, liveTalk.preferredRoute);
    const statusTitle = getStateTitle(liveTalk);
    const isUsingNeural = liveTalk.ttsBackend !== 'android_tts' && activeBackendModel != null;
    const activeVoiceLabel = useMemo(() => {
      if (!isUsingNeural) return 'System Voice';
      const targetVoices = activeBackendModel?.voices || displayedVoices;
      const found = targetVoices.find((v) => v.id === liveTalk.selectedVoiceId);
      return found ? found.label : targetVoices[0]?.label || 'Default';
    }, [activeBackendModel, displayedVoices, isUsingNeural, liveTalk.selectedVoiceId]);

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

    const languageShortLabel =
      liveTalk.language === 'hi' ? 'HI' : liveTalk.language === 'en' ? 'EN' : 'Auto';
    const languageLongLabel =
      liveTalk.language === 'hi' ? 'हिन्दी' : liveTalk.language === 'en' ? 'English' : 'Auto';

    const ccIconColor = isCaptionsEnabled ? invertedInk : mutedInk;
    const activeEngineModeKey: EngineModeKey =
      liveTalk.ttsEnginePref === 'android_tts' ? 'android_tts' : 'auto';

    const voiceSheetHeader = useMemo(
      () => (
        <View style={styles.sheetHeader}>
          <View style={styles.sheetHeaderLeft}>
            <Text style={[styles.sheetTitle, dynamicStyles.primaryText]}>Voices</Text>
            <Text style={[styles.sheetSubtitle, dynamicStyles.secondaryText]}>
              On-Device Speech
            </Text>
          </View>
          <View style={styles.sheetHeaderRight}>
            <View style={[styles.storageBadge, dynamicStyles.pillSurface]}>
              <Text style={[styles.storageBadgeText, dynamicStyles.secondaryText]}>
                {installedNeuralCount}/{allSpeechCatalog.length} Ready
              </Text>
            </View>
            <ScalePressable
              onPress={handleCloseVoiceStudio}
              accessibilityRole="button"
              accessibilityLabel="Close Voice Studio"
              style={[styles.sheetCloseBtn, dynamicStyles.pillSurface]}>
              <CloseIcon size={14} color={primaryInk} />
            </ScalePressable>
          </View>
        </View>
      ),
      [
        allSpeechCatalog.length,
        dynamicStyles.pillSurface,
        dynamicStyles.primaryText,
        dynamicStyles.secondaryText,
        handleCloseVoiceStudio,
        installedNeuralCount,
        primaryInk,
      ]
    );

    const routeSheetHeader = useMemo(
      () => (
        <View style={styles.sheetHeader}>
          <View style={styles.sheetTitleRow}>
            <SpeakerGlyph color={primaryInk} size={20} />
            <Text style={[styles.sheetTitle, dynamicStyles.primaryText]}>Audio Output</Text>
          </View>
          <ScalePressable
            onPress={handleCloseRouteSheet}
            accessibilityRole="button"
            accessibilityLabel="Close Audio Route Picker"
            style={[styles.sheetCloseBtn, dynamicStyles.pillSurface]}>
            <CloseIcon size={14} color={primaryInk} />
          </ScalePressable>
        </View>
      ),
      [dynamicStyles.pillSurface, dynamicStyles.primaryText, handleCloseRouteSheet, primaryInk]
    );

    return (
      <Modal
        visible={liveTalk.isVisible}
        animationType="slide"
        transparent={false}
        onRequestClose={handleMinimizePress}>
        <View
          style={[styles.container, dynamicStyles.rootBackground]}
          {...swipeMinimizePanResponder.panHandlers}>
          {/* Subtle Reactive Monochrome Edge Glow */}
          <Reanimated.View pointerEvents="none" style={[styles.auroraWrap, bottomAuroraAnimStyle]}>
            <LinearGradient
              colors={auroraColors}
              start={GLASS_SHEEN_START}
              end={GLASS_SHEEN_END}
              style={styles.auroraGradient}
            />
          </Reanimated.View>

          <View style={[styles.shell, dynamicStyles.contentShell]}>
            {/* 1. Floating Frosted Glass Header Capsule */}
            <View style={[styles.headerGlassCard, dynamicStyles.headerCapsule]}>
              <LinearGradient
                colors={glassSheenColors}
                start={GLASS_SHEEN_START}
                end={GLASS_SHEEN_END}
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.headerLeft}>
                <View style={styles.liveWordmarkRow}>
                  <LiveIcon
                    size={isTablet ? 19 : 17}
                    color={primaryInk}
                    isAnimated={isLiveWave && liveTalk.isVisible && isAppActive}
                  />
                  <Text style={[styles.liveWordmarkText, dynamicStyles.primaryText]}>Live</Text>
                </View>
                <View style={[styles.headerDivider, dynamicStyles.dividerLine]} />
                <Text numberOfLines={1} style={[styles.headerModelName, dynamicStyles.secondaryText]}>
                  {modelName}
                </Text>
              </View>

              <View style={styles.headerRight}>
                <ScalePressable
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
                  <CaptionsGlyph color={ccIconColor} size={isTablet ? 19 : 17} />
                </ScalePressable>

                <ScalePressable
                  testID="live-voice-studio-btn"
                  onPress={handleOpenVoiceStudio}
                  accessibilityRole="button"
                  accessibilityLabel="Open Voices"
                  style={[styles.topCircleBtn, dynamicStyles.topCircleBtn]}>
                  <VoiceStudioGlyph color={primaryInk} size={isTablet ? 18 : 16} />
                  {activeDownloadingModel ? (
                    <View style={[styles.downloadIndicatorDot, dynamicStyles.solidSurface]} />
                  ) : null}
                </ScalePressable>

                <ScalePressable
                  testID="live-route-btn"
                  onPress={handleOpenRouteSheet}
                  accessibilityRole="button"
                  accessibilityLabel={`Audio output route ${routeText}`}
                  style={[styles.topCircleBtn, dynamicStyles.topCircleBtn]}>
                  <RouteDeviceGlyph
                    route={liveTalk.activeRoute}
                    color={primaryInk}
                    size={isTablet ? 18 : 16}
                  />
                </ScalePressable>

                <ScalePressable
                  testID="live-minimize-btn"
                  onPress={handleMinimizePress}
                  accessibilityRole="button"
                  accessibilityLabel="Minimize live voice session"
                  style={[styles.topCircleBtn, dynamicStyles.topCircleBtn]}>
                  <ChevronDownIcon color={primaryInk} />
                </ScalePressable>
              </View>
            </View>

            {/* 2. Conditional Download Strip & Error Banner */}
            {activeDownloadingModel ? (
              <Reanimated.View
                entering={BANNER_ENTERING}
                style={[styles.slimProgressCard, dynamicStyles.cardSurface]}>
                <LinearGradient
                  colors={glassSheenColors}
                  start={GLASS_SHEEN_START}
                  end={GLASS_SHEEN_END}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                />
                <View style={styles.bannerDownloadCol}>
                  <View style={styles.bannerTopRow}>
                    <View style={styles.bannerLeftCol}>
                      <Text numberOfLines={1} style={[styles.bannerTitle, dynamicStyles.primaryText]}>
                        Downloading {activeDownloadingModel.label} · {activeDownloadingModel.percent}%
                      </Text>
                      <Text style={[styles.bannerSubMono, dynamicStyles.secondaryText]}>
                        {downloadedMbLabel} / {totalDownloadMbLabel} MB
                      </Text>
                    </View>
                    <View style={styles.bannerActions}>
                      <ScalePressable
                        onPress={handleOpenVoiceStudio}
                        accessibilityRole="button"
                        style={[styles.bannerSmallBtn, dynamicStyles.pillSurface]}>
                        <Text style={[styles.bannerSmallBtnText, dynamicStyles.primaryText]}>
                          Details
                        </Text>
                      </ScalePressable>
                      <ScalePressable
                        onPress={handleCancelActiveBannerDownload}
                        accessibilityRole="button"
                        style={[styles.bannerSmallBtn, dynamicStyles.pillSurface]}>
                        <Text style={[styles.bannerSmallBtnText, dynamicStyles.errorText]}>
                          Cancel
                        </Text>
                      </ScalePressable>
                    </View>
                  </View>
                  <ColorOsWaveProgressBar
                    progress={activeDownloadingModel.percent}
                    active={liveTalk.isVisible && isAppActive}
                    isDark={isDark}
                  />
                </View>
              </Reanimated.View>
            ) : null}

            {liveTalk.error ? (
              <Reanimated.View
                entering={BANNER_ENTERING}
                style={[styles.errorBanner, dynamicStyles.errorBox]}>
                <Text style={[styles.errorBannerText, dynamicStyles.errorText]}>
                  {liveTalk.error}
                </Text>
                {liveTalk.sessionState === 'IDLE' && !liveTalk.isStarting ? (
                  <ScalePressable
                    onPress={onRetry}
                    accessibilityRole="button"
                    accessibilityLabel="Retry voice session"
                    style={[styles.retryButton, dynamicStyles.solidSurface]}>
                    <Text style={[styles.retryButtonText, dynamicStyles.invertedText]}>Retry</Text>
                  </ScalePressable>
                ) : null}
              </Reanimated.View>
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
                  <Reanimated.View
                    style={[styles.haloCircle, dynamicStyles.sonarRing, sonarRingStyle]}
                  />
                  <ScalePressable
                    testID="live-hero-orb"
                    onPress={handleOrbPress}
                    scaleTo={0.96}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isSpeaking || isThinking ? 'Interrupt response' : 'Finish speaking turn'
                    }>
                    <Reanimated.View style={[styles.orbCore, dynamicStyles.orbCore, coreOrbAnimStyle]}>
                      <LinearGradient
                        colors={glassSheenColors}
                        start={GLASS_SHEEN_START}
                        end={GLASS_SHEEN_END}
                        pointerEvents="none"
                        style={StyleSheet.absoluteFill}
                      />
                      <View style={[styles.orbInnerCore, dynamicStyles.orbInnerCore]}>
                        {isMuted ? (
                          <MicOffGlyph size={isTablet ? 40 : 34} color={semanticRed} />
                        ) : (
                          <View style={styles.heroWaveRow}>
                            {HERO_WAVE_BAR_CONFIGS.map((bar) => (
                              <HeroWaveBar
                                key={bar.index}
                                index={bar.index}
                                weight={bar.weight}
                                phaseOffset={bar.phaseOffset}
                                maxBarHeight={isTablet ? 64 : 52}
                                barWidth={isTablet ? 6 : 5}
                                isLiveWave={isLiveWave}
                                isThinkingWave={isThinkingWave}
                                isSpeaking={isSpeaking}
                                micLevelSV={micLevelSV}
                                speakerLevelSV={speakerLevelSV}
                                wavePhaseSV={wavePhaseSV}
                                thinkingSweepSV={thinkingSweepSV}
                                barColorStyle={dynamicStyles.waveBarColor}
                              />
                            ))}
                          </View>
                        )}
                      </View>
                    </Reanimated.View>
                  </ScalePressable>
                </View>

                <Text
                  style={[
                    styles.heroStatusTitle,
                    isTablet ? styles.heroStatusTitleTablet : null,
                    dynamicStyles.primaryText,
                  ]}>
                  {statusTitle}
                </Text>

                <View style={styles.heroQuickPillsRow}>
                  <ScalePressable
                    onPress={handleOpenVoiceStudio}
                    scaleTo={0.95}
                    accessibilityRole="button"
                    accessibilityLabel={`Active voice ${activeVoiceLabel}`}
                    style={[styles.heroQuickPill, dynamicStyles.pillSurface]}>
                    <VoiceStudioGlyph color={mutedInk} size={14} />
                    <Text style={[styles.heroQuickPillText, dynamicStyles.primaryText]}>
                      {activeVoiceLabel}
                    </Text>
                  </ScalePressable>

                  {onSelectLanguage ? (
                    <ScalePressable
                      testID="live-language-pill"
                      onPress={handleCycleLanguage}
                      scaleTo={0.95}
                      accessibilityRole="button"
                      accessibilityLabel="Switch conversation language"
                      style={[styles.heroQuickPill, dynamicStyles.pillSurface]}>
                      <GlobeGlyph color={mutedInk} size={14} />
                      <Text style={[styles.heroQuickPillText, dynamicStyles.primaryText]}>
                        {languageLongLabel}
                      </Text>
                    </ScalePressable>
                  ) : null}
                </View>

                {hasStreamingCaptions && !isCaptionsEnabled ? (
                  <ScalePressable
                    onPress={handleToggleCaptions}
                    scaleTo={0.96}
                    accessibilityRole="button"
                    accessibilityLabel="Show hidden captions"
                    style={[styles.captionsHiddenPill, dynamicStyles.pillSurface]}>
                    <CaptionsGlyph color={mutedInk} size={13} />
                    <Text style={[styles.captionsHiddenText, dynamicStyles.secondaryText]}>
                      Captions hidden
                    </Text>
                  </ScalePressable>
                ) : null}
              </View>
            ) : (
              <View testID="live-transcript-stage" style={styles.transcriptStage}>
                {/* Compact Live Status Bar with 4-Bar Realtime Mini-Wave */}
                <View style={styles.compactStatusRow}>
                  <View style={[styles.compactStatusPill, dynamicStyles.pillSurface]}>
                    <View testID="live-mini-wave" style={styles.miniWaveRow}>
                      {MINI_WAVE_BAR_CONFIGS.map((bar) => (
                        <MiniWaveBar
                          key={bar.index}
                          index={bar.index}
                          weight={bar.weight}
                          phaseOffset={bar.phaseOffset}
                          isLiveWave={isLiveWave}
                          isThinkingWave={isThinkingWave}
                          isSpeaking={isSpeaking}
                          isMuted={isMuted}
                          micLevelSV={micLevelSV}
                          speakerLevelSV={speakerLevelSV}
                          wavePhaseSV={wavePhaseSV}
                          thinkingSweepSV={thinkingSweepSV}
                          barColorStyle={dynamicStyles.waveBarColor}
                        />
                      ))}
                    </View>
                    <Text style={[styles.compactStatusText, dynamicStyles.primaryText]}>
                      {statusTitle}
                    </Text>
                  </View>

                  <View style={styles.compactMetaActions}>
                    {onSelectLanguage ? (
                      <ScalePressable
                        testID="live-compact-language-pill"
                        onPress={handleCycleLanguage}
                        scaleTo={0.95}
                        accessibilityRole="button"
                        accessibilityLabel="Switch conversation language"
                        style={[styles.compactMetaBadge, dynamicStyles.pillSurface]}>
                        <GlobeGlyph color={mutedInk} size={13} />
                        <Text style={[styles.compactMetaBadgeText, dynamicStyles.primaryText]}>
                          {languageShortLabel}
                        </Text>
                      </ScalePressable>
                    ) : null}

                    <ScalePressable
                      onPress={handleOpenRouteSheet}
                      scaleTo={0.95}
                      accessibilityRole="button"
                      accessibilityLabel={`Output ${routeText}`}
                      style={[styles.compactMetaBadge, dynamicStyles.pillSurface]}>
                      <RouteDeviceGlyph
                        route={liveTalk.activeRoute}
                        color={mutedInk}
                        size={13}
                      />
                      <Text style={[styles.compactMetaBadgeText, dynamicStyles.primaryText]}>
                        {routeText}
                      </Text>
                    </ScalePressable>
                  </View>
                </View>

                <AgentToolActivity mode="live" onBeforeOpenUrl={handleInterruptBeforeLink} />

                {/* Clean Scrollable Transcript Stream with Top Fade */}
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
                        isDark={isDark}
                        userBgStyle={dynamicStyles.userSettledBubble}
                        assistantSurfaceStyle={dynamicStyles.assistantEditorial}
                        textStyle={dynamicStyles.primaryText}
                        metaTextStyle={dynamicStyles.secondaryText}
                        onBeforeOpenUrl={handleInterruptBeforeLink}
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
                        <LinearGradient
                          colors={glassSheenColors}
                          start={GLASS_SHEEN_START}
                          end={GLASS_SHEEN_END}
                          pointerEvents="none"
                          style={StyleSheet.absoluteFill}
                        />
                        <View style={styles.liveKickerRow}>
                          {!liveTalk.userTranscriptIsFinal ? (
                            <View style={[styles.liveDotSolid, dynamicStyles.solidSurface]} />
                          ) : null}
                          <Text
                            style={[
                              styles.transcriptKicker,
                              liveTalk.userTranscriptIsFinal
                                ? dynamicStyles.secondaryText
                                : dynamicStyles.primaryText,
                            ]}>
                            {liveTalk.userTranscriptIsFinal ? 'YOU' : 'YOU · LIVE'}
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
                            active={!liveTalk.userTranscriptIsFinal && liveTalk.isVisible && isAppActive}
                            cursorColorStyle={dynamicStyles.liveCursorColor}
                          />
                        </View>
                      </View>
                    ) : null}

                    {isThinking && !hasAssistantText ? (
                      <Reanimated.View
                        entering={TURN_ENTERING}
                        testID="live-assistant-thinking-card"
                        style={[styles.assistantEditorialBlock, dynamicStyles.assistantEditorial]}>
                        <View style={styles.liveKickerRow}>
                          <View testID="live-thinking-wave" style={styles.miniWaveRow}>
                            {MINI_WAVE_BAR_CONFIGS.map((bar) => (
                              <MiniWaveBar
                                key={bar.index}
                                index={bar.index}
                                weight={bar.weight}
                                phaseOffset={bar.phaseOffset}
                                isLiveWave={false}
                                isThinkingWave
                                isSpeaking={false}
                                isMuted={false}
                                micLevelSV={micLevelSV}
                                speakerLevelSV={speakerLevelSV}
                                wavePhaseSV={wavePhaseSV}
                                thinkingSweepSV={thinkingSweepSV}
                                barColorStyle={dynamicStyles.waveBarColor}
                              />
                            ))}
                          </View>
                          <Text style={[styles.transcriptKicker, dynamicStyles.secondaryText]}>
                            AOTG · THINKING
                          </Text>
                        </View>
                      </Reanimated.View>
                    ) : null}

                    {hasAssistantText ? (
                      <View
                        testID="live-assistant-streaming-card"
                        style={[styles.assistantEditorialBlock, dynamicStyles.assistantEditorial]}>
                        <View style={styles.liveKickerRow}>
                          <Text style={[styles.transcriptKicker, dynamicStyles.secondaryText]}>
                            {isSpeaking ? 'AOTG · SPEAKING' : 'AOTG'}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.transcriptBody,
                            isTablet ? styles.transcriptBodyTablet : null,
                            dynamicStyles.primaryText,
                          ]}>
                          <InlineText
                            text={splitSourceFooter(liveTalk.assistantTranscript).bodyText}
                          />
                        </Text>
                      </View>
                    ) : null}
                  </ScrollView>

                  <LinearGradient
                    colors={fadeGradientColors}
                    start={GLASS_SHEEN_START}
                    end={GLASS_SHEEN_END}
                    pointerEvents="none"
                    style={styles.topFadeMask}
                  />
                </View>
              </View>
            )}

            {/* 4. Unified Frosted Bottom Voice Control Dock */}
            <View style={[styles.dockOuterWrap, dynamicStyles.dockPaddingBottom]}>
              <View testID="live-dock-capsule" style={[styles.dockGlassCapsule, dynamicStyles.dockCapsule]}>
                <LinearGradient
                  colors={glassSheenColors}
                  start={GLASS_SHEEN_START}
                  end={GLASS_SHEEN_END}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                />

                <ScalePressable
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
                  {isMuted ? (
                    <MicOffGlyph size={isTablet ? 23 : 20} color={semanticRed} />
                  ) : (
                    <MicrophoneGlyph size={isTablet ? 23 : 20} color={primaryInk} />
                  )}
                </ScalePressable>

                <ScalePressable
                  testID="live-primary-action-btn"
                  onPress={handleOrbPress}
                  disabled={liveTalk.isStarting}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isSpeaking || isThinking ? 'Interrupt reply' : 'Finish speaking turn'
                  }
                  pressableStyle={styles.dockCenterPressable}
                  style={[
                    styles.dockCenterPill,
                    dynamicStyles.dockCenterPill,
                    liveTalk.isStarting ? styles.controlBtnDisabled : null,
                  ]}>
                  {isSpeaking || isThinking ? (
                    <StopIcon size={13} radius={3} color={invertedInk} />
                  ) : (
                    <CheckGlyph color={invertedInk} size={16} />
                  )}
                  <Text style={[styles.dockCenterPillText, dynamicStyles.invertedText]}>
                    {isSpeaking || isThinking ? 'Interrupt' : 'Finish Turn'}
                  </Text>
                </ScalePressable>

                <ScalePressable
                  testID="live-end-btn"
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close live voice talk"
                  style={[styles.dockCircleBtn, dynamicStyles.dockEndBtn]}>
                  <PhoneEndGlyph size={isTablet ? 22 : 20} color={semanticRed} />
                </ScalePressable>
              </View>
            </View>
          </View>
        </View>

        {/* Sub-Modal 1: Frosted Voices Sheet */}
        <FrostedBottomSheet
          visible={liveTalk.isVisible && isVoiceStudioOpen}
          isDark={isDark}
          isTablet={isTablet}
          sheetTestID="live-voice-sheet"
          dismissLabel="Dismiss Voices Sheet"
          scrimStyle={dynamicStyles.sheetScrim}
          sheetStyle={dynamicStyles.sheetContainer}
          sheetShellStyle={dynamicStyles.sheetShell}
          handleStyle={dynamicStyles.sheetHandlePill}
          headerContent={voiceSheetHeader}
          onDismiss={handleCloseVoiceStudio}>
          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={styles.sheetScrollContent}
            showsVerticalScrollIndicator={false}>
            {onSelectLanguage ? (
              <View style={styles.sheetSectionBlock}>
                <Text style={[styles.personaSectionTitle, dynamicStyles.secondaryText]}>
                  LANGUAGE
                </Text>
                <View testID="live-language-pills">
                  <MonochromeSegmentedPills
                    options={LANGUAGE_PILL_OPTIONS}
                    selectedKey={liveTalk.language}
                    onSelect={handleSelectLang}
                    isDark={isDark}
                    accessibilityLabel="Conversation Language"
                  />
                </View>
              </View>
            ) : null}

            <View style={styles.sheetSectionBlock}>
              <Text style={[styles.personaSectionTitle, dynamicStyles.secondaryText]}>
                VOICE ENGINE
              </Text>
              <View testID="live-engine-pills">
                <MonochromeSegmentedPills
                  options={ENGINE_PILL_OPTIONS}
                  selectedKey={activeEngineModeKey}
                  onSelect={handleSelectEngineMode}
                  isDark={isDark}
                  accessibilityLabel="Voice Engine Mode"
                />
              </View>
            </View>

            <View style={styles.personaSectionHeader}>
              <Text style={[styles.personaSectionTitle, dynamicStyles.secondaryText]}>
                VOICE MODELS
              </Text>
              <View style={[styles.presetCountBadge, dynamicStyles.pillSurface]}>
                <Text style={[styles.presetCountText, dynamicStyles.secondaryText]}>
                  {allSpeechCatalog.length} Available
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
                  isDark={isDark}
                  isSelected={liveTalk.ttsEnginePref === model.id}
                  isActiveBackend={
                    liveTalk.ttsEnginePref === 'auto' && liveTalk.ttsBackend === model.id
                  }
                  errorText={errMsg}
                  cardStyle={dynamicStyles.cardSurface}
                  selectedCardStyle={dynamicStyles.selectedCardSurface}
                  pillStyle={dynamicStyles.pillSurface}
                  solidCircleStyle={dynamicStyles.solidSurface}
                  titleStyle={dynamicStyles.primaryText}
                  subStyle={dynamicStyles.secondaryText}
                  accentStyle={dynamicStyles.primaryText}
                  invertedInk={invertedInk}
                  primaryInk={primaryInk}
                  errorColor={semanticRed}
                  errorPillStyle={dynamicStyles.errorBox}
                  errorTextStyle={dynamicStyles.errorText}
                  onSelect={handleSelectSpeechEngine}
                  onDownload={handleDownloadModelPress}
                  onCancel={handleCancelModelPress}
                  onConfirmDelete={handleConfirmDeleteModel}
                />
              );
            })}

            <View style={styles.personaSectionHeader}>
              <Text style={[styles.personaSectionTitle, dynamicStyles.secondaryText]}>
                {inspectedModel
                  ? `SPEAKERS · ${inspectedModel.label.toUpperCase()}`
                  : 'SPEAKERS'}
              </Text>
              <View style={[styles.presetCountBadge, dynamicStyles.pillSurface]}>
                <Text style={[styles.presetCountText, dynamicStyles.secondaryText]}>
                  {displayedVoices.length} Voices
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
                  cardStyle={dynamicStyles.cardSurface}
                  selectedCardStyle={dynamicStyles.selectedCardSurface}
                  titleStyle={dynamicStyles.primaryText}
                  subStyle={dynamicStyles.secondaryText}
                  solidCircleStyle={dynamicStyles.solidSurface}
                  radioIdleStyle={dynamicStyles.radioIdle}
                  invertedInk={invertedInk}
                  onSelect={handleSelectVoiceForInspectedModel}
                />
              ))}
            </View>
          </ScrollView>

          <View style={styles.sheetFooter}>
            <ScalePressable
              onPress={handleCloseVoiceStudio}
              scaleTo={0.97}
              accessibilityRole="button"
              style={[styles.sheetPrimaryCta, dynamicStyles.sheetPrimaryCta]}>
              <Text style={[styles.sheetPrimaryCtaText, dynamicStyles.invertedText]}>Done</Text>
            </ScalePressable>
          </View>
        </FrostedBottomSheet>

        {/* Sub-Modal 2: Frosted Audio Output Picker Sheet */}
        <FrostedBottomSheet
          visible={liveTalk.isVisible && isRouteSheetOpen}
          isDark={isDark}
          isTablet={isTablet}
          sheetTestID="live-route-sheet"
          dismissLabel="Dismiss Audio Output Sheet"
          scrimStyle={dynamicStyles.sheetScrim}
          sheetStyle={dynamicStyles.sheetContainer}
          sheetShellStyle={dynamicStyles.sheetShell}
          handleStyle={dynamicStyles.sheetHandlePill}
          headerContent={routeSheetHeader}
          onDismiss={handleCloseRouteSheet}>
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
                  primaryInk={primaryInk}
                  mutedInk={mutedInk}
                  invertedInk={invertedInk}
                  rowStyle={dynamicStyles.cardSurface}
                  selectedRowStyle={dynamicStyles.selectedCardSurface}
                  iconWellStyle={dynamicStyles.routeIconWell}
                  pillStyle={dynamicStyles.pillSurface}
                  solidCircleStyle={dynamicStyles.solidSurface}
                  radioIdleStyle={dynamicStyles.radioIdle}
                  titleStyle={dynamicStyles.primaryText}
                  subStyle={dynamicStyles.secondaryText}
                  onSelect={handleChooseRoute}
                />
              );
            })}
          </View>

          <View style={styles.sheetFooter}>
            <ScalePressable
              onPress={handleCloseRouteSheet}
              scaleTo={0.97}
              accessibilityRole="button"
              style={[styles.sheetOutlineCta, dynamicStyles.sheetOutlineCta]}>
              <Text style={[styles.sheetPrimaryCtaText, dynamicStyles.primaryText]}>Done</Text>
            </ScalePressable>
          </View>
        </FrostedBottomSheet>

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
    height: 190,
  },
  auroraGradient: {
    flex: 1,
  },
  shell: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 16,
  },
  headerGlassCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 54,
    borderRadius: 999,
    borderWidth: 1,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 7,
    marginBottom: 10,
    overflow: 'hidden',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  liveWordmarkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  liveWordmarkText: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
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
    gap: 6,
    flexShrink: 0,
  },
  topCircleBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  downloadIndicatorDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  slimProgressCard: {
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 8,
    overflow: 'hidden',
  },
  bannerDownloadCol: {
    gap: 6,
  },
  bannerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  bannerLeftCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  bannerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  bannerTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  bannerSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  bannerSubMono: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  bannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  bannerSmallBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bannerSmallBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  iconActionCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 16,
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
    borderRadius: 999,
  },
  retryButtonText: {
    fontWeight: '700',
    fontSize: 12,
  },
  heroStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingBottom: 14,
  },
  orbStageContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  haloCircle: {
    position: 'absolute',
    borderWidth: 1,
  },
  orbCore: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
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
    gap: 5,
  },
  heroWaveBar: {
    minHeight: 8,
  },
  heroStatusTitle: {
    fontSize: 28,
    fontWeight: '600',
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  heroStatusTitleTablet: {
    fontSize: 32,
  },
  heroQuickPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
  },
  heroQuickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  heroQuickPillText: {
    fontSize: 13,
    fontWeight: '500',
  },
  captionsHiddenPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginTop: 14,
  },
  captionsHiddenText: {
    fontSize: 12,
    fontWeight: '500',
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
    paddingVertical: 7,
  },
  miniWaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 16,
  },
  miniWaveBar: {
    width: 3,
    borderRadius: 1.5,
  },
  compactStatusText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  compactMetaActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  compactMetaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  compactMetaBadgeText: {
    fontSize: 12,
    fontWeight: '600',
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
    borderRadius: 20,
    borderBottomRightRadius: 6,
    paddingHorizontal: 15,
    paddingVertical: 12,
    gap: 4,
    overflow: 'hidden',
  },
  assistantEditorialBlock: {
    alignSelf: 'stretch',
    borderLeftWidth: 2.5,
    paddingLeft: 14,
    paddingVertical: 4,
    gap: 5,
  },
  liveKickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  liveDotSolid: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  transcriptKicker: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.8,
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
  dockOuterWrap: {
    alignItems: 'center',
    paddingTop: 10,
  },
  dockGlassCapsule: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderWidth: 1,
    borderRadius: 999,
    padding: 8,
    overflow: 'hidden',
  },
  dockCircleBtn: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockCenterPressable: {
    flex: 1,
  },
  dockCenterPill: {
    width: '100%',
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
  },
  dockCenterPillText: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  controlBtnDisabled: {
    opacity: 0.45,
  },
  sheetOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheetOverlayTablet: {
    justifyContent: 'center',
    padding: 24,
  },
  sheetBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheetBackdropHit: {
    flex: 1,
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
    overflow: 'hidden',
  },
  sheetPanelTablet: {
    borderRadius: 28,
    borderBottomWidth: 1,
    maxHeight: '82%',
  },
  sheetTopSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 110,
  },
  sheetHandleWrap: {
    alignItems: 'center',
    paddingBottom: 10,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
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
    gap: 10,
  },
  sheetTitle: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  sheetSubtitle: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  storageBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  storageBadgeText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetScroll: {
    flexGrow: 0,
  },
  sheetScrollContent: {
    gap: 12,
    paddingBottom: 12,
  },
  sheetSectionBlock: {
    gap: 7,
  },
  studioModelCard: {
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  studioCardTitle: {
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
  },
  studioOutlineBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  studioOutlineBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  modelLangPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  modelLangPillText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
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
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  presetCountText: {
    fontSize: 11,
    fontWeight: '600',
  },
  speakerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  speakerCardWrapPhone: {
    width: '48.2%',
  },
  speakerCardWrapTablet: {
    width: '31.8%',
  },
  speakerCard: {
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 13,
    paddingVertical: 12,
    gap: 4,
  },
  speakerCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  speakerName: {
    fontSize: 14.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  speakerDesc: {
    fontSize: 12,
  },
  checkCircleFilled: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  checkCircleIdle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    flexShrink: 0,
  },
  checkCircleFilledLarge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  checkCircleIdleLarge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    flexShrink: 0,
  },
  routeList: {
    gap: 9,
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 18,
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
    gap: 12,
    flex: 1,
    minWidth: 0,
  },
  routeIconWell: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  routeTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  routeTitle: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  routeSubtitle: {
    fontSize: 12,
  },
  unavailableBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 0,
  },
  unavailableText: {
    fontSize: 11,
    fontWeight: '600',
  },
  sheetFooter: {
    marginTop: 14,
  },
  sheetPrimaryCta: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
  },
  sheetOutlineCta: {
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
  },
  sheetPrimaryCtaText: {
    fontSize: 15,
    fontWeight: '700',
  },
});

export default LiveTalkModal;
