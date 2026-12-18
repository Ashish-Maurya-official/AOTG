import React, { memo, useCallback, useMemo, useState } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import { groupSourcesByDomain } from '../agentCore/sourceFooter';
import type { EvidenceSource } from '../agentCore/types';
import { useTheme } from '../theme/ThemeProvider';
import { isTabletWidth } from '../theme/breakpoints';
import { ExternalLinkIcon } from './TaskIcons';
import SourcesSheetModal from './SourcesSheetModal';
import WebsiteFavicon from './WebsiteFavicon';

const isTablet = isTabletWidth(Dimensions.get('window').width);

export interface GroupedSourcesBarProps {
  sources: EvidenceSource[];
  variant?: 'default' | 'inline';
  highlightedCitationIndex?: number | null;
  sheetVisible?: boolean;
  onOpenSheet?: (citationIndex?: number) => void;
  onCloseSheet?: () => void;
  onBeforeOpenUrl?: () => void;
}

const GroupedSourcesBar = memo(({
  sources,
  variant = 'default',
  highlightedCitationIndex,
  sheetVisible,
  onOpenSheet,
  onCloseSheet,
  onBeforeOpenUrl,
}: GroupedSourcesBarProps) => {
  const { colors, mode } = useTheme();
  const isDark = mode === 'dark';
  const isInline = variant === 'inline';
  const [internalVisible, setInternalVisible] = useState(false);

  const isControlled = typeof sheetVisible === 'boolean';
  const modalVisible = isControlled ? !!sheetVisible : internalVisible;

  const domainGroups = useMemo(() => groupSourcesByDomain(sources), [sources]);
  const previewGroups = useMemo(
    () => domainGroups.slice(0, isInline ? 3 : 4),
    [domainGroups, isInline]
  );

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
    () =>
      isInline
        ? [
            styles.inlineBar,
            {
              backgroundColor: isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(17, 24, 39, 0.04)',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 24, 39, 0.09)',
            },
          ]
        : [
            styles.bar,
            isTablet ? styles.barTablet : null,
            {
              backgroundColor: isDark ? 'rgba(255, 255, 255, 0.045)' : '#FFFFFF',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(17, 24, 39, 0.10)',
            },
          ],
    [isDark, isInline]
  );
  const inlineLabelStyle = useMemo(() => [styles.inlineText, { color: colors.text }], [colors.text]);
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
              size={isInline ? 19 : 20}
              borderColor={isInline ? colors.background : colors.card}
              containerStyle={index > 0 ? styles.stackedIconOverlap : undefined}
            />
          ))}
        </View>
        {isInline ? (
          <Text style={inlineLabelStyle} numberOfLines={1}>
            Sources
          </Text>
        ) : (
          <>
            <View style={styles.textCol}>
              <Text style={countStyle} numberOfLines={1}>
                {countLabel}
              </Text>
              <Text style={domainPreviewStyle} numberOfLines={1}>
                {summaryText}
              </Text>
            </View>
            <ExternalLinkIcon color={colors.secondaryText} size={14} />
          </>
        )}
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
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 1,
  },
  inlineBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 16,
    borderWidth: 1,
  },
  inlineText: {
    fontSize: 12.5,
    fontWeight: '600',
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
