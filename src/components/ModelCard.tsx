import React, { memo, useCallback, useMemo } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { ModelInfo } from '../store/slices/llmSlice';
import type { MemoryFitLevel } from '../services/memory/memoryBudget';
import { formatContextCapLabel } from '../utils/formatters';
import DriveIcon from '../static/images/SVG/DriveIcon';
import EditIcon from '../static/images/SVG/EditIcon';
import { InfoCircleIcon } from './icons/AppIcons';
import ModelFamilyIcon from './ModelFamilyIcon';

export interface ModelCardTheme {
  iconWell: object;
  cardIdle: object;
  cardLoaded: object;
  pillSubtle: object;
  pillSolid: object;
  pillSolidText: object;
  outlineButton: object;
  primaryText: object;
  secondaryText: object;
  divider: object;
  dotActive: object;
  dotMuted: object;
  errorBanner: object;
  lifecycleBoxLoaded: object;
}

export function formatCapabilityTags(model: ModelInfo): string[] {
  const tags: string[] = [];
  if (model.supportsVision) tags.push('Vision');
  if (model.supportsAudio) tags.push('Audio');
  if (model.supportsThinking) tags.push('Thinking');
  if (model.isCoder) tags.push('Code');
  if (model.supportsFunctionCalling) tags.push('Tools');
  if (model.isEmbedding) tags.push('Embedding');
  if (model.isDraftModel) tags.push('Draft');
  const ctxLabel = formatContextCapLabel(model.maxContextLength);
  if (ctxLabel) tags.push(ctxLabel);
  if (model.quantization) tags.push(model.quantization.toUpperCase());
  return tags;
}

export interface ModelCardProps {
  model: ModelInfo;
  isLoaded?: boolean;
  isTablet: boolean;
  isDark: boolean;
  primaryInk: string;
  mutedInk: string;
  themeStyles: ModelCardTheme;
  statusBadgeLabel?: string | null;
  showStatusDot?: boolean;
  isCustomModel?: boolean;
  ramFitLevel?: MemoryFitLevel;
  compatBadge?: string | null;
  compatDetail?: string | null;
  onCompatBadgePress?: () => void;
  extraBadges?: string[];
  sizeLabel?: string;
  fileMetaText?: string;
  onInfo?: (model: ModelInfo) => void;
  onConfigure?: (model: ModelInfo) => void;
  configureDisabled?: boolean;
  errorNode?: React.ReactNode;
  testID?: string;
  children?: React.ReactNode;
}

/**
 * Shared frosted monochrome model card used across ModelSelectorModal and
 * HfHubBrowserModal so local, catalog, repo, and HF file cards share one design.
 */
const ModelCard: React.FC<ModelCardProps> = ({
  model,
  isLoaded = false,
  isTablet,
  isDark,
  primaryInk,
  mutedInk,
  themeStyles,
  statusBadgeLabel = null,
  showStatusDot = false,
  isCustomModel = false,
  ramFitLevel = 'unknown',
  compatBadge = null,
  compatDetail = null,
  onCompatBadgePress,
  extraBadges,
  sizeLabel,
  fileMetaText,
  onInfo,
  onConfigure,
  configureDisabled = false,
  errorNode = null,
  testID,
  children,
}) => {
  const capabilityTags = useMemo(() => formatCapabilityTags(model), [model]);

  const handleInfoPress = useCallback(() => {
    onInfo?.(model);
  }, [model, onInfo]);

  const handleConfigurePress = useCallback(() => {
    onConfigure?.(model);
  }, [model, onConfigure]);

  const getCircleActionStyle = useCallback(
    ({ pressed }: { pressed: boolean }) => [
      styles.circleActionBtn,
      themeStyles.pillSubtle,
      pressed ? styles.pressableDimmed : null,
    ],
    [themeStyles.pillSubtle],
  );

  const getConfigureBtnStyle = useCallback(
    ({ pressed }: { pressed: boolean }) => [
      styles.circleActionBtn,
      themeStyles.pillSubtle,
      configureDisabled ? styles.disabledButton : null,
      pressed ? styles.pressableDimmed : null,
    ],
    [configureDisabled, themeStyles.pillSubtle],
  );

  const ramFitTextStyle =
    ramFitLevel === 'wont_fit'
      ? isDark
        ? styles.ramAlertDark
        : styles.ramAlertLight
      : ramFitLevel === 'tight'
        ? isDark
          ? styles.ramTightDark
          : styles.ramTightLight
        : themeStyles.secondaryText;

  return (
    <View
      testID={testID ?? `model-card-${model.id}`}
      style={[
        styles.modelCard,
        isLoaded ? themeStyles.cardLoaded : themeStyles.cardIdle,
        isTablet ? styles.modelCardTabletSlot : null,
      ]}>
      <View style={styles.cardHeaderRow}>
        <View style={[styles.iconWell, themeStyles.iconWell]}>
          <ModelFamilyIcon
            model={model}
            color={isLoaded ? primaryInk : mutedInk}
            size={20}
          />
        </View>

        <View style={styles.cardTitleCol}>
          <Text
            numberOfLines={2}
            ellipsizeMode="tail"
            style={[styles.modelName, themeStyles.primaryText]}>
            {model.name}
          </Text>

          <View style={styles.statusTagRow}>
            {statusBadgeLabel ? (
              <View
                style={[
                  styles.statusBadge,
                  isLoaded ? themeStyles.pillSolid : themeStyles.pillSubtle,
                ]}>
                {showStatusDot ? (
                  <View style={[styles.statusBadgeDot, themeStyles.dotActive]} />
                ) : null}
                <Text
                  numberOfLines={1}
                  style={[
                    styles.statusBadgeText,
                    isLoaded ? themeStyles.pillSolidText : themeStyles.primaryText,
                  ]}>
                  {statusBadgeLabel}
                </Text>
              </View>
            ) : null}

            {isCustomModel ? (
              <View style={[styles.statusBadge, themeStyles.pillSubtle]}>
                <Text style={[styles.statusBadgeText, themeStyles.primaryText]}>
                  CUSTOM
                </Text>
              </View>
            ) : null}

            {model.badge && model.badge !== 'Custom' ? (
              <View style={[styles.statusBadge, themeStyles.pillSubtle]}>
                <Text style={[styles.statusBadgeText, themeStyles.secondaryText]}>
                  {model.badge}
                </Text>
              </View>
            ) : null}

            {extraBadges?.map((label) => (
              <View key={label} style={[styles.statusBadge, themeStyles.pillSubtle]}>
                <Text style={[styles.statusBadgeText, themeStyles.secondaryText]}>
                  {label}
                </Text>
              </View>
            ))}

            {ramFitLevel && ramFitLevel !== 'unknown' ? (
              <View style={[styles.statusBadge, themeStyles.pillSubtle]}>
                <Text style={[styles.statusBadgeText, ramFitTextStyle]}>
                  {ramFitLevel === 'fits'
                    ? 'RAM FIT'
                    : ramFitLevel === 'tight'
                      ? 'TIGHT RAM'
                      : 'MAY OOM'}
                </Text>
              </View>
            ) : null}

            {compatBadge ? (
              <Pressable
                onPress={onCompatBadgePress}
                disabled={!compatDetail || !onCompatBadgePress}
                accessibilityRole="button"
                accessibilityLabel={`${model.name} compatibility: ${compatBadge}`}
                style={[styles.statusBadge, themeStyles.pillSubtle]}>
                <Text style={[styles.statusBadgeText, themeStyles.secondaryText]}>
                  {compatBadge}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.rightMetaCol}>
          <View style={[styles.sizePill, themeStyles.pillSubtle]}>
            <Text numberOfLines={1} style={[styles.sizePillText, themeStyles.secondaryText]}>
              {sizeLabel ?? model.size}
            </Text>
          </View>
          {onInfo ? (
            <Pressable
              testID={`model-info-btn-${model.id}`}
              onPress={handleInfoPress}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Details for ${model.name}`}
              style={getCircleActionStyle}>
              <InfoCircleIcon color={primaryInk} size={15} />
            </Pressable>
          ) : null}
          {isCustomModel && onConfigure ? (
            <Pressable
              onPress={handleConfigurePress}
              disabled={configureDisabled}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Configure ${model.name}`}
              style={getConfigureBtnStyle}>
              <EditIcon color={primaryInk} size={15} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {model.description ? (
        <Text
          numberOfLines={2}
          ellipsizeMode="tail"
          style={[styles.modelDescription, themeStyles.secondaryText]}>
          {model.description}
        </Text>
      ) : null}

      {capabilityTags.length > 0 ? (
        <View style={styles.capabilitiesWrap}>
          {capabilityTags.map((tag) => (
            <View key={tag} style={[styles.capabilityChip, themeStyles.pillSubtle]}>
              <Text numberOfLines={1} style={[styles.capabilityChipText, themeStyles.secondaryText]}>
                {tag}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={[styles.fileMetaRow, themeStyles.divider]}>
        <DriveIcon color={mutedInk} size={13} />
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={[styles.fileNameText, themeStyles.secondaryText]}>
          {fileMetaText ?? model.fileName}
        </Text>
      </View>

      {errorNode}

      {children ? <View style={styles.actionContainer}>{children}</View> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  modelCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 15,
  },
  modelCardTabletSlot: {
    flex: 1,
    maxWidth: '48.8%',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
  },
  iconWell: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  modelName: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 20,
    letterSpacing: -0.2,
  },
  statusTagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusBadgeDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  ramAlertDark: { color: '#FF6961' },
  ramAlertLight: { color: '#D70015' },
  ramTightDark: { color: '#FFD60A' },
  ramTightLight: { color: '#B25000' },
  rightMetaCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  sizePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  sizePillText: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  circleActionBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modelDescription: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 10,
  },
  capabilitiesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 9,
  },
  capabilityChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: 1,
  },
  capabilityChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  fileMetaRow: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  fileNameText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  actionContainer: {
    marginTop: 12,
  },
  disabledButton: {
    opacity: 0.42,
  },
  pressableDimmed: {
    opacity: 0.72,
  },
});

export default memo(ModelCard);
