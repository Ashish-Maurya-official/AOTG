import React, { memo, useCallback, useEffect, useState } from 'react';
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
import { notifyAlert } from '../services/appNotificationService';
import FrostedModalSheet from './common/FrostedModalSheet';
import SelectableChip from './common/SelectableChip';
import EmptyStateView from './common/EmptyStateView';
import { formatBytes } from '../utils/formatters';
import {
  buildHfRepoPageUrl,
  clearHuggingFaceToken,
  fetchHuggingFaceRepoFiles,
  hasHuggingFaceToken,
  type HfFamilyFilter,
  HfHubError,
  type HfModelFileEntry,
  type HfModelRepoSummary,
  type HfSortOption,
  saveHuggingFaceToken,
  searchHuggingFaceLiteRtModels,
} from '../services/hfHubService';
import {
  evaluateModelFitFromSnapshot,
  readDeviceMemorySnapshot,
  type DeviceMemorySnapshot,
  type MemoryFitLevel,
} from '../services/memory/memoryBudget';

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

function fitBadgeStyle(
  fit: MemoryFitLevel,
  isDark: boolean,
): { label: string; color: string; bg: string; borderColor: string } | null {
  switch (fit) {
    case 'fits':
      return {
        label: 'Fits RAM',
        color: isDark ? '#FFFFFF' : '#09090B',
        bg: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(9,10,13,0.06)',
        borderColor: isDark ? 'rgba(255,255,255,0.32)' : 'rgba(9,10,13,0.26)',
      };
    case 'tight':
      return {
        label: 'May run slowly',
        color: isDark ? '#D4D4D8' : '#3F3F46',
        bg: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)',
        borderColor: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.16)',
      };
    case 'wont_fit':
      return {
        label: 'Too Large',
        color: isDark ? '#A1A1AA' : '#52525B',
        bg: 'transparent',
        borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.14)',
      };
    default:
      return null;
  }
}

const HfHubBrowserModal: React.FC<HfHubBrowserModalProps> = memo(
  ({ visible, onClose, initialRepoId, onDownloadHfFile }) => {
    const theme = useAppTheme();
    const isDark = theme.mode === 'dark';

    const [query, setQuery] = useState('litertlm');
    const [sortBy, setSortBy] = useState<HfSortOption>('downloads');
    const [familyFilter, setFamilyFilter] = useState<HfFamilyFilter>('all');
    const [repos, setRepos] = useState<HfModelRepoSummary[]>([]);
    const [loadingRepos, setLoadingRepos] = useState(false);
    const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
    const [repoFiles, setRepoFiles] = useState<HfModelFileEntry[]>([]);
    const [loadingFiles, setLoadingFiles] = useState(false);
    const [errorText, setErrorText] = useState<string | null>(null);

    const [hasPat, setHasPat] = useState(false);
    const [patInput, setPatInput] = useState('');
    const [showTokenBox, setShowTokenBox] = useState(false);
    const [ramSnapshot, setRamSnapshot] = useState<DeviceMemorySnapshot | null>(null);

    const runSearch = useCallback(
      async (
        searchTerm: string,
        nextSort: HfSortOption = sortBy,
        nextFamily: HfFamilyFilter = familyFilter,
      ) => {
        setLoadingRepos(true);
        setErrorText(null);
        setSelectedRepo(null);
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
      [familyFilter, sortBy],
    );

    const handleInspectRepo = useCallback(async (repoId: string) => {
      setSelectedRepo(repoId);
      setRepoFiles([]);
      setLoadingFiles(true);
      setErrorText(null);
      try {
        const res = await fetchHuggingFaceRepoFiles(repoId);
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

    useEffect(() => {
      if (!visible) return;
      hasHuggingFaceToken()
        .then(setHasPat)
        .catch(() => setHasPat(false));
      readDeviceMemorySnapshot()
        .then(setRamSnapshot)
        .catch(() => setRamSnapshot(null));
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

    const borderColor = theme.colors.border;
    const subBg = theme.colors.surfaceSubtle;
    const primaryInk = theme.colors.text;
    const secondaryInk = theme.colors.secondaryText;
    const solidBg = theme.colors.solidBg;
    const solidInk = theme.colors.solidInk;

    return (
      <FrostedModalSheet
        visible={visible}
        onDismiss={onClose}
        title="Hugging Face Hub"
        subtitle="LiteRT-LM (.litertlm / .task) model discovery"
        closeAccessibilityLabel="Close Hugging Face Hub"
        unmountWhenHidden
        fillHeight
        maxHeightRatio={0.84}
        contentStyle={styles.sheetContent}
        headerRightSlot={
          <SelectableChip
            label={hasPat ? 'HF PAT ✓' : 'HF Token'}
            selected={false}
            variant="outline"
            compact
            onPress={() => setShowTokenBox((v) => !v)}
            style={hasPat ? { borderColor: solidBg } : undefined}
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
            onSubmitEditing={() => {
              runSearch(query).catch(() => {});
            }}
            placeholder="Search repos (e.g. google/gemma, litert-community)"
            placeholderTextColor={secondaryInk}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, { color: primaryInk, borderColor }]}
          />
          <Pressable
            onPress={() => {
              runSearch(query, sortBy, familyFilter).catch(() => {});
            }}
            style={[styles.actionBtn, { backgroundColor: solidBg }]}>
            <Text style={[styles.actionBtnText, { color: solidInk }]}>Search</Text>
          </Pressable>
        </View>

        {!selectedRepo ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 0 }}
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
                onPress={() => {
                  setSelectedRepo(null);
                  setRepoFiles([]);
                  setErrorText(null);
                }}
              />
              <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.repoHeaderTitle, { color: primaryInk }]}>
                {selectedRepo}
              </Text>
              <SelectableChip
                testID="hf-open-repo-link-btn"
                label="Open HF Page"
                variant="outline"
                compact
                onPress={() => {
                  Linking.openURL(buildHfRepoPageUrl(selectedRepo)).catch(() => {});
                }}
              />
            </View>
            {loadingFiles ? (
              <ActivityIndicator style={styles.loader} color={primaryInk} />
            ) : (
              <FlatList
                data={repoFiles}
                keyExtractor={(f) => f.filename}
                renderItem={({ item }) => {
                  const fitInfo = item.sizeBytes
                    ? evaluateModelFitFromSnapshot(ramSnapshot, {
                        fileSizeBytes: item.sizeBytes,
                        contextLength: 4096,
                        isVision: /vision|vl|gemma-?4|gemma-?3n/i.test(item.filename),
                      })
                    : null;
                  const badge = fitInfo ? fitBadgeStyle(fitInfo.fit, isDark) : null;
                  const triggerDownload = () => {
                    onDownloadHfFile({ repoId: selectedRepo, file: item });
                    onClose();
                  };
                  return (
                    <View style={[styles.card, { borderColor, backgroundColor: subBg }]}>
                      <View style={styles.cardMain}>
                        <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.cardTitle, { color: primaryInk }]}>
                          {item.filename}
                        </Text>
                        <View style={styles.metaFitRow}>
                          <Text style={[styles.cardMeta, { color: secondaryInk }]}>
                            {formatBytes(item.sizeBytes, { zeroLabel: 'Unknown size', compactMb: true })} · {item.extension}
                          </Text>
                          {badge ? (
                            <View style={[styles.fitBadge, { backgroundColor: badge.bg, borderColor: badge.borderColor }]}>
                              <Text style={[styles.fitBadgeText, { color: badge.color }]}>
                                {badge.label}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      </View>
                      <Pressable
                        onPress={() => {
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
                        }}
                        style={[styles.actionBtn, { backgroundColor: solidBg }]}>
                        <Text style={[styles.actionBtnText, { color: solidInk }]}>Download</Text>
                      </Pressable>
                    </View>
                  );
                }}
              />
            )}
          </View>
        ) : loadingRepos ? (
          <ActivityIndicator style={styles.loader} color={primaryInk} />
        ) : (
          <FlatList
            data={repos}
            keyExtractor={(r) => r.repoId}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => {
                  handleInspectRepo(item.repoId).catch(() => {});
                }}
                style={[styles.card, { borderColor, backgroundColor: subBg }]}>
                <View style={styles.cardMain}>
                  <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.cardTitle, { color: primaryInk }]}>
                    {item.repoId}
                  </Text>
                  <Text style={[styles.cardMeta, { color: secondaryInk }]}>
                    {item.downloads.toLocaleString()} downloads · {item.likes} likes
                    {item.gated ? ' · Gated' : ''}
                  </Text>
                </View>
                <Text style={[styles.inspectLabel, { color: primaryInk }]}>Files →</Text>
              </Pressable>
            )}
            ListEmptyComponent={
              <EmptyStateView
                title="No matching repositories"
                subtitle='No LiteRT-LM repositories matched. Try "litert" or enter an owner/repo ID.'
              />
            }
          />
        )}
      </FrostedModalSheet>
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
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 8,
  },
  cardMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  cardMeta: {
    fontSize: 11.5,
  },
  inspectLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  emptyText: {
    textAlign: 'center',
    marginTop: 24,
    fontSize: 13,
  },
  filtersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
  },
  metaFitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  fitBadge: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  fitBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
});

export default HfHubBrowserModal;
