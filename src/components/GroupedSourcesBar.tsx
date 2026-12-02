import React, { memo, useCallback, useMemo, useState } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { groupSourcesByDomain } from '../agentCore/sourceFooter';
import type { EvidenceSource } from '../agentCore/types';
import { useTheme } from '../theme/ThemeProvider';
import { ExternalLinkIcon } from './TaskIcons';
import SourcesSheetModal from './SourcesSheetModal';
import WebsiteFavicon from './WebsiteFavicon';

const isTablet = Dimensions.get('window').width >= 768;

export interface GroupedSourcesBarProps {
  sources: EvidenceSource[];
  highlightedCitationIndex?: number | null;
  sheetVisible?: boolean;
  onOpenSheet?: (citationIndex?: number) => void;
  onCloseSheet?: () => void;
  onBeforeOpenUrl?: () => void;
}

const GroupedSourcesBar = memo(({
  sources,
  highlightedCitationIndex,
  sheetVisible,
  onOpenSheet,
  onCloseSheet,
  onBeforeOpenUrl,
}: GroupedSourcesBarProps) => {
  const { colors } = useTheme();
  const [internalVisible, setInternalVisible] = useState(false);

  const isControlled = typeof sheetVisible === 'boolean';
  const modalVisible = isControlled ? !!sheetVisible : internalVisible;

  const domainGroups = useMemo(() => groupSourcesByDomain(sources), [sources]);
  const previewGroups = useMemo(() => domainGroups.slice(0, 4), [domainGroups]);

  const handlePress = useCallback(() => {
    if (onOpenSheet) {
      onOpenSheet();
    } else {
      setInternalVisible(true);
    }
  }, [onOpenSheet]);

  const handleClose = useCallback(() => {
    if (onCloseSheet) {
      onCloseSheet();
    } else {
      setInternalVisible(false);
    }
  }, [onCloseSheet]);

  const summaryText = useMemo(() => {
    if (!sources.length) return '';
    if (sources.length === 1 && domainGroups[0]) {
      const title = sources[0].title?.trim();
      return title && title !== domainGroups[0].host
        ? `${domainGroups[0].host} · ${title}`
        : domainGroups[0].host;
    }
    const maxPreview = isTablet ? 3 : 2;
    const names = domainGroups.slice(0, maxPreview).map(g => g.host).join(', ');
    const remaining = domainGroups.length - Math.min(domainGroups.length, maxPreview);
    return remaining > 0 ? `${names} +${remaining}` : names;
  }, [domainGroups, sources]);

  const countLabel = useMemo(() => {
    if (sources.length === 1) return '1 source';
    if (domainGroups.length > 1) return `${sources.length} sources · ${domainGroups.length} sites`;
    return `${sources.length} sources`;
  }, [domainGroups.length, sources.length]);

  const containerStyle = useMemo(
    () => [
      styles.bar,
      isTablet ? styles.barTablet : null,
      { backgroundColor: colors.card, borderColor: colors.border },
    ],
    [colors.border, colors.card]
  );
  const countStyle = useMemo(() => [styles.countText, { color: colors.text }], [colors.text]);
  const domainPreviewStyle = useMemo(
    () => [styles.domainPreviewText, { color: colors.secondaryText }],
    [colors.secondaryText]
  );

  if (!sources.length) return null;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View ${sources.length} grouped website sources`}
        onPress={handlePress}
        style={containerStyle}>
        <View style={styles.faviconStack}>
          {previewGroups.map((group, index) => (
            <WebsiteFavicon
              key={group.host}
              url={group.items[0]?.source.url || `https://${group.host}`}
              iconUrl={group.iconUrl}
              size={20}
              borderColor={colors.card}
              containerStyle={index > 0 ? styles.stackedIconOverlap : undefined}
            />
          ))}
        </View>
        <View style={styles.textCol}>
          <Text style={countStyle} numberOfLines={1}>
            {countLabel}
          </Text>
          <Text style={domainPreviewStyle} numberOfLines={1}>
            {summaryText}
          </Text>
        </View>
        <ExternalLinkIcon color={colors.secondaryText} size={14} />
      </Pressable>

      <SourcesSheetModal
        visible={modalVisible}
        sources={sources}
        highlightedCitationIndex={highlightedCitationIndex}
        onClose={handleClose}
        onBeforeOpenUrl={onBeforeOpenUrl}
      />
    </>
  );
});

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
  },
  barTablet: {
    alignSelf: 'flex-start',
    maxWidth: 520,
    minWidth: 320,
  },
  faviconStack: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  stackedIconOverlap: {
    marginLeft: -6,
  },
  textCol: {
    flex: 1,
    gap: 1,
  },
  countText: {
    fontSize: 12,
    fontWeight: '700',
  },
  domainPreviewText: {
    fontSize: 11,
  },
});

export default GroupedSourcesBar;
