import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { notifyAlert } from '../services/appNotificationService';
import {
  clearHuggingFaceToken,
  fetchHuggingFaceRepoFiles,
  hasHuggingFaceToken,
  HfHubError,
  type HfModelFileEntry,
  type HfModelRepoSummary,
  saveHuggingFaceToken,
  searchHuggingFaceLiteRtModels,
} from '../services/hfHubService';

interface HfHubBrowserModalProps {
  visible: boolean;
  onClose: () => void;
  onDownloadHfFile: (params: {
    repoId: string;
    file: HfModelFileEntry;
  }) => void;
}

function formatBytesShort(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Unknown size';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

const HfHubBrowserModal: React.FC<HfHubBrowserModalProps> = memo(
  ({ visible, onClose, onDownloadHfFile }) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

    const [query, setQuery] = useState('litertlm');
    const [repos, setRepos] = useState<HfModelRepoSummary[]>([]);
    const [loadingRepos, setLoadingRepos] = useState(false);
    const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
    const [repoFiles, setRepoFiles] = useState<HfModelFileEntry[]>([]);
    const [loadingFiles, setLoadingFiles] = useState(false);
    const [errorText, setErrorText] = useState<string | null>(null);

    const [hasPat, setHasPat] = useState(false);
    const [patInput, setPatInput] = useState('');
    const [showTokenBox, setShowTokenBox] = useState(false);

    useEffect(() => {
      if (!visible) return;
      hasHuggingFaceToken()
        .then(setHasPat)
        .catch(() => setHasPat(false));
    }, [visible]);

    const runSearch = useCallback(async (searchTerm: string) => {
      setLoadingRepos(true);
      setErrorText(null);
      setSelectedRepo(null);
      setRepoFiles([]);
      try {
        const res = await searchHuggingFaceLiteRtModels(searchTerm);
        setRepos(res);
      } catch (err: any) {
        if (err instanceof HfHubError && err.code === 'HF_AUTH_REQUIRED') {
          setShowTokenBox(true);
        }
        setErrorText(err?.message || 'Could not query Hugging Face Hub.');
      } finally {
        setLoadingRepos(false);
      }
    }, []);

    useEffect(() => {
      if (visible && repos.length === 0 && !loadingRepos) {
        runSearch(query).catch(() => {});
      }
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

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
        setErrorText(err?.message || `Failed to inspect ${repoId}`);
      } finally {
        setLoadingFiles(false);
      }
    }, []);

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
                  runSearch(query).catch(() => {});
                }}
                style={[styles.actionBtn, { backgroundColor: colors.primary }]}
              >
                <Text style={styles.actionBtnText}>Search</Text>
              </Pressable>
            </View>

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
                </View>
                {loadingFiles ? (
                  <ActivityIndicator style={styles.loader} color={colors.primary} />
                ) : (
                  <FlatList
                    data={repoFiles}
                    keyExtractor={(f) => f.filename}
                    renderItem={({ item }) => (
                      <View style={[styles.card, { borderColor, backgroundColor: subBg }]}>
                        <View style={styles.cardMain}>
                          <Text numberOfLines={1} style={[styles.cardTitle, { color: colors.text }]}>
                            {item.filename}
                          </Text>
                          <Text style={[styles.cardMeta, { color: colors.secondaryText }]}>
                            {formatBytesShort(item.sizeBytes)} · {item.extension}
                          </Text>
                        </View>
                        <Pressable
                          onPress={() => {
                            onDownloadHfFile({ repoId: selectedRepo, file: item });
                            onClose();
                          }}
                          style={[styles.actionBtn, { backgroundColor: colors.primary }]}
                        >
                          <Text style={styles.actionBtnText}>Download</Text>
                        </Pressable>
                      </View>
                    )}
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
});

export default HfHubBrowserModal;
