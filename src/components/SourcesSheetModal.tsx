import React, { memo, useCallback, useMemo } from 'react';
import {
  Dimensions,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { groupSourcesByDomain, type DomainSourceGroup } from '../agentCore/sourceFooter';
import type { EvidenceSource } from '../agentCore/types';
import { useTheme } from '../theme/ThemeProvider';
import { isTabletWidth } from '../theme/breakpoints';
import { CloseIcon } from './SharedIcons';
import { ExternalLinkIcon } from './TaskIcons';
import WebsiteFavicon from './WebsiteFavicon';

const isTablet = isTabletWidth(Dimensions.get('window').width);

function formatSourcePath(rawUrl: string): string {
  const withoutScheme = rawUrl.replace(/^https?:\/\//i, '');
  const slashIdx = withoutScheme.indexOf('/');
  if (slashIdx === -1) return '/';
  const path = withoutScheme.slice(slashIdx);
  return path.length > 64 ? `${path.slice(0, 61)}…` : path;
}

const SourceItemRow = memo(({
  item,
  highlighted,
  primaryColor,
  textColor,
  secondaryColor,
  borderColor,
  cardColor,
  highlightBgColor,
  onPressUrl,
}: {
  item: { source: EvidenceSource; citationIndex: number };
  highlighted: boolean;
  primaryColor: string;
  textColor: string;
  secondaryColor: string;
  borderColor: string;
  cardColor: string;
  highlightBgColor: string;
  onPressUrl: (url: string) => void;
}) => {
  const handlePress = useCallback(() => {
    onPressUrl(item.source.url);
  }, [item.source.url, onPressUrl]);

  const cardStyle = useMemo(
    () => [
      styles.sourceCard,
      {
        backgroundColor: highlighted ? highlightBgColor : cardColor,
        borderColor: highlighted ? primaryColor : borderColor,
      },
    ],
    [borderColor, cardColor, highlightBgColor, highlighted, primaryColor]
  );

  const badgeStyle = useMemo(
    () => [
      styles.citationBadge,
      {
        backgroundColor: highlighted ? primaryColor : `${primaryColor}20`,
      },
    ],
    [highlighted, primaryColor]
  );

  const badgeTextStyle = useMemo(
    () => [
      styles.citationBadgeText,
      { color: highlighted ? '#FFFFFF' : primaryColor },
    ],
    [highlighted, primaryColor]
  );

  const titleStyle = useMemo(() => [styles.sourceTitle, { color: textColor }], [textColor]);
  const pathStyle = useMemo(() => [styles.sourceMeta, { color: secondaryColor }], [secondaryColor]);

  const pathLabel = useMemo(() => {
    const cleanPath = formatSourcePath(item.source.url);
    return item.source.fetchedAt ? `${cleanPath} · ${item.source.fetchedAt}` : cleanPath;
  }, [item.source.fetchedAt, item.source.url]);

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open source ${item.citationIndex}: ${item.source.title || item.source.url}`}
      onPress={handlePress}
      style={cardStyle}>
      <View style={badgeStyle}>
        <Text style={badgeTextStyle}>{item.citationIndex}</Text>
      </View>
      <View style={styles.sourceBody}>
        <Text style={titleStyle} numberOfLines={2}>
          {item.source.title || item.source.url}
        </Text>
        <Text style={pathStyle} numberOfLines={1}>
          {pathLabel}
        </Text>
      </View>
      <ExternalLinkIcon color={secondaryColor} size={15} />
    </Pressable>
  );
});

const DomainGroupSection = memo(({
  group,
  highlightedCitationIndex,
  primaryColor,
  textColor,
  secondaryColor,
  borderColor,
  cardColor,
  highlightBgColor,
  pillBgColor,
  onPressUrl,
}: {
  group: DomainSourceGroup;
  highlightedCitationIndex?: number | null;
  primaryColor: string;
  textColor: string;
  secondaryColor: string;
  borderColor: string;
  cardColor: string;
  highlightBgColor: string;
  pillBgColor: string;
  onPressUrl: (url: string) => void;
}) => {
  const hostStyle = useMemo(() => [styles.domainTitle, { color: textColor }], [textColor]);
  const countBadgeStyle = useMemo(
    () => [styles.domainCountPill, { backgroundColor: pillBgColor }],
    [pillBgColor]
  );
  const countTextStyle = useMemo(
    () => [styles.domainCountText, { color: secondaryColor }],
    [secondaryColor]
  );

  return (
    <View style={styles.domainSection}>
      <View style={styles.domainHeader}>
        <WebsiteFavicon
          url={group.items[0]?.source.url || `https://${group.host}`}
          iconUrl={group.iconUrl}
          size={20}
        />
        <Text style={hostStyle} numberOfLines={1}>
          {group.host}
        </Text>
        {group.items.length > 1 ? (
          <View style={countBadgeStyle}>
            <Text style={countTextStyle}>{group.items.length} links</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.domainItems}>
        {group.items.map(item => (
          <SourceItemRow
            key={item.source.id || item.source.url}
            item={item}
            highlighted={highlightedCitationIndex === item.citationIndex}
            primaryColor={primaryColor}
            textColor={textColor}
            secondaryColor={secondaryColor}
            borderColor={borderColor}
            cardColor={cardColor}
            highlightBgColor={highlightBgColor}
            onPressUrl={onPressUrl}
          />
        ))}
      </View>
    </View>
  );
});

export interface SourcesSheetModalProps {
  visible: boolean;
  sources: EvidenceSource[];
  highlightedCitationIndex?: number | null;
  onClose: () => void;
  onBeforeOpenUrl?: () => void;
}

const SourcesSheetModal = memo(({
  visible,
  sources,
  highlightedCitationIndex,
  onClose,
  onBeforeOpenUrl,
}: SourcesSheetModalProps) => {
  const { colors, mode } = useTheme();
  const insets = useSafeAreaInsets();
  const isDark = mode === 'dark';

  const domainGroups = useMemo(() => groupSourcesByDomain(sources), [sources]);

  const handleOpenUrl = useCallback(
    (url: string) => {
      if (/^https:\/\//i.test(url)) {
        onBeforeOpenUrl?.();
        Linking.openURL(url).catch(() => {});
      }
    },
    [onBeforeOpenUrl]
  );

  const sheetStyle = useMemo(
    () => [
      styles.sheet,
      isTablet ? styles.sheetTablet : null,
      {
        backgroundColor: colors.background,
        borderColor: colors.border,
        paddingBottom: Math.max(insets.bottom + 12, 20),
      },
    ],
    [colors.background, colors.border, insets.bottom]
  );

  const handleStyle = useMemo(
    () => [styles.handle, { backgroundColor: colors.border }],
    [colors.border]
  );
  const titleStyle = useMemo(() => [styles.sheetTitle, { color: colors.text }], [colors.text]);
  const subtitleStyle = useMemo(
    () => [styles.sheetSubtitle, { color: colors.secondaryText }],
    [colors.secondaryText]
  );
  const closeBtnStyle = useMemo(
    () => [styles.closeBtn, { backgroundColor: colors.card }],
    [colors.card]
  );

  const cardSurface = isDark ? colors.card : '#FFFFFF';
  const highlightSurface = `${colors.primary}18`;

  const subtitleText = useMemo(() => {
    const srcWord = sources.length === 1 ? 'source' : 'sources';
    const siteWord = domainGroups.length === 1 ? 'website' : 'websites';
    return `${sources.length} ${srcWord} across ${domainGroups.length} ${siteWord}`;
  }, [domainGroups.length, sources.length]);

  if (!visible || !sources.length) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}>
      <View style={styles.backdropRoot}>
        <Pressable
          accessibilityLabel="Close sources list"
          onPress={onClose}
          style={styles.backdropScrim}
        />
        <View style={sheetStyle}>
          <View style={handleStyle} />
          <View style={styles.header}>
            <View style={styles.headerTitleCol}>
              <Text style={titleStyle}>Sources</Text>
              <Text style={subtitleStyle}>{subtitleText}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close sources"
              onPress={onClose}
              style={closeBtnStyle}>
              <CloseIcon color={colors.text} size={15} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}>
            {domainGroups.map(group => (
              <DomainGroupSection
                key={group.host}
                group={group}
                highlightedCitationIndex={highlightedCitationIndex}
                primaryColor={colors.primary}
                textColor={colors.text}
                secondaryColor={colors.secondaryText}
                borderColor={colors.border}
                cardColor={cardSurface}
                highlightBgColor={highlightSurface}
                pillBgColor={colors.card}
                onPressUrl={handleOpenUrl}
              />
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdropRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdropScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  sheet: {
    maxHeight: '78%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    paddingTop: 10,
    paddingHorizontal: 16,
  },
  sheetTablet: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 640,
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 12,
  },
  headerTitleCol: {
    flex: 1,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  sheetSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexShrink: 1,
  },
  scrollContent: {
    gap: 14,
    paddingBottom: 8,
  },
  domainSection: {
    gap: 8,
  },
  domainHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  domainTitle: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  domainCountPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  domainCountText: {
    fontSize: 11,
    fontWeight: '600',
  },
  domainItems: {
    gap: 6,
  },
  sourceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  citationBadge: {
    minWidth: 22,
    borderRadius: 11,
    paddingHorizontal: 5,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  citationBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sourceBody: {
    flex: 1,
    gap: 2,
  },
  sourceTitle: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  sourceMeta: {
    fontSize: 11,
  },
});

export default SourcesSheetModal;
