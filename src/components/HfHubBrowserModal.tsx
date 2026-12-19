import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAppTheme } from '../theme/useAppTheme';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { notifyAlert } from '../services/appNotificationService';
import FrostedModalSheet from './common/FrostedModalSheet';
import SelectableChip from './common/SelectableChip';
import EmptyStateView from './common/EmptyStateView';
import DownloadIcon from '../static/images/SVG/DownloadIcon';
import ModelCard, { type ModelCardTheme } from './ModelCard';
import ModelDetailsModal, { type ModelDetailsHfMeta } from './ModelDetailsModal';
import { formatBytes } from '../utils/formatters';
import type { ModelInfo } from '../store/slices/llmSlice';
import {
  buildHfFileModelInfo,
  buildHfRepoModelInfo,
  buildHfRepoPageUrl,
  clearHuggingFaceToken,
  fetchHuggingFaceRepoFiles,
  hasHuggingFaceToken,
  type HfFamilyFilter,
  HfHubError,
  type HfModelFileEntry,
  type HfModelRepoSummary,
  type HfRepoInspectionResult,
  type HfSortOption,
  isDirectHfRepoId,
  saveHuggingFaceToken,
  searchHuggingFaceLiteRtModels,
} from '../services/hfHubService';
import {
  evaluateModelFitFromSnapshot,
  readDeviceMemorySnapshot,
  readFreeDiskBytes,
  type DeviceMemorySnapshot,
  type MemoryFitAssessment,
} from '../services/memory/memoryBudget';
import {
  evaluateRemoteModelCompatibility,
  getDeviceCapabilities,
  type DeviceCapabilitiesResult,
  type DiagnosticIssue,
} from '../services/compatibilityScanner';

interface HfHubBrowserModalProps {
  visible: boolean;
  onClose: () => void;
  initialRepoId?: string | null;
  onDownloadHfFile: (params: {
    repoId: string;
    file: HfModelFileEntry;
  }) => void;
}

const SORT_OPTIONS: Array<{ key: HfSortOption; label: string }> = [
  { key: 'downloads', label: 'Downloads' },
  { key: 'likes', label: 'Likes' },
  { key: 'lastModified', label: 'Recent' },
];

const FAMILY_OPTIONS: Array<{ key: HfFamilyFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'gemma', label: 'Gemma' },
  { key: 'qwen', label: 'Qwen' },
  { key: 'vision', label: 'Vision' },
  { key: 'coder', label: 'Coder' },
];

interface DetailsPayload {
  model: ModelInfo;
  ramFit: MemoryFitAssessment | null;
  compatBadge: string | null;
  compatBlockers: DiagnosticIssue[];
  compatWarnings: DiagnosticIssue[];
  hfMeta: ModelDetailsHfMeta;
}

const HfHubBrowserModal: React.FC<HfHubBrowserModalProps> = memo(
  ({ visible, onClose, initialRepoId, onDownloadHfFile }) => {
    const theme = useAppTheme();
    const isDark = theme.mode === 'dark';
    const { isTablet } = useResponsiveLayout();

    const [query, setQuery] = useState('');
    const [sortBy, setSortBy] = useState<HfSortOption>('downloads');
    const [familyFilter, setFamilyFilter] = useState<HfFamilyFilter>('all');
    const [repos, setRepos] = useState<HfModelRepoSummary[]>([]);
    const [loadingRepos, setLoadingRepos] = useState(false);
    const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
    const [repoMeta, setRepoMeta] = useState<HfRepoInspectionResult | null>(null);
    const [repoFiles, setRepoFiles] = useState<HfModelFileEntry[]>([]);
    const [loadingFiles, setLoadingFiles] = useState(false);
    const [errorText, setErrorText] = useState<string | null>(null);

    const [hasPat, setHasPat] = useState(false);
    const [patInput, setPatInput] = useState('');
    const [showTokenBox, setShowTokenBox] = useState(false);
    const [ramSnapshot, setRamSnapshot] = useState<DeviceMemorySnapshot | null>(null);
    const [deviceCaps, setDeviceCaps] = useState<DeviceCapabilitiesResult | null>(null);
    const [freeDiskBytes, setFreeDiskBytes] = useState<number | null>(null);
    const [detailsPayload, setDetailsPayload] = useState<DetailsPayload | null>(null);

    const handleInspectRepo = useCallback(async (repoId: string) => {
      setSelectedRepo(repoId);
      setRepoMeta(null);
      setRepoFiles([]);
      setLoadingFiles(true);
      setErrorText(null);
      try {
        const res = await fetchHuggingFaceRepoFiles(repoId);
        setRepoMeta(res);
        setRepoFiles(res.files);
        if (res.files.length === 0) {
          setErrorText(`No .litertlm or .task files found in ${repoId}.`);
        }
      } catch (err: any) {
        if (err instanceof HfHubError && err.code === 'HF_AUTH_REQUIRED') {
          setShowTokenBox(true);
        }
        setErrorText(err?.message || 'Could not inspect repository files.');
      } finally {
        setLoadingFiles(false);
      }
    }, []);

    const runSearch = useCallback(
      async (
        searchTerm: string,
        nextSort: HfSortOption = sortBy,
        nextFamily: HfFamilyFilter = familyFilter,
      ) => {
        const directRepo = isDirectHfRepoId(searchTerm);
        if (directRepo) {
          await handleInspectRepo(directRepo);
          return;
        }
        setLoadingRepos(true);
        setErrorText(null);
        setSelectedRepo(null);
        setRepoMeta(null);
        setRepoFiles([]);
        try {
          const res = await searchHuggingFaceLiteRtModels(searchTerm, {
            sort: nextSort,
            family: nextFamily,
          });
          setRepos(res);
        } catch (err: any) {
          if (err instanceof HfHubError && err.code === 'HF_AUTH_REQUIRED') {
            setShowTokenBox(true);
          }
          setErrorText(err?.message || 'Could not query Hugging Face Hub.');
        } finally {
          setLoadingRepos(false);
        }
      },
      [familyFilter, handleInspectRepo, sortBy],
    );

    useEffect(() => {
      if (!visible) return;
      hasHuggingFaceToken()
        .then(setHasPat)
        .catch(() => setHasPat(false));
      readDeviceMemorySnapshot()
        .then(setRamSnapshot)
        .catch(() => setRamSnapshot(null));
      getDeviceCapabilities()
        .then(setDeviceCaps)
        .catch(() => setDeviceCaps(null));
      readFreeDiskBytes()
        .then(setFreeDiskBytes)
        .catch(() => setFreeDiskBytes(null));
      if (initialRepoId) {
        handleInspectRepo(initialRepoId).catch(() => {});
      } else if (repos.length === 0 && !loadingRepos) {
        runSearch(query, sortBy, familyFilter).catch(() => {});
      }
    }, [visible, initialRepoId]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleSavePat = useCallback(async () => {
      const clean = patInput.trim();
      if (!clean) return;
      const ok = await saveHuggingFaceToken(clean);
      if (ok) {
        setHasPat(true);
        setPatInput('');
        setShowTokenBox(false);
        notifyAlert('Token Saved', 'Hugging Face token stored encrypted in Android Keystore.');
        if (selectedRepo) {
          handleInspectRepo(selectedRepo).catch(() => {});
        } else {
          runSearch(query).catch(() => {});
        }
      } else {
        notifyAlert('Couldn’t save token', 'Secure storage is unavailable.');
      }
    }, [handleInspectRepo, patInput, query, runSearch, selectedRepo]);

    const handleClearPat = useCallback(async () => {
      await clearHuggingFaceToken();
      setHasPat(false);
      setPatInput('');
      notifyAlert('Token removed', 'Hugging Face token removed from secure storage.');
    }, []);

    const handleOpenHfPage = useCallback((repoId: string) => {
      Linking.openURL(buildHfRepoPageUrl(repoId)).catch(() => {});
    }, []);

    const handleCloseDetails = useCallback(() => {
      setDetailsPayload(null);
    }, []);

    const handleSubmitSearch = useCallback(() => {
      runSearch(query, sortBy, familyFilter).catch(() => {});
    }, [familyFilter, query, runSearch, sortBy]);

    const handleBackToRepos = useCallback(() => {
      setSelectedRepo(null);
      setRepoMeta(null);
      setRepoFiles([]);
      setErrorText(null);
    }, []);

    const borderColor = theme.colors.border;
    const subBg = theme.colors.surfaceSubtle;
    const primaryInk = theme.colors.text;
    const secondaryInk = theme.colors.secondaryText;
    const solidBg = theme.colors.solidBg;
    const solidInk = theme.colors.solidInk;
    const numColumns = isTablet ? 2 : 1;

    const cardTheme = useMemo<ModelCardTheme>(
      () => ({
        iconWell: {
          backgroundColor: theme.colors.surfacePill,
          borderColor: theme.colors.border,
        },
        cardIdle: {
          backgroundColor: theme.colors.card,
          borderColor: theme.colors.border,
        },
        cardLoaded: {
          backgroundColor: theme.colors.surfaceActive,
          borderColor: theme.colors.borderActive,
        },
        pillSubtle: {
          backgroundColor: theme.colors.surfacePill,
          borderColor: theme.colors.border,
        },
        pillSolid: {
          backgroundColor: theme.colors.solidBg,
          borderColor: theme.colors.solidBg,
        },
        pillSolidText: {
          color: theme.colors.solidInk,
        },
        outlineButton: {
          backgroundColor: 'transparent',
          borderColor: theme.colors.borderStrong,
        },
        primaryText: { color: primaryInk },
        secondaryText: { color: secondaryInk },
        divider: { borderTopColor: theme.colors.divider },
        dotActive: { backgroundColor: theme.colors.solidInk },
        dotMuted: { backgroundColor: secondaryInk },
        errorBanner: {
          backgroundColor: theme.colors.surfacePill,
          borderColor: theme.colors.borderStrong,
        },
        lifecycleBoxLoaded: {
          backgroundColor: theme.colors.surfacePill,
          borderColor: theme.colors.border,
        },
      }),
      [primaryInk, secondaryInk, theme.colors],
    );

    const getOutlineBtnStyle = useCallback(
      ({ pressed }: { pressed: boolean }) => [
        styles.cardOutlineBtn,
        cardTheme.outlineButton,
        pressed ? styles.pressableDimmed : null,
      ],
      [cardTheme.outlineButton],
    );

    const renderRepoItem = useCallback(
      ({ item }: { item: HfModelRepoSummary }) => {
        const model = buildHfRepoModelInfo(item);
        const extraBadges = [
          `${item.downloads.toLocaleString()} ↓`,
          `${item.likes.toLocaleString()} ♥`,
          ...(item.gated ? ['GATED'] : []),
        ];
        return (
          <ModelCard
            model={model}
            isTablet={isTablet}
            isDark={isDark}
            primaryInk={primaryInk}
            mutedInk={secondaryInk}
            themeStyles={cardTheme}
            extraBadges={extraBadges}
            fileMetaText={item.repoId}
            onInfo={() => {
              setDetailsPayload({
                model,
                ramFit: null,
                compatBadge: item.compatibleFilesCount > 0 ? 'REPO' : 'CHECK FILES',
                compatBlockers: [],
                compatWarnings: [],
                hfMeta: {
                  repoId: item.repoId,
                  downloads: item.downloads,
                  likes: item.likes,
                  gated: item.gated,
                  lastModified: item.lastModified,
                  license: item.license,
                  pipelineTag: item.pipelineTag,
                  tags: item.tags,
                },
              });
            }}>
            <Pressable
              onPress={() => {
                handleInspectRepo(item.repoId).catch(() => {});
              }}
              accessibilityRole="button"
              accessibilityLabel={`View files in ${item.repoId}`}
              style={getOutlineBtnStyle}>
              <Text numberOfLines={1} style={[styles.cardOutlineText, cardTheme.primaryText]}>
                View Files →
              </Text>
            </Pressable>
          </ModelCard>
        );
      },
      [cardTheme, getOutlineBtnStyle, handleInspectRepo, isDark, isTablet, primaryInk, secondaryInk],
    );

    const renderFileItem = useCallback(
      ({ item }: { item: HfModelFileEntry }) => {
        const activeRepoId = selectedRepo || '';
        const model = buildHfFileModelInfo(activeRepoId, item, repoMeta || undefined);
        const fitInfo = item.sizeBytes
          ? evaluateModelFitFromSnapshot(ramSnapshot, {
              fileSizeBytes: item.sizeBytes,
              contextLength: Math.min(model.maxContextLength || 4096, 4096),
              isVision: model.supportsVision,
              isAudio: model.supportsAudio,
            })
          : null;
        const compat = evaluateRemoteModelCompatibility(
          {
            fileName: item.filename,
            sizeBytes: item.sizeBytes,
            supportedBackends: model.supportedBackends,
            maxContextLength: model.maxContextLength,
            supportsVision: model.supportsVision,
            supportsAudio: model.supportsAudio,
            isEmbedding: model.isEmbedding,
            isASR: model.isASR,
          },
          deviceCaps,
          ramSnapshot,
          freeDiskBytes,
        );
        const isHardBlocked = item.isRunnableOnLiteRtLm === false || compat.hardBlockDownload;
        const compatDetail = [...compat.blockers, ...compat.warnings].map((i) => i.message).join('\n') || null;
        const sizeLabel = formatBytes(item.sizeBytes, { zeroLabel: 'Unknown', compactMb: true });
        const triggerDownload = () => {
          onDownloadHfFile({ repoId: activeRepoId, file: item });
          onClose();
        };
        const handleDownloadPress = () => {
          if (isHardBlocked) {
            notifyAlert(
              'Incompatible Model',
              compat.blockers.map((b) => b.message).join('\n') ||
                'This file is not supported by LiteRT-LM 0.20.0.',
            );
            return;
          }
          if (fitInfo?.fit === 'wont_fit') {
            notifyAlert(
              'Low Device RAM Warning',
              fitInfo.reason || 'This model likely exceeds safe free RAM on your device.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Download Anyway', onPress: triggerDownload },
              ],
            );
            return;
          }
          triggerDownload();
        };
        return (
          <ModelCard
            model={model}
            isTablet={isTablet}
            isDark={isDark}
            primaryInk={primaryInk}
            mutedInk={secondaryInk}
            themeStyles={cardTheme}
            sizeLabel={sizeLabel}
            ramFitLevel={isHardBlocked ? 'unknown' : fitInfo?.fit ?? 'unknown'}
            compatBadge={compat.badgeLabel}
            compatDetail={compatDetail}
            onCompatBadgePress={
              compatDetail
                ? () => notifyAlert(`${model.name} · Compatibility`, compatDetail)
                : undefined
            }
            fileMetaText={item.filename}
            onInfo={() => {
              setDetailsPayload({
                model,
                ramFit: fitInfo,
                compatBadge: compat.badgeLabel || compat.verdict,
                compatBlockers: compat.blockers,
                compatWarnings: compat.warnings,
                hfMeta: {
                  repoId: activeRepoId,
                  downloads: repoMeta?.downloads,
                  likes: repoMeta?.likes,
                  gated: repoMeta?.gated,
                  lastModified: repoMeta?.lastModified,
                  license: repoMeta?.license,
                  pipelineTag: repoMeta?.pipelineTag,
                  baseModel: repoMeta?.baseModel,
                  tags: repoMeta?.tags,
                },
              });
            }}>
            <Pressable
              disabled={isHardBlocked}
              onPress={handleDownloadPress}
              accessibilityRole="button"
              accessibilityLabel={`Download ${model.name}`}
              style={[
                styles.cardOutlineBtn,
                cardTheme.outlineButton,
                isHardBlocked ? styles.actionBtnDisabled : null,
              ]}>
              <DownloadIcon color={primaryInk} size={17} />
              <Text numberOfLines={1} style={[styles.cardOutlineText, cardTheme.primaryText]}>
                {isHardBlocked ? 'Unsupported' : `Download · ${sizeLabel}`}
              </Text>
            </Pressable>
          </ModelCard>
        );
      },
      [
        cardTheme,
        deviceCaps,
        freeDiskBytes,
        isDark,
        isTablet,
        onClose,
        onDownloadHfFile,
        primaryInk,
        ramSnapshot,
        repoMeta,
        secondaryInk,
        selectedRepo,
      ],
    );

    const tokenChipStyle = hasPat ? { borderColor: solidBg } : undefined;

    return (
      <>
        <FrostedModalSheet
          visible={visible}
          onDismiss={onClose}
          title="Hugging Face Hub"
          subtitle="LiteRT-LM (.litertlm) model discovery"
          closeAccessibilityLabel="Close Hugging Face Hub"
          tabletMaxWidth={880}
          maxHeightRatio={isTablet ? 0.86 : 0.88}
          unmountWhenHidden
          fillHeight
          contentStyle={styles.sheetContent}
          headerRightSlot={
            <SelectableChip
              label={hasPat ? 'HF PAT ✓' : 'HF Token'}
              selected={false}
              variant="outline"
              compact
              onPress={() => setShowTokenBox((v) => !v)}
              style={tokenChipStyle}
            />
          }>
          {showTokenBox ? (
            <View style={[styles.tokenBox, { borderColor, backgroundColor: subBg }]}>
              <Text style={[styles.tokenHint, { color: secondaryInk }]}>
                Stored encrypted with Android Keystore AES-256-GCM for gated repos (e.g. Gemma).
              </Text>
              <View style={styles.row}>
                <TextInput
                  value={patInput}
                  onChangeText={setPatInput}
                  placeholder="hf_..."
                  placeholderTextColor={secondaryInk}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, { color: primaryInk, borderColor }]}
                />
                <Pressable
                  onPress={handleSavePat}
                  style={[styles.actionBtn, { backgroundColor: solidBg }]}>
                  <Text style={[styles.actionBtnText, { color: solidInk }]}>Save</Text>
                </Pressable>
                {hasPat ? (
                  <SelectableChip
                    label="Clear"
                    variant="outline"
                    compact
                    onPress={handleClearPat}
                  />
                ) : null}
              </View>
            </View>
          ) : null}

          <View style={styles.row}>
            <TextInput
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={handleSubmitSearch}
              placeholder="Search LiteRT-LM (e.g. gemma, qwen, owner/repo)"
              placeholderTextColor={secondaryInk}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { color: primaryInk, borderColor }]}
            />
            <Pressable
              onPress={handleSubmitSearch}
              style={[styles.actionBtn, { backgroundColor: solidBg }]}>
              <Text style={[styles.actionBtnText, { color: solidInk }]}>Search</Text>
            </Pressable>
          </View>

          {!selectedRepo ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filtersScroll}
              contentContainerStyle={styles.filtersRow}>
              {SORT_OPTIONS.map((opt) => (
                <SelectableChip
                  key={opt.key}
                  testID={`hf-sort-${opt.key}`}
                  label={opt.label}
                  selected={sortBy === opt.key}
                  compact
                  onPress={() => {
                    setSortBy(opt.key);
                    runSearch(query, opt.key, familyFilter).catch(() => {});
                  }}
                />
              ))}
              {FAMILY_OPTIONS.map((opt) => (
                <SelectableChip
                  key={opt.key}
                  testID={`hf-family-${opt.key}`}
                  label={opt.label}
                  selected={familyFilter === opt.key}
                  compact
                  onPress={() => {
                    setFamilyFilter(opt.key);
                    runSearch(query, sortBy, opt.key).catch(() => {});
                  }}
                />
              ))}
            </ScrollView>
          ) : null}

          {errorText ? (
            <Text style={[styles.errorText, { color: primaryInk }]}>
              {errorText}
            </Text>
          ) : null}

          {selectedRepo ? (
            <View style={styles.sectionWrap}>
              <View style={styles.row}>
                <SelectableChip
                  label="← Back"
                  variant="outline"
                  compact
                  onPress={handleBackToRepos}
                />
                <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.repoHeaderTitle, { color: primaryInk }]}>
                  {selectedRepo}
                </Text>
                <SelectableChip
                  testID="hf-open-repo-link-btn"
                  label="Open HF Page"
                  variant="outline"
                  compact
                  onPress={() => handleOpenHfPage(selectedRepo)}
                />
              </View>
              {loadingFiles ? (
                <ActivityIndicator style={styles.loader} color={primaryInk} />
              ) : (
                <FlatList
                  key={`hf-files-${numColumns}`}
                  data={repoFiles}
                  numColumns={numColumns}
                  columnWrapperStyle={isTablet ? styles.tabletColumnRow : undefined}
                  contentContainerStyle={styles.listContent}
                  keyExtractor={(f) => f.filename}
                  renderItem={renderFileItem}
                  ListEmptyComponent={
                    <EmptyStateView
                      title="No model binaries found"
                      subtitle="No .litertlm or .task files were listed in this repository."
                    />
                  }
                />
              )}
            </View>
          ) : loadingRepos ? (
            <ActivityIndicator style={styles.loader} color={primaryInk} />
          ) : (
            <FlatList
              key={`hf-repos-${numColumns}`}
              data={repos}
              numColumns={numColumns}
              columnWrapperStyle={isTablet ? styles.tabletColumnRow : undefined}
              contentContainerStyle={styles.listContent}
              keyExtractor={(r) => r.repoId}
              renderItem={renderRepoItem}
              ListEmptyComponent={
                <EmptyStateView
                  title="No matching repositories"
                  subtitle='No LiteRT-LM repositories matched. Try clearing search, picking another family, or entering owner/repo.'
                />
              }
            />
          )}
        </FrostedModalSheet>

        <ModelDetailsModal
          visible={!!detailsPayload}
          model={detailsPayload?.model ?? null}
          ramFit={detailsPayload?.ramFit ?? null}
          compatBadge={detailsPayload?.compatBadge ?? null}
          compatBlockers={detailsPayload?.compatBlockers}
          compatWarnings={detailsPayload?.compatWarnings}
          deviceCaps={deviceCaps}
          hfMeta={detailsPayload?.hfMeta ?? null}
          onClose={handleCloseDetails}
          onOpenHfPage={handleOpenHfPage}
        />
      </>
    );
  },
);

const styles = StyleSheet.create({
  sheetContent: {
    paddingHorizontal: 16,
    gap: 12,
  },
  tokenBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  tokenHint: {
    fontSize: 11.5,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
  },
  actionBtn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  actionBtnDisabled: {
    opacity: 0.35,
  },
  actionBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 12.5,
  },
  sectionWrap: {
    flex: 1,
    gap: 10,
  },
  repoHeaderTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: '700',
  },
  loader: {
    marginVertical: 24,
  },
  filtersScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  filtersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
  },
  listContent: {
    gap: 12,
    paddingTop: 4,
    paddingBottom: 16,
  },
  tabletColumnRow: {
    justifyContent: 'space-between',
    gap: 14,
  },
  cardOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  cardOutlineText: {
    fontSize: 13,
    fontWeight: '600',
  },
  pressableDimmed: {
    opacity: 0.72,
  },
});

export default HfHubBrowserModal;
