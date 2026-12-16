import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { notifyAlert } from '../services/appNotificationService';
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

function fitBadgeStyle(fit: MemoryFitLevel): { label: string; color: string; bg: string } | null {
  switch (fit) {
    case 'fits':
      return { label: 'Fits RAM', color: '#22C55E', bg: 'rgba(34,197,94,0.14)' };
    case 'tight':
      return { label: 'Tight RAM', color: '#F59E0B', bg: 'rgba(245,158,11,0.14)' };
    case 'wont_fit':
      return { label: 'Too Large', color: '#EF4444', bg: 'rgba(239,68,68,0.16)' };
    default:
      return null;
  }
}

function formatBytesShort(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Unknown size';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

const HfHubBrowserModal: React.FC<HfHubBrowserModalProps> = memo(
  ({ visible, onClose, initialRepoId, onDownloadHfFile }) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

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
        notifyAlert('Save Failed', 'Keystore encryption unavailable in this environment.');
      }
    }, [handleInspectRepo, patInput, query, runSearch, selectedRepo]);

    const handleClearPat = useCallback(async () => {
      await clearHuggingFaceToken();
      setHasPat(false);
      setPatInput('');
      notifyAlert('Token Cleared', 'Hugging Face token removed from Android Keystore.');
    }, []);

    const borderColor = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(17,24,39,0.12)';
    const subBg = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(17,24,39,0.04)';

    return (
      <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: colors.background, borderColor }]}>
            <View style={styles.header}>
              <View style={styles.headerTextCol}>
                <Text style={[styles.title, { color: colors.text }]}>Hugging Face Hub</Text>
                <Text style={[styles.subtitle, { color: colors.secondaryText }]}>
                  LiteRT-LM (.litertlm / .task) model discovery
                </Text>
              </View>
              <Pressable
                onPress={() => setShowTokenBox((v) => !v)}
                style={[styles.pillBtn, { borderColor, backgroundColor: subBg }]}
              >
                <Text style={[styles.pillBtnText, { color: hasPat ? colors.primary : colors.text }]}>
                  {hasPat ? 'HF PAT ✓' : 'HF Token'}
                </Text>
              </Pressable>
              <Pressable onPress={onClose} style={[styles.pillBtn, { borderColor, backgroundColor: subBg }]}>
                <Text style={[styles.pillBtnText, { color: colors.text }]}>Close</Text>
              </Pressable>
            </View>

            {showTokenBox ? (
              <View style={[styles.tokenBox, { borderColor, backgroundColor: subBg }]}>
                <Text style={[styles.tokenHint, { color: colors.secondaryText }]}>
                  Stored encrypted with Android Keystore AES-256-GCM for gated repos (e.g. Gemma).
                </Text>
                <View style={styles.row}>
                  <TextInput
                    value={patInput}
                    onChangeText={setPatInput}
                    placeholder="hf_..."
                    placeholderTextColor={colors.secondaryText}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, { color: colors.text, borderColor }]}
                  />
                  <Pressable
                    onPress={handleSavePat}
                    style={[styles.actionBtn, { backgroundColor: colors.primary }]}
                  >
                    <Text style={styles.actionBtnText}>Save</Text>
                  </Pressable>
                  {hasPat ? (
                    <Pressable onPress={handleClearPat} style={[styles.pillBtn, { borderColor }]}>
                      <Text style={[styles.pillBtnText, { color: colors.error || '#FF453A' }]}>Clear</Text>
                    </Pressable>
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
                placeholderTextColor={colors.secondaryText}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, { color: colors.text, borderColor }]}
              />
              <Pressable
                onPress={() => {
                  runSearch(query, sortBy, familyFilter).catch(() => {});
                }}
                style={[styles.actionBtn, { backgroundColor: colors.primary }]}
              >
                <Text style={styles.actionBtnText}>Search</Text>
              </Pressable>
            </View>

            {!selectedRepo ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flexGrow: 0 }}
                contentContainerStyle={styles.filtersRow}
              >
                {SORT_OPTIONS.map((opt) => {
                  const active = sortBy === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      testID={`hf-sort-${opt.key}`}
                      onPress={() => {
                        setSortBy(opt.key);
                        runSearch(query, opt.key, familyFilter).catch(() => {});
                      }}
                      style={[
                        styles.pillBtn,
                        {
                          borderColor: active ? colors.primary : borderColor,
                          backgroundColor: active ? `${colors.primary}22` : subBg,
                        },
                      ]}
                    >
                      <Text style={[styles.pillBtnText, { color: active ? colors.primary : colors.text }]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
                {FAMILY_OPTIONS.map((opt) => {
                  const active = familyFilter === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      testID={`hf-family-${opt.key}`}
                      onPress={() => {
                        setFamilyFilter(opt.key);
                        runSearch(query, sortBy, opt.key).catch(() => {});
                      }}
                      style={[
                        styles.pillBtn,
                        {
                          borderColor: active ? colors.primary : borderColor,
                          backgroundColor: active ? `${colors.primary}22` : 'transparent',
                        },
                      ]}
                    >
                      <Text style={[styles.pillBtnText, { color: active ? colors.primary : colors.secondaryText }]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            {errorText ? (
              <Text style={[styles.errorText, { color: colors.error || '#FF453A' }]}>
                {errorText}
              </Text>
            ) : null}

            {selectedRepo ? (
              <View style={styles.sectionWrap}>
                <View style={styles.row}>
                  <Pressable
                    onPress={() => {
                      setSelectedRepo(null);
                      setRepoFiles([]);
                      setErrorText(null);
                    }}
                    style={[styles.pillBtn, { borderColor, backgroundColor: subBg }]}
                  >
                    <Text style={[styles.pillBtnText, { color: colors.text }]}>← Back</Text>
                  </Pressable>
                  <Text numberOfLines={1} style={[styles.repoHeaderTitle, { color: colors.text }]}>
                    {selectedRepo}
                  </Text>
                  <Pressable
                    testID="hf-open-repo-link-btn"
                    onPress={() => {
                      Linking.openURL(buildHfRepoPageUrl(selectedRepo)).catch(() => {});
                    }}
                    style={[styles.pillBtn, { borderColor, backgroundColor: subBg }]}
                  >
                    <Text style={[styles.pillBtnText, { color: colors.primary }]}>Open HF Page</Text>
                  </Pressable>
                </View>
                {loadingFiles ? (
                  <ActivityIndicator style={styles.loader} color={colors.primary} />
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
                      const badge = fitInfo ? fitBadgeStyle(fitInfo.fit) : null;
                      const triggerDownload = () => {
                        onDownloadHfFile({ repoId: selectedRepo, file: item });
                        onClose();
                      };
                      return (
                        <View style={[styles.card, { borderColor, backgroundColor: subBg }]}>
                          <View style={styles.cardMain}>
                            <Text numberOfLines={1} style={[styles.cardTitle, { color: colors.text }]}>
                              {item.filename}
                            </Text>
                            <View style={styles.metaFitRow}>
                              <Text style={[styles.cardMeta, { color: colors.secondaryText }]}>
                                {formatBytesShort(item.sizeBytes)} · {item.extension}
                              </Text>
                              {badge ? (
                                <View style={[styles.fitBadge, { backgroundColor: badge.bg }]}>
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
                            style={[styles.actionBtn, { backgroundColor: colors.primary }]}
                          >
                            <Text style={styles.actionBtnText}>Download</Text>
                          </Pressable>
                        </View>
                      );
                    }}
                  />
                )}
              </View>
            ) : loadingRepos ? (
              <ActivityIndicator style={styles.loader} color={colors.primary} />
            ) : (
              <FlatList
                data={repos}
                keyExtractor={(r) => r.repoId}
                renderItem={({ item }) => (
                  <Pressable
                    onPress={() => {
                      handleInspectRepo(item.repoId).catch(() => {});
                    }}
                    style={[styles.card, { borderColor, backgroundColor: subBg }]}
                  >
                    <View style={styles.cardMain}>
                      <Text numberOfLines={1} style={[styles.cardTitle, { color: colors.text }]}>
                        {item.repoId}
                      </Text>
                      <Text style={[styles.cardMeta, { color: colors.secondaryText }]}>
                        {item.downloads.toLocaleString()} downloads · {item.likes} likes
                        {item.gated ? ' · Gated' : ''}
                      </Text>
                    </View>
                    <Text style={[styles.inspectLabel, { color: colors.primary }]}>Files →</Text>
                  </Pressable>
                )}
                ListEmptyComponent={
                  <Text style={[styles.emptyText, { color: colors.secondaryText }]}>
                    No LiteRT-LM repositories matched. Try &quot;litert&quot; or enter an owner/repo ID.
                  </Text>
                }
              />
            )}
          </View>
        </View>
      </Modal>
    );
  },
);

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    height: '82%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
  },
  pillBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  pillBtnText: {
    fontSize: 12,
    fontWeight: '600',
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
    color: '#FFFFFF',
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
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  fitBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
});

export default HfHubBrowserModal;
