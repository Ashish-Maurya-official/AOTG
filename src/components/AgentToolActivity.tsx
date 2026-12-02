import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { groupSourcesByDomain } from '../agentCore/sourceFooter';
import { subscribeToolActivity } from '../agentCore/toolRuntime';
import type { TaskStageKind, ToolActivity } from '../agentCore/types';
import { useTheme } from '../theme/ThemeProvider';
import GroupedSourcesBar from './GroupedSourcesBar';
import SourcesSheetModal from './SourcesSheetModal';
import { AlertCircleIcon, CheckCircleIcon, TaskStageIcon } from './TaskIcons';
import WebsiteFavicon from './WebsiteFavicon';

const isTablet = Dimensions.get('window').width >= 768;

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
  thinking: 'Understanding request',
  web_search: 'Searching the web',
  visit_website: 'Visiting websites',
  read_document: 'Reading document',
  analyze_media: 'Analyzing attachment',
  summarizing: 'Synthesizing sources',
  answering: 'Answering',
};

interface StepDef {
  kind: TaskStageKind;
  label: string;
}

const STEP_FLOWS: Record<string, StepDef[]> = {
  web_search: [
    { kind: 'web_search', label: 'Search' },
    { kind: 'visit_website', label: 'Visit' },
    { kind: 'summarizing', label: 'Summarize' },
    { kind: 'answering', label: 'Answer' },
  ],
  web_read: [
    { kind: 'visit_website', label: 'Visit' },
    { kind: 'summarizing', label: 'Summarize' },
    { kind: 'answering', label: 'Answer' },
  ],
  web_recall: [
    { kind: 'read_document', label: 'Recall' },
    { kind: 'summarizing', label: 'Summarize' },
    { kind: 'answering', label: 'Answer' },
  ],
  doc_rag: [
    { kind: 'read_document', label: 'Read doc' },
    { kind: 'summarizing', label: 'Summarize' },
    { kind: 'answering', label: 'Answer' },
  ],
  vision: [
    { kind: 'analyze_media', label: 'Analyze' },
    { kind: 'answering', label: 'Answer' },
  ],
  audio: [
    { kind: 'analyze_media', label: 'Listen' },
    { kind: 'answering', label: 'Answer' },
  ],
  router: [
    { kind: 'thinking', label: 'Understand' },
    { kind: 'answering', label: 'Answer' },
  ],
  direct: [
    { kind: 'thinking', label: 'Thinking' },
    { kind: 'answering', label: 'Answer' },
  ],
};

function resolveStage(activity: ToolActivity): TaskStageKind {
  if (activity.stage) return activity.stage;
  if (activity.toolName === 'web_search') return 'web_search';
  if (activity.toolName === 'web_read') return 'visit_website';
  if (activity.toolName === 'web_recall' || activity.toolName === 'doc_rag') return 'read_document';
  if (activity.toolName === 'vision' || activity.toolName === 'audio') return 'analyze_media';
  return 'thinking';
}

const StepRailChip = memo(({
  step,
  status,
  activeColor,
  doneColor,
  mutedColor,
  showArrow,
}: {
  step: StepDef;
  status: 'done' | 'active' | 'pending';
  activeColor: string;
  doneColor: string;
  mutedColor: string;
  showArrow: boolean;
}) => {
  const color = status === 'done' ? doneColor : status === 'active' ? activeColor : mutedColor;
  const chipStyle = useMemo(
    () => [styles.stepChip, status === 'pending' ? styles.stepPending : null],
    [status]
  );
  const textStyle = useMemo(
    () => [
      styles.stepLabel,
      { color },
      status === 'active' ? styles.stepLabelActive : null,
    ],
    [color, status]
  );
  const arrowStyle = useMemo(() => [styles.stepArrow, { color: mutedColor }], [mutedColor]);

  return (
    <View style={chipStyle}>
      {status === 'done' ? (
        <CheckCircleIcon color={doneColor} size={12} />
      ) : (
        <TaskStageIcon stage={step.kind} color={color} size={12} />
      )}
      <Text style={textStyle}>{step.label}</Text>
      {showArrow ? <Text style={arrowStyle}>›</Text> : null}
    </View>
  );
});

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
  const flowSteps = useMemo(
    () => (activity ? (STEP_FLOWS[activity.toolName] ?? STEP_FLOWS.direct) : STEP_FLOWS.direct),
    [activity]
  );
  const domainGroups = useMemo(
    () => (activity?.sources?.length ? groupSourcesByDomain(activity.sources) : []),
    [activity?.sources]
  );
  const previewGroups = useMemo(() => domainGroups.slice(0, 6), [domainGroups]);

  const containerStyle = useMemo(
    () => [
      styles.container,
      mode === 'live' ? styles.liveContainer : styles.chatContainer,
      isTablet && mode === 'live' ? styles.tabletLiveContainer : null,
      { backgroundColor: colors.card, borderColor: colors.border },
    ],
    [colors.border, colors.card, mode]
  );

  const iconBadgeStyle = useMemo(
    () => [styles.stageIconBox, { backgroundColor: `${colors.primary}1A` }],
    [colors.primary]
  );
  const errorIconBadgeStyle = useMemo(
    () => [
      styles.stageIconBox,
      {
        backgroundColor:
          activity?.state === 'failed' || activity?.state === 'timeout'
            ? `${colors.error}1A`
            : `${colors.secondaryText}1A`,
      },
    ],
    [activity?.state, colors.error, colors.secondaryText]
  );

  const titleStyle = useMemo(() => [styles.titleText, { color: colors.text }], [colors.text]);
  const detailStyle = useMemo(
    () => [styles.detailText, { color: colors.secondaryText }],
    [colors.secondaryText]
  );
  const progressTrackStyle = useMemo(
    () => [styles.progressTrack, { backgroundColor: colors.border }],
    [colors.border]
  );
  const progressFillStyle = useMemo(() => {
    const ratio = typeof activity?.progressRatio === 'number'
      ? Math.max(0.06, Math.min(1, activity.progressRatio))
      : 0;
    return [
      styles.progressFill,
      { backgroundColor: colors.primary, width: `${Math.round(ratio * 100)}%` as `${number}%` },
    ];
  }, [activity?.progressRatio, colors.primary]);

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
  const primaryLabel = isRunning
    ? (activity.statusLabel || STAGE_DEFAULT_LABELS[activeStage] || ACTIVITY_LABELS.running)
    : (activity.userMessage || ACTIVITY_LABELS[activity.state]);
  const currentStepIdx = flowSteps.findIndex(step => step.kind === activeStage);
  const overflowCount = Math.max(0, domainGroups.length - previewGroups.length);

  return (
    <View style={containerStyle} accessibilityLiveRegion="polite">
      {mode === 'chat' && isRunning && flowSteps.length > 1 ? (
        <View style={styles.stepRail}>
          {flowSteps.map((step, idx) => {
            const status: 'done' | 'active' | 'pending' =
              currentStepIdx < 0
                ? idx === 0
                  ? 'active'
                  : 'pending'
                : idx < currentStepIdx
                  ? 'done'
                  : idx === currentStepIdx
                    ? 'active'
                    : 'pending';
            return (
              <StepRailChip
                key={`${step.kind}-${step.label}`}
                step={step}
                status={status}
                activeColor={colors.primary}
                doneColor={colors.success}
                mutedColor={colors.secondaryText}
                showArrow={idx < flowSteps.length - 1}
              />
            );
          })}
        </View>
      ) : null}

      <View style={styles.mainRow}>
        <View style={isRunning ? iconBadgeStyle : errorIconBadgeStyle}>
          {isRunning ? (
            <TaskStageIcon stage={activeStage} color={colors.primary} size={17} />
          ) : (
            <AlertCircleIcon
              color={isErrorLike ? colors.error : colors.secondaryText}
              size={17}
            />
          )}
        </View>
        <View style={styles.labelCol}>
          <View style={styles.titleRow}>
            <Text style={titleStyle} numberOfLines={1}>
              {primaryLabel}
            </Text>
            {isRunning ? (
              <ActivityIndicator size="small" color={colors.primary} style={styles.spinner} />
            ) : null}
          </View>
          {activity.detail ? (
            <Text style={detailStyle} numberOfLines={2}>
              {activity.detail}
            </Text>
          ) : null}
        </View>
      </View>

      {isRunning && typeof activity.progressRatio === 'number' ? (
        <View style={progressTrackStyle}>
          <View style={progressFillStyle} />
        </View>
      ) : null}

      {previewGroups.length > 0 ? (
        mode === 'live' ? (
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
        ) : isRunning ? (
          <View style={liveSourcesPillStyle}>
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
              {activity.sources.length}{' '}
              {activity.sources.length === 1 ? 'verified site' : 'verified sites'}
              {overflowCount > 0 ? ` +${overflowCount}` : ''}
            </Text>
          </View>
        ) : (
          <GroupedSourcesBar sources={activity.sources} onBeforeOpenUrl={onBeforeOpenUrl} />
        )
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  chatContainer: {
    marginVertical: 6,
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
  stepRail: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  stepChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stepPending: {
    opacity: 0.45,
  },
  stepLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  stepLabelActive: {
    fontWeight: '700',
  },
  stepArrow: {
    fontSize: 12,
    marginLeft: 2,
    opacity: 0.5,
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stageIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  labelCol: {
    flex: 1,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  titleText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  spinner: {
    transform: [{ scale: 0.72 }],
  },
  detailText: {
    fontSize: 12,
    lineHeight: 16,
  },
  progressTrack: {
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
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
