import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Dimensions, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { subscribeToolActivity } from '../agentCore/toolRuntime';
import type { EvidenceSource, ToolActivity } from '../agentCore/types';
import { useTheme } from '../theme/ThemeProvider';

const isTablet = Dimensions.get('window').width >= 768;

const SourceLink = memo(({
  source,
  onBeforeOpenUrl,
}: {
  source: EvidenceSource;
  onBeforeOpenUrl?: () => void;
}) => {
  const { colors } = useTheme();
  const style = useMemo(() => [styles.link, { color: colors.primary }], [colors.primary]);
  const open = useCallback(() => {
    if (/^https:\/\//i.test(source.url)) {
      onBeforeOpenUrl?.();
      Linking.openURL(source.url).catch(() => {});
    }
  }, [source.url, onBeforeOpenUrl]);
  return (
    <Pressable accessibilityRole="link" onPress={open} style={styles.linkPressable}>
      <Text style={style} numberOfLines={2}>{source.title || source.url}</Text>
    </Pressable>
  );
});

const ACTIVITY_LABELS: Record<ToolActivity['state'], string> = {
  idle: '',
  running: 'Checking sources…',
  complete: 'Source retrieved',
  partial: 'Some source content retrieved',
  no_evidence: 'No matching evidence found',
  timeout: 'Source request timed out',
  cancelled: 'Source request stopped',
  failed: 'Source could not be verified',
};

interface AgentToolActivityProps {
  mode: 'chat' | 'live';
  activityOverride?: ToolActivity;
  onBeforeOpenUrl?: () => void;
}

const AgentToolActivity = memo(({ mode, activityOverride, onBeforeOpenUrl }: AgentToolActivityProps) => {
  const { colors } = useTheme();
  const [liveActivity, setLiveActivity] = useState<ToolActivity>();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (activityOverride) return undefined;
    return subscribeToolActivity(setLiveActivity);
  }, [activityOverride]);

  const activity = activityOverride ?? liveActivity;
  const containerStyle = useMemo(
    () => [
      styles.container,
      mode === 'live' ? styles.liveContainer : styles.chatContainer,
      isTablet && mode === 'live' ? styles.tabletLiveContainer : null,
      { backgroundColor: colors.card, borderColor: colors.border },
    ],
    [colors.border, colors.card, mode]
  );
  const labelStyle = useMemo(() => [styles.text, { color: colors.secondaryText }], [colors.secondaryText]);
  const toggleStyle = useMemo(() => [styles.toggleText, { color: colors.primary }], [colors.primary]);
  const toggleExpanded = useCallback(() => setExpanded(prev => !prev), []);
  const renderSource = useCallback(
    (source: EvidenceSource) => (
      <SourceLink key={source.id || source.url} source={source} onBeforeOpenUrl={onBeforeOpenUrl} />
    ),
    [onBeforeOpenUrl]
  );

  if (!activity || activity.mode !== mode || activity.state === 'idle') return null;
  const label = activity.state === 'running'
    ? (activity.statusLabel || ACTIVITY_LABELS.running)
    : (activity.userMessage || ACTIVITY_LABELS[activity.state]);
  const visibleSources = expanded || activity.sources.length <= 5
    ? activity.sources
    : activity.sources.slice(0, 5);

  return (
    <View style={containerStyle} accessibilityLiveRegion="polite">
      <View style={styles.statusRow}>
        {activity.state === 'running' ? (
          <ActivityIndicator size="small" color={colors.primary} style={styles.spinner} />
        ) : null}
        <Text style={labelStyle}>{label}</Text>
      </View>
      {activity.sources.length > 0 ? (
        <>
          <ScrollView style={expanded ? styles.sourcesListExpanded : styles.sourcesList} nestedScrollEnabled>
            {visibleSources.map(renderSource)}
          </ScrollView>
          {activity.sources.length > 5 ? (
            <Pressable accessibilityRole="button" onPress={toggleExpanded} style={styles.toggleBtn}>
              <Text style={toggleStyle}>
                {expanded ? 'Show fewer sources' : `Show all ${activity.sources.length} sources`}
              </Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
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
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  spinner: {
    transform: [{ scale: 0.8 }],
  },
  sourcesList: {
    maxHeight: 96,
  },
  sourcesListExpanded: {
    maxHeight: 220,
  },
  toggleBtn: {
    paddingVertical: 2,
  },
  toggleText: {
    fontSize: 12,
    fontWeight: '600',
  },
  linkPressable: {
    paddingVertical: 2,
  },
  text: {
    fontSize: 12,
    fontWeight: '500',
  },
  link: {
    fontSize: 12,
    textDecorationLine: 'underline',
  },
});

export default AgentToolActivity;
