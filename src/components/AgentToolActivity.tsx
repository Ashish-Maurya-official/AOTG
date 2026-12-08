import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Dimensions, LayoutChangeEvent, Pressable, StyleProp, StyleSheet, Text, TextStyle, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Reanimated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { extractSourceHost, groupSourcesByDomain } from '../agentCore/sourceFooter';
import { subscribeToolActivity } from '../agentCore/toolRuntime';
import type { TaskStageKind, ToolActivity } from '../agentCore/types';
import { useTheme } from '../theme/ThemeProvider';
import GroupedSourcesBar from './GroupedSourcesBar';
import SourcesSheetModal from './SourcesSheetModal';
import { AlertCircleIcon, TaskStageIcon } from './TaskIcons';
import WebsiteFavicon from './WebsiteFavicon';

const isTablet = Dimensions.get('window').width >= 768;
const SHIMMER_BEAM_WIDTH = 96;
const SHIMMER_WING_WIDTH = 900;
const SHIMMER_SWEEP_MS = 1600;
const SHIMMER_PAUSE_MS = 200;
const SHIMMER_START = { x: 0, y: 0.5 };
const SHIMMER_END = { x: 1, y: 0.5 };

function withRgbaAlpha(color: string, alpha: number): string {
  const hex = color.trim();
  if (hex.startsWith('#')) {
    const raw = hex.slice(1);
    const full =
      raw.length === 3
        ? raw
            .split('')
            .map(ch => ch + ch)
            .join('')
        : raw;
    if (full.length === 6) {
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    }
  }
  const rgbMatch = hex.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${alpha})`;
  }
  return `rgba(128, 128, 128, ${alpha})`;
}

interface ShimmerStepTextProps {
  text: string;
  textStyle: StyleProp<TextStyle>;
  surfaceColor: string;
  isDark: boolean;
}

const ShimmerStepText = memo(({ text, textStyle, surfaceColor, isDark }: ShimmerStepTextProps) => {
  const widthSV = useSharedValue(0);
  const phaseSV = useSharedValue(0);

  useEffect(() => {
    const easing = typeof Easing?.inOut === 'function' ? Easing.inOut(Easing.ease) : undefined;
    cancelAnimation(phaseSV);
    phaseSV.value = 0;
    phaseSV.value = withRepeat(
      withSequence(
        withTiming(1, {
          duration: SHIMMER_SWEEP_MS,
          ...(easing ? { easing } : {}),
        }),
        withTiming(1, { duration: SHIMMER_PAUSE_MS })
      ),
      -1,
      false
    );
    return () => {
      cancelAnimation(phaseSV);
    };
  }, [phaseSV]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const w = event.nativeEvent.layout.width;
      if (w > 0) {
        widthSV.value = w;
      }
    },
    [widthSV]
  );

  const veilAnimStyle = useAnimatedStyle(() => {
    const travelW = widthSV.value > 0 ? widthSV.value : 180;
    return {
      transform: [
        {
          translateX: interpolate(
            phaseSV.value,
            [0, 1],
            [-SHIMMER_WING_WIDTH - SHIMMER_BEAM_WIDTH, -SHIMMER_WING_WIDTH + travelW]
          ),
        },
      ],
    };
  }, [phaseSV, widthSV]);

  const { mergedTextStyle, wingStyle, veilColors } = useMemo(() => {
    const dimAlpha = isDark ? 0.52 : 0.56;
    const midAlpha = isDark ? 0.18 : 0.22;
    const peakAlpha = isDark ? 0.02 : 0.04;
    const dimColor = withRgbaAlpha(surfaceColor, dimAlpha);
    return {
      mergedTextStyle: [textStyle, { color: isDark ? '#F3F4F6' : '#1F2937' }],
      wingStyle: [styles.shimmerWing, { backgroundColor: dimColor }],
      veilColors: [
        dimColor,
        withRgbaAlpha(surfaceColor, midAlpha),
        withRgbaAlpha(surfaceColor, peakAlpha),
        withRgbaAlpha(surfaceColor, midAlpha),
        dimColor,
      ],
    };
  }, [isDark, surfaceColor, textStyle]);

  return (
    <View onLayout={handleLayout} style={styles.shimmerClip}>
      <Text style={mergedTextStyle} numberOfLines={1}>
        {text}
      </Text>
      <Reanimated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.shimmerTrack, veilAnimStyle]}>
        <View style={wingStyle} />
        <LinearGradient
          colors={veilColors}
          start={SHIMMER_START}
          end={SHIMMER_END}
          pointerEvents="none"
          style={styles.shimmerBeam}
        />
        <View style={wingStyle} />
      </Reanimated.View>
    </View>
  );
});

const ACTIVITY_LABELS: Record<ToolActivity['state'], string> = {
  idle: '',
  running: 'Working on request',
  complete: 'Sources ready',
  partial: 'Partial sources retrieved',
  no_evidence: 'No matching sources found',
  timeout: 'Source request timed out',
  cancelled: 'Search cancelled',
  failed: 'Could not retrieve sources',
};

const STAGE_DEFAULT_LABELS: Record<TaskStageKind, string> = {
  thinking: 'Thinking',
  web_search: 'Searching the web',
  visit_website: 'Visiting websites',
  read_document: 'Reading document',
  analyze_media: 'Analyzing attachment',
  summarizing: 'Synthesizing sources',
  answering: 'Answering',
};

function resolveStage(activity: ToolActivity): TaskStageKind {
  if (activity.stage) return activity.stage;
  if (activity.toolName === 'web_search') return 'web_search';
  if (activity.toolName === 'web_read') return 'visit_website';
  if (activity.toolName === 'web_recall' || activity.toolName === 'doc_rag') return 'read_document';
  if (activity.toolName === 'vision' || activity.toolName === 'audio') return 'analyze_media';
  return 'thinking';
}

function resolveSingleStepLabel(activity: ToolActivity, stage: TaskStageKind): string {
  if (activity.state !== 'running') {
    return activity.userMessage || ACTIVITY_LABELS[activity.state];
  }

  if (stage === 'visit_website') {
    const sources = activity.sources;
    if (sources && sources.length > 0) {
      const latestHost = extractSourceHost(sources[sources.length - 1].url);
      if (latestHost) {
        return `Searching ${latestHost}`;
      }
    }
    const detail = activity.detail?.trim();
    if (detail && /^[\w.-]+\.[a-z]{2,}$/i.test(detail)) {
      return `Searching ${detail}`;
    }
  }

  return activity.statusLabel || STAGE_DEFAULT_LABELS[stage] || ACTIVITY_LABELS.running;
}

export interface AgentToolActivityProps {
  mode: 'chat' | 'live';
  activityOverride?: ToolActivity;
  onBeforeOpenUrl?: () => void;
}

const AgentToolActivity = memo(({ mode, activityOverride, onBeforeOpenUrl }: AgentToolActivityProps) => {
  const { colors, mode: themeMode } = useTheme();
  const [liveActivity, setLiveActivity] = useState<ToolActivity>();
  const [liveSheetOpen, setLiveSheetOpen] = useState(false);

  useEffect(() => {
    if (activityOverride) return undefined;
    return subscribeToolActivity(setLiveActivity);
  }, [activityOverride]);

  const openLiveSheet = useCallback(() => setLiveSheetOpen(true), []);
  const closeLiveSheet = useCallback(() => setLiveSheetOpen(false), []);

  const activity = activityOverride ?? liveActivity;
  const activeStage = activity ? resolveStage(activity) : 'thinking';
  const domainGroups = useMemo(
    () => (activity?.sources?.length ? groupSourcesByDomain(activity.sources) : []),
    [activity?.sources]
  );
  const previewGroups = useMemo(() => domainGroups.slice(0, 6), [domainGroups]);

  const containerStyle = useMemo(
    () => [
      styles.container,
      styles.liveContainer,
      isTablet ? styles.tabletLiveContainer : null,
      { backgroundColor: colors.card, borderColor: colors.border },
    ],
    [colors.border, colors.card]
  );

  const liveSourcesPillStyle = useMemo(
    () => [
      styles.liveSourcesRow,
      {
        backgroundColor: themeMode === 'dark' ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
        borderColor: colors.border,
      },
    ],
    [colors.border, themeMode]
  );
  const liveCountTextStyle = useMemo(
    () => [styles.liveCountText, { color: colors.secondaryText }],
    [colors.secondaryText]
  );

  if (!activity || activity.mode !== mode || activity.state === 'idle') return null;

  if (mode === 'chat' && (activity.state === 'complete' || activity.state === 'partial')) {
    return activity.sources.length > 0 ? (
      <GroupedSourcesBar sources={activity.sources} onBeforeOpenUrl={onBeforeOpenUrl} />
    ) : null;
  }

  const isRunning = activity.state === 'running';
  const isErrorLike = activity.state === 'failed' || activity.state === 'timeout';
  const singleStepLabel = resolveSingleStepLabel(activity, activeStage);
  const overflowCount = Math.max(0, domainGroups.length - previewGroups.length);

  if (mode === 'chat') {
    const textColor = isRunning
      ? colors.secondaryText
      : isErrorLike
        ? colors.error
        : colors.secondaryText;
    const iconStage: TaskStageKind = activeStage === 'visit_website' ? 'web_search' : activeStage;

    return (
      <View style={styles.chatSingleRow} accessibilityLiveRegion="polite">
        {isRunning ? (
          activeStage !== 'thinking' ? (
            <TaskStageIcon stage={iconStage} color={colors.secondaryText} size={17} />
          ) : null
        ) : (
          <AlertCircleIcon color={textColor} size={16} />
        )}
        {isRunning ? (
          <ShimmerStepText
            text={singleStepLabel}
            textStyle={styles.chatSingleText}
            surfaceColor={colors.background}
            isDark={themeMode === 'dark'}
          />
        ) : (
          <Text style={[styles.chatSingleText, { color: textColor }]} numberOfLines={1}>
            {singleStepLabel}
          </Text>
        )}
      </View>
    );
  }

  return (
    <View style={containerStyle} accessibilityLiveRegion="polite">
      <View style={styles.liveStepRow}>
        {isRunning ? (
          <TaskStageIcon stage={activeStage} color={colors.secondaryText} size={16} />
        ) : (
          <AlertCircleIcon
            color={isErrorLike ? colors.error : colors.secondaryText}
            size={16}
          />
        )}
        {isRunning ? (
          <ShimmerStepText
            text={singleStepLabel}
            textStyle={styles.liveStepText}
            surfaceColor={colors.card}
            isDark={themeMode === 'dark'}
          />
        ) : (
          <Text style={[styles.liveStepText, { color: isErrorLike ? colors.error : colors.text }]} numberOfLines={1}>
            {singleStepLabel}
          </Text>
        )}
      </View>

      {previewGroups.length > 0 ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View ${activity.sources.length} sources`}
            onPress={openLiveSheet}
            style={liveSourcesPillStyle}>
            <View style={styles.faviconStrip}>
              {previewGroups.map((group, idx) => (
                <WebsiteFavicon
                  key={group.host}
                  url={group.items[0]?.source.url || `https://${group.host}`}
                  iconUrl={group.iconUrl}
                  size={18}
                  borderColor={colors.card}
                  containerStyle={idx > 0 ? styles.faviconOverlap : undefined}
                />
              ))}
            </View>
            <Text style={liveCountTextStyle} numberOfLines={1}>
              {activity.sources.length} {activity.sources.length === 1 ? 'source' : 'sources'}
              {overflowCount > 0 ? ` (+${overflowCount} sites)` : ''}
            </Text>
          </Pressable>
          <SourcesSheetModal
            visible={liveSheetOpen}
            sources={activity.sources}
            onClose={closeLiveSheet}
            onBeforeOpenUrl={onBeforeOpenUrl}
          />
        </>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  chatSingleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  chatSingleText: {
    fontSize: 15,
    fontWeight: '400',
    flexShrink: 1,
  },
  shimmerClip: {
    position: 'relative',
    alignSelf: 'flex-start',
    overflow: 'hidden',
    flexShrink: 1,
  },
  shimmerTrack: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: SHIMMER_WING_WIDTH * 2 + SHIMMER_BEAM_WIDTH,
    flexDirection: 'row',
  },
  shimmerWing: {
    width: SHIMMER_WING_WIDTH,
    height: '100%',
  },
  shimmerBeam: {
    width: SHIMMER_BEAM_WIDTH,
    height: '100%',
  },
  container: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  liveContainer: {
    marginHorizontal: 16,
    marginBottom: 8,
  },
  tabletLiveContainer: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 680,
  },
  liveStepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  liveStepText: {
    fontSize: 13,
    fontWeight: '400',
    flexShrink: 1,
  },
  liveSourcesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  faviconStrip: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  faviconOverlap: {
    marginLeft: -5,
  },
  liveCountText: {
    fontSize: 11,
    fontWeight: '600',
    flex: 1,
  },
});

export default AgentToolActivity;
