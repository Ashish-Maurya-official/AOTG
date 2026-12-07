import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { extractSourceHost, groupSourcesByDomain } from '../agentCore/sourceFooter';
import { subscribeToolActivity } from '../agentCore/toolRuntime';
import type { TaskStageKind, ToolActivity } from '../agentCore/types';
import { useTheme } from '../theme/ThemeProvider';
import GroupedSourcesBar from './GroupedSourcesBar';
import SourcesSheetModal from './SourcesSheetModal';
import { AlertCircleIcon, TaskStageIcon } from './TaskIcons';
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
        <Text style={[styles.chatSingleText, { color: textColor }]} numberOfLines={1}>
          {singleStepLabel}
        </Text>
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
        <Text style={[styles.liveStepText, { color: colors.text }]} numberOfLines={1}>
          {singleStepLabel}
        </Text>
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
    fontWeight: '500',
    flexShrink: 1,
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
    fontWeight: '600',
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
