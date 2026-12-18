import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Dimensions, LayoutChangeEvent, Pressable, StyleProp, StyleSheet, Text, TextStyle, View } from 'react-native';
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
import type { TaskStageKind, ToolActivity, VisitingSiteInfo } from '../agentCore/types';
import { translate, useAppTranslation, type AppLocale, type TranslationDictionary } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';
import { isTabletWidth } from '../theme/breakpoints';
import GroupedSourcesBar from './GroupedSourcesBar';
import SourcesSheetModal from './SourcesSheetModal';
import { AlertCircleIcon, TaskStageIcon } from './TaskIcons';
import WebsiteFavicon from './WebsiteFavicon';

const isTablet = isTabletWidth(Dimensions.get('window').width);
const SHIMMER_BEAM_WIDTH = 96;
const SHIMMER_WING_WIDTH = 900;
const SHIMMER_SWEEP_MS = 1600;
const SHIMMER_PAUSE_MS = 200;
const VISIT_STEP_INTERVAL_MS = 110;
const SHIMMER_START = { x: 0, y: 0.5 };
const SHIMMER_END = { x: 1, y: 0.5 };
const LIVE_GLASS_START = { x: 0.5, y: 0 };
const LIVE_GLASS_END = { x: 0.5, y: 1 };
const DARK_LIVE_GLASS_SHEEN = ['rgba(255, 255, 255, 0.09)', 'rgba(255, 255, 255, 0)'];
const LIGHT_LIVE_GLASS_SHEEN = ['rgba(255, 255, 255, 0.92)', 'rgba(255, 255, 255, 0)'];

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
  active?: boolean;
  ellipsizeMode?: 'head' | 'middle' | 'tail' | 'clip';
}

const ShimmerStepText = memo(({
  text,
  textStyle,
  surfaceColor,
  isDark,
  active = true,
  ellipsizeMode = 'tail',
}: ShimmerStepTextProps) => {
  const widthSV = useSharedValue(0);
  const phaseSV = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(phaseSV);
    phaseSV.value = 0;
    if (!active) {
      return undefined;
    }
    const easing = typeof Easing?.inOut === 'function' ? Easing.inOut(Easing.ease) : undefined;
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
  }, [active, phaseSV]);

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
      <Text style={mergedTextStyle} numberOfLines={1} ellipsizeMode={ellipsizeMode}>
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

const ACTIVITY_LABEL_KEYS: Record<Exclude<ToolActivity['state'], 'idle'>, keyof TranslationDictionary> = {
  running: 'workingLabel',
  complete: 'sourcesReadyLabel',
  partial: 'partialSourcesLabel',
  no_evidence: 'noMatchingSourcesLabel',
  timeout: 'searchTimedOutLabel',
  cancelled: 'searchCancelledLabel',
  failed: 'couldNotRetrieveSourcesLabel',
};

const STAGE_LABEL_KEYS: Record<TaskStageKind, keyof TranslationDictionary> = {
  loading_model: 'stageLoadingModel',
  routing: 'stageRouting',
  planning_search: 'stagePlanningSearch',
  web_search: 'stageWebSearch',
  visit_website: 'stageVisitWebsite',
  extracting: 'stageExtracting',
  verifying: 'stageVerifying',
  refining_search: 'stageRefiningSearch',
  recall_sources: 'stageRecallSources',
  read_document: 'stageReadDocument',
  analyze_media: 'stageAnalyzeMedia',
  analyze_audio: 'stageAnalyzeAudio',
  thinking: 'stageThinking',
  summarizing: 'stageSummarizing',
  answering: 'stageAnswering',
};

function resolveStage(activity: ToolActivity): TaskStageKind {
  if (activity.stage) return activity.stage;
  if (activity.toolName === 'model_load') return 'loading_model';
  if (activity.toolName === 'router') return 'routing';
  if (activity.toolName === 'web_search') return 'web_search';
  if (activity.toolName === 'web_read') return 'visit_website';
  if (activity.toolName === 'web_recall') return 'recall_sources';
  if (activity.toolName === 'doc_rag') return 'read_document';
  if (activity.toolName === 'vision') return 'analyze_media';
  if (activity.toolName === 'audio') return 'analyze_audio';
  return 'thinking';
}

export function formatThinkingDuration(elapsedSeconds: number): string {
  const safe = Math.max(0, Math.floor(elapsedSeconds));
  if (safe < 60) return `${safe}s`;
  if (safe < 3600) {
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins}m ${secs}s`;
  }
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  return `${hrs}h ${mins}m`;
}

function resolveSingleStepLabel(
  activity: ToolActivity,
  stage: TaskStageKind,
  thinkingElapsedSeconds: number = 0,
  locale: AppLocale = 'en',
): string {
  if (activity.state !== 'running') {
    if (activity.userMessage) return activity.userMessage;
    return activity.state === 'idle' ? '' : translate(locale, ACTIVITY_LABEL_KEYS[activity.state]);
  }

  // Stage-driven thinking timer: never depend on English 'Thinking' / 'Thinking deeply' wording.
  if (stage === 'thinking') {
    const specificDetail = activity.detail?.trim();
    if (specificDetail) return specificDetail;
    return translate(locale, 'thinkingForLabel', {
      duration: formatThinkingDuration(thinkingElapsedSeconds),
    });
  }

  if (stage === 'visit_website') {
    const sources = activity.sources;
    if (sources && sources.length > 0) {
      const latestHost = extractSourceHost(sources[sources.length - 1].url);
      if (latestHost) {
        return translate(locale, 'searchingOnHostFormat', { host: latestHost });
      }
    }
    const detail = activity.detail?.trim();
    if (detail && /^[\w.-]+\.[a-z]{2,}$/i.test(detail)) {
      return translate(locale, 'searchingOnHostFormat', { host: detail });
    }
  }

  return activity.statusLabel || translate(locale, STAGE_LABEL_KEYS[stage] ?? 'workingLabel');
}

export interface AgentToolActivityProps {
  mode: 'chat' | 'live';
  activityOverride?: ToolActivity;
  onBeforeOpenUrl?: () => void;
}

const AgentToolActivity = memo(({ mode, activityOverride, onBeforeOpenUrl }: AgentToolActivityProps) => {
  const { colors, mode: themeMode } = useTheme();
  const { locale } = useAppTranslation();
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
  const isRunning = activity?.state === 'running';
  const isThinkingRunning = Boolean(isRunning && activeStage === 'thinking');
  const thinkingGenId = activity?.generationId;
  const explicitStartMs = activity?.startedAt;

  const fallbackStartRef = useRef<{ genId?: string; startMs: number }>({
    genId: undefined,
    startMs: 0,
  });
  const [thinkingElapsedSec, setThinkingElapsedSec] = useState(() =>
    isThinkingRunning && explicitStartMs && Number.isFinite(explicitStartMs) && explicitStartMs > 0
      ? Math.max(0, Math.floor((Date.now() - explicitStartMs) / 1000))
      : 0
  );

  const isVisitRunning = Boolean(isRunning && activeStage === 'visit_website');
  const visitQueueRef = useRef<VisitingSiteInfo[]>([]);
  const seenVisitUrlsRef = useRef<{ genId?: string; seen: Set<string> }>({
    genId: undefined,
    seen: new Set(),
  });
  const visitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastVisitShownAtRef = useRef(0);
  const currentVisitSiteRef = useRef<VisitingSiteInfo | null>(null);
  const [currentVisitSite, setCurrentVisitSite] = useState<VisitingSiteInfo | null>(null);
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

  const initialVisitFallback = useMemo<VisitingSiteInfo | null>(() => {
    if (!isVisitRunning || !activity) return null;
    if (activity.activeUrl) {
      return { url: activity.activeUrl, iconUrl: activity.activeIconUrl };
    }
    const list = activity.visitingSites;
    return list && list.length > 0 ? list[list.length - 1] : null;
  }, [activity, isVisitRunning]);

  useEffect(() => {
    if (!isVisitRunning || !activity) {
      if (visitTimerRef.current) {
        clearTimeout(visitTimerRef.current);
        visitTimerRef.current = null;
      }
      visitQueueRef.current = [];
      seenVisitUrlsRef.current = { genId: undefined, seen: new Set() };
      lastVisitShownAtRef.current = 0;
      currentVisitSiteRef.current = null;
      setCurrentVisitSite(null);
      return undefined;
    }

    if (seenVisitUrlsRef.current.genId !== activity.generationId) {
      if (visitTimerRef.current) {
        clearTimeout(visitTimerRef.current);
        visitTimerRef.current = null;
      }
      visitQueueRef.current = [];
      seenVisitUrlsRef.current = { genId: activity.generationId, seen: new Set() };
      lastVisitShownAtRef.current = 0;
      currentVisitSiteRef.current = null;
      setCurrentVisitSite(null);
    }

    const incoming: VisitingSiteInfo[] = [];
    if (activity.visitingSites?.length) {
      incoming.push(...activity.visitingSites);
    }
    if (activity.activeUrl) {
      incoming.push({ url: activity.activeUrl, iconUrl: activity.activeIconUrl });
    }

    const { seen } = seenVisitUrlsRef.current;
    for (const site of incoming) {
      if (!site?.url) continue;
      if (!seen.has(site.url)) {
        seen.add(site.url);
        visitQueueRef.current.push(site);
      } else if (site.iconUrl) {
        const qIdx = visitQueueRef.current.findIndex((item) => item.url === site.url);
        if (qIdx >= 0 && visitQueueRef.current[qIdx].iconUrl !== site.iconUrl) {
          visitQueueRef.current[qIdx] = { ...visitQueueRef.current[qIdx], iconUrl: site.iconUrl };
        }
        if (
          currentVisitSiteRef.current?.url === site.url &&
          currentVisitSiteRef.current.iconUrl !== site.iconUrl
        ) {
          const enriched = { ...currentVisitSiteRef.current, iconUrl: site.iconUrl };
          currentVisitSiteRef.current = enriched;
          setCurrentVisitSite(enriched);
        }
      }
    }

    const flushNextVisit = () => {
      visitTimerRef.current = null;
      if (visitQueueRef.current.length === 0) return;

      const now = Date.now();
      const sinceLast = now - lastVisitShownAtRef.current;
      if (lastVisitShownAtRef.current > 0 && sinceLast < VISIT_STEP_INTERVAL_MS) {
        visitTimerRef.current = setTimeout(flushNextVisit, VISIT_STEP_INTERVAL_MS - sinceLast);
        return;
      }

      const next = visitQueueRef.current.shift()!;
      lastVisitShownAtRef.current = now;
      currentVisitSiteRef.current = next;
      setCurrentVisitSite(next);

      if (visitQueueRef.current.length > 0) {
        visitTimerRef.current = setTimeout(flushNextVisit, VISIT_STEP_INTERVAL_MS);
      }
    };

    if (!visitTimerRef.current && visitQueueRef.current.length > 0) {
      flushNextVisit();
    }

    return undefined;
  }, [activity, isVisitRunning]);

  useEffect(() => {
    return () => {
      if (visitTimerRef.current) {
        clearTimeout(visitTimerRef.current);
        visitTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isThinkingRunning) {
      fallbackStartRef.current = { genId: undefined, startMs: 0 };
      setThinkingElapsedSec(0);
      return undefined;
    }

    if (
      explicitStartMs !== undefined &&
      Number.isFinite(explicitStartMs) &&
      explicitStartMs > 0
    ) {
      fallbackStartRef.current = { genId: thinkingGenId, startMs: explicitStartMs };
    } else if (
      fallbackStartRef.current.genId !== thinkingGenId ||
      fallbackStartRef.current.startMs <= 0
    ) {
      fallbackStartRef.current = { genId: thinkingGenId, startMs: Date.now() };
    }

    const startMs = fallbackStartRef.current.startMs;
    const syncElapsed = () => {
      setThinkingElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };

    syncElapsed();
    if (!isAppActive) {
      return undefined;
    }
    const timerId = setInterval(syncElapsed, 1000);
    return () => {
      clearInterval(timerId);
    };
  }, [explicitStartMs, isAppActive, isThinkingRunning, thinkingGenId]);
  const domainGroups = useMemo(
    () => (activity?.sources?.length ? groupSourcesByDomain(activity.sources) : []),
    [activity?.sources]
  );
  const previewGroups = useMemo(() => domainGroups.slice(0, 6), [domainGroups]);

  const liveGlassSheenColors =
    themeMode === 'dark' ? DARK_LIVE_GLASS_SHEEN : LIGHT_LIVE_GLASS_SHEEN;
  const liveSurfaceColor = themeMode === 'dark' ? '#14151A' : '#FFFFFF';

  const containerStyle = useMemo(
    () => [
      styles.container,
      styles.liveContainer,
      isTablet ? styles.tabletLiveContainer : null,
      {
        backgroundColor:
          themeMode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.88)',
        borderColor:
          themeMode === 'dark' ? 'rgba(255, 255, 255, 0.14)' : 'rgba(9, 10, 13, 0.10)',
      },
    ],
    [themeMode]
  );

  const liveSourcesPillStyle = useMemo(
    () => [
      styles.liveSourcesRow,
      {
        backgroundColor: themeMode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(9,10,13,0.04)',
        borderColor:
          themeMode === 'dark' ? 'rgba(255, 255, 255, 0.14)' : 'rgba(9, 10, 13, 0.10)',
      },
    ],
    [themeMode]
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

  const isErrorLike = activity.state === 'failed' || activity.state === 'timeout';
  const effectiveVisitingSite = isVisitRunning ? (currentVisitSite ?? initialVisitFallback) : null;
  const singleStepLabel = resolveSingleStepLabel(activity, activeStage, thinkingElapsedSec, locale);
  const overflowCount = Math.max(0, domainGroups.length - previewGroups.length);

  const renderVisitingRow = (site: VisitingSiteInfo, isLiveMode: boolean) => {
    const surfaceColor = isLiveMode ? colors.card : colors.background;
    const textStyle = isLiveMode ? styles.liveStepText : styles.chatSingleText;
    return (
      <View testID="visiting-website-row" style={styles.visitingRow}>
        <TaskStageIcon
          stage="visit_website"
          color={colors.secondaryText}
          size={isLiveMode ? 16 : 17}
          animated={isAppActive}
        />
        <ShimmerStepText
          text="Reading from"
          textStyle={textStyle}
          surfaceColor={surfaceColor}
          isDark={themeMode === 'dark'}
          active={isAppActive}
        />
        <WebsiteFavicon
          url={site.url}
          iconUrl={site.iconUrl}
          size={isLiveMode ? 14 : 16}
          borderColor={surfaceColor}
        />
        <View style={styles.visitingUrlWrap}>
          <ShimmerStepText
            text={site.url}
            textStyle={textStyle}
            surfaceColor={surfaceColor}
            isDark={themeMode === 'dark'}
            active={isAppActive}
            ellipsizeMode="middle"
          />
        </View>
      </View>
    );
  };

  if (mode === 'chat') {
    const textColor = isRunning
      ? colors.secondaryText
      : isErrorLike
        ? colors.error
        : colors.secondaryText;

    return (
      <View style={styles.chatSingleRow} accessibilityLiveRegion="polite">
        {isRunning && effectiveVisitingSite ? (
          renderVisitingRow(effectiveVisitingSite, false)
        ) : (
          <>
            {isRunning ? (
              <TaskStageIcon
                stage={activeStage}
                color={colors.secondaryText}
                size={17}
                animated={isAppActive}
              />
            ) : (
              <AlertCircleIcon color={textColor} size={16} />
            )}
            {isRunning ? (
              <ShimmerStepText
                text={singleStepLabel}
                textStyle={styles.chatSingleText}
                surfaceColor={colors.background}
                isDark={themeMode === 'dark'}
                active={isAppActive}
              />
            ) : (
              <Text style={[styles.chatSingleText, { color: textColor }]} numberOfLines={1}>
                {singleStepLabel}
              </Text>
            )}
          </>
        )}
      </View>
    );
  }

  return (
    <View style={containerStyle} accessibilityLiveRegion="polite">
      <LinearGradient
        pointerEvents="none"
        colors={liveGlassSheenColors}
        start={LIVE_GLASS_START}
        end={LIVE_GLASS_END}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.liveStepRow}>
        {isRunning && effectiveVisitingSite ? (
          renderVisitingRow(effectiveVisitingSite, true)
        ) : (
          <>
            {isRunning ? (
              <TaskStageIcon
                stage={activeStage}
                color={colors.secondaryText}
                size={16}
                animated={isAppActive}
              />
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
                surfaceColor={liveSurfaceColor}
                isDark={themeMode === 'dark'}
                active={isAppActive}
              />
            ) : (
              <Text style={[styles.liveStepText, { color: isErrorLike ? colors.error : colors.text }]} numberOfLines={1}>
                {singleStepLabel}
              </Text>
            )}
          </>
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
                  borderColor={liveSurfaceColor}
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
    maxWidth: '100%',
  },
  visitingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  visitingUrlWrap: {
    flex: 1,
    minWidth: 0,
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
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 11,
    overflow: 'hidden',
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
    borderRadius: 12,
    borderWidth: 1,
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
