import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import { useTheme } from '../theme/ThemeProvider';
import { RootState } from '../store/store';
import {
  AVAILABLE_MODELS,
  type BackendType,
  type ModelInfo,
  unloadModel,
} from '../store/slices/llmSlice';
import LLMService, {
  resolveBackendChain,
  type ThermalStatusInfo,
} from '../services/llmService';
import {
  acquireScreenKeepAwake,
  purgeNativeAllocatorWithStats,
  readDeviceDiagnostics,
  readDeviceMemorySnapshot,
  readFreeDiskBytes,
  releaseScreenKeepAwake,
  type DeviceMemorySnapshot,
} from '../services/memory/memoryBudget';
import {
  BENCHMARK_PRESETS,
  type BenchmarkHistoryEntry,
  type BenchmarkPresetId,
  clearBenchmarkHistory,
  loadBenchmarkHistory,
  sanitizeBenchmarkTokenCount,
  saveBenchmarkRun,
} from '../services/benchmarkHistoryService';
import type { DeviceDiagnosticsResult } from '../native/turbo_modules/Memory/NativeMemory';
import { notifyAlert } from '../services/appNotificationService';
import { CloseIcon } from './SharedIcons';
import ReloadIcon from '../static/images/SVG/ReloadIcon';

export interface DiagnosticsBenchmarkModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: 'benchmarks' | 'diagnostics';
}

function fmtGB(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtMB(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const DiagnosticsBenchmarkModal: React.FC<DiagnosticsBenchmarkModalProps> = ({
  visible,
  onClose,
  initialTab = 'benchmarks',
}) => {
  const dispatch = useDispatch();
  const insets = useSafeAreaInsets();
  const { colors, mode: themeMode } = useTheme();
  const isDark = themeMode === 'dark';

  const modelStatuses = useSelector((state: RootState) => state.llm.modelStatuses);
  const customModels = useSelector((state: RootState) => state.llm.customModels);
  const loadedModelId = useSelector((state: RootState) => state.llm.loadedModelId);
  const preferredBackend = useSelector((state: RootState) => state.llm.preferredBackend);
  const contextCap = useSelector(
    (state: RootState) => state.llm.inferencePrefs?.contextCap || 4096,
  );
  const thermalGuard = useSelector(
    (state: RootState) => state.llm.inferencePrefs?.thermalGuard ?? true,
  );

  const [activeTab, setActiveTab] = useState<'benchmarks' | 'diagnostics'>(initialTab);
  const [selectedBenchModelId, setSelectedBenchModelId] = useState<string>('');
  const [selectedBenchBackend, setSelectedBenchBackend] = useState<BackendType>('AUTO');
  const [presetId, setPresetId] = useState<BenchmarkPresetId>('balanced');
  const [customPrefill, setCustomPrefill] = useState('128');
  const [customDecode, setCustomDecode] = useState('64');
  const [isRunningBenchmark, setIsRunningBenchmark] = useState(false);
  const [history, setHistory] = useState<BenchmarkHistoryEntry[]>([]);

  const [diagnostics, setDiagnostics] = useState<DeviceDiagnosticsResult | null>(null);
  const [memSnapshot, setMemSnapshot] = useState<DeviceMemorySnapshot | null>(null);
  const [freeDiskBytes, setFreeDiskBytes] = useState<number | null>(null);
  const [thermalInfo, setThermalInfo] = useState<ThermalStatusInfo | null>(null);
  const [isRefreshingDiag, setIsRefreshingDiag] = useState(false);
  const [purgeSummary, setPurgeSummary] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
    }
  }, [initialTab, visible]);

  const downloadedChatModels = useMemo<ModelInfo[]>(() => {
    const all = [...AVAILABLE_MODELS, ...(customModels || [])];
    return all.filter((m) => {
      if (m.isEmbedding || m.isASR || m.isOCR || m.isExperimental || m.isDraftModel) {
        return false;
      }
      const st = modelStatuses[m.id]?.status;
      return st === 'downloaded' || st === 'loaded';
    });
  }, [customModels, modelStatuses]);

  useEffect(() => {
    if (!visible) return;
    if (
      !selectedBenchModelId ||
      !downloadedChatModels.some((m) => m.id === selectedBenchModelId)
    ) {
      const preferred =
        downloadedChatModels.find((m) => m.id === loadedModelId) || downloadedChatModels[0];
      setSelectedBenchModelId(preferred?.id || '');
    }
  }, [downloadedChatModels, loadedModelId, selectedBenchModelId, visible]);

  const selectedModel = useMemo(
    () => downloadedChatModels.find((m) => m.id === selectedBenchModelId) || downloadedChatModels[0] || null,
    [downloadedChatModels, selectedBenchModelId],
  );

  const backendOptions = useMemo<BackendType[]>(() => {
    if (!selectedModel) return ['AUTO', 'GPU', 'CPU'];
    const base: BackendType[] = ['AUTO'];
    for (const b of selectedModel.supportedBackends) {
      if (!base.includes(b)) base.push(b);
    }
    return base;
  }, [selectedModel]);

  useEffect(() => {
    if (!backendOptions.includes(selectedBenchBackend)) {
      setSelectedBenchBackend('AUTO');
    }
  }, [backendOptions, selectedBenchBackend]);

  const refreshDiagnostics = useCallback(async () => {
    setIsRefreshingDiag(true);
    try {
      const [diag, mem, disk, thermal] = await Promise.all([
        readDeviceDiagnostics().catch(() => null),
        readDeviceMemorySnapshot().catch(() => null),
        readFreeDiskBytes().catch(() => null),
        typeof LLMService.getThermalStatus === 'function'
          ? LLMService.getThermalStatus().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!isMountedRef.current) return;
      setDiagnostics(diag);
      setMemSnapshot(mem);
      setFreeDiskBytes(disk);
      setThermalInfo(thermal);
    } finally {
      if (isMountedRef.current) {
        setIsRefreshingDiag(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    setPurgeSummary(null);
    loadBenchmarkHistory()
      .then((list) => {
        if (isMountedRef.current) setHistory(list);
      })
      .catch(() => {});
    refreshDiagnostics();
  }, [refreshDiagnostics, visible]);

  useEffect(() => {
    if (!isRunningBenchmark) return;
    acquireScreenKeepAwake().catch(() => {});
    return () => {
      releaseScreenKeepAwake().catch(() => {});
    };
  }, [isRunningBenchmark]);

  const handleRunBenchmark = useCallback(async () => {
    if (!selectedModel || isRunningBenchmark) return;
    const modelPath = modelStatuses[selectedModel.id]?.localPath || selectedModel.fileName;
    const chosenPref = selectedBenchBackend || preferredBackend;
    const concreteBackend =
      resolveBackendChain(modelPath, chosenPref as BackendType, selectedModel.supportedBackends)[0] ||
      'CPU';
    const presetObj = BENCHMARK_PRESETS.find((p) => p.id === presetId);
    const prefillTokens =
      presetId === 'custom'
        ? sanitizeBenchmarkTokenCount(customPrefill, 128)
        : presetObj?.prefillTokens ?? 64;
    const decodeTokens =
      presetId === 'custom'
        ? sanitizeBenchmarkTokenCount(customDecode, 64)
        : presetObj?.decodeTokens ?? 64;
    const maxTokens = Math.min(contextCap, selectedModel.maxContextLength || contextCap);

    setIsRunningBenchmark(true);
    try {
      if (loadedModelId) {
        await LLMService.stopGeneration?.().catch(() => {});
        await LLMService.unloadModel?.().catch(() => {});
        dispatch(unloadModel());
      }
      const res = await LLMService.runBenchmark({
        modelPath,
        backend: concreteBackend,
        prefillTokens,
        decodeTokens,
        maxTokens,
      });
      const updated = await saveBenchmarkRun({
        modelId: selectedModel.id,
        modelName: selectedModel.name,
        backend: concreteBackend,
        presetId,
        prefillTokens,
        decodeTokens,
        maxTokens,
        prefillTokPerSec: res.lastPrefillTokensPerSecond || 0,
        decodeTokPerSec: res.lastDecodeTokensPerSecond || 0,
        ttftMs: Math.round((res.timeToFirstTokenInSecond || 0) * 1000),
      });
      if (isMountedRef.current) {
        setHistory(updated);
      }
      await refreshDiagnostics();
    } catch (err: any) {
      notifyAlert('Benchmark Failed', err?.message || 'Native benchmark unavailable on this model.');
    } finally {
      if (isMountedRef.current) {
        setIsRunningBenchmark(false);
      }
    }
  }, [
    contextCap,
    customDecode,
    customPrefill,
    dispatch,
    isRunningBenchmark,
    loadedModelId,
    modelStatuses,
    preferredBackend,
    presetId,
    refreshDiagnostics,
    selectedBenchBackend,
    selectedModel,
  ]);

  const handleClearHistory = useCallback(async () => {
    await clearBenchmarkHistory();
    setHistory([]);
  }, []);

  const handlePurgeAllocator = useCallback(async () => {
    const res = await purgeNativeAllocatorWithStats();
    if (res) {
      setPurgeSummary(
        res.purged
          ? `Native heap: ${fmtMB(res.nativeHeapBeforeBytes)} → ${fmtMB(res.nativeHeapAfterBytes)}`
          : `Purge attempted (heap now ${fmtMB(res.nativeHeapAfterBytes)})`,
      );
    } else {
      setPurgeSummary('Allocator purge is only supported on Android native builds.');
    }
    await refreshDiagnostics();
  }, [refreshDiagnostics]);

  if (!visible) return null;

  const totalRam = diagnostics?.totalRamBytes || memSnapshot?.totalBytes || 0;
  const availRam = diagnostics?.availableRamBytes || memSnapshot?.availableBytes || 0;
  const usedPct =
    totalRam > 0 ? Math.min(100, Math.max(0, Math.round(((totalRam - availRam) / totalRam) * 100))) : 0;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.container,
          {
            backgroundColor: colors.background,
            paddingTop: Math.max(insets.top + 8, 16),
            paddingBottom: Math.max(insets.bottom + 12, 16),
          },
        ]}
      >
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={styles.headerTitleCol}>
            <Text style={[styles.headerTitle, { color: colors.text }]}>
              Benchmarks &amp; Diagnostics
            </Text>
            <Text style={[styles.headerSub, { color: colors.secondaryText }]}>
              LiteRT-LM native profiling · Keep-awake enabled during runs
            </Text>
          </View>
          <Pressable
            testID="diag-close-btn"
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close Diagnostics"
            style={[styles.closeBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
          >
            <CloseIcon color={colors.text} size={15} />
          </Pressable>
        </View>

        {/* Segmented Tab Switcher */}
        <View style={[styles.tabBar, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Pressable
            testID="diag-tab-benchmarks"
            onPress={() => setActiveTab('benchmarks')}
            style={[
              styles.tabItem,
              activeTab === 'benchmarks' ? { backgroundColor: colors.primary } : null,
            ]}
          >
            <Text
              style={[
                styles.tabLabel,
                { color: activeTab === 'benchmarks' ? '#FFFFFF' : colors.secondaryText },
              ]}
            >
              Benchmarks
            </Text>
          </Pressable>
          <Pressable
            testID="diag-tab-diagnostics"
            onPress={() => setActiveTab('diagnostics')}
            style={[
              styles.tabItem,
              activeTab === 'diagnostics' ? { backgroundColor: colors.primary } : null,
            ]}
          >
            <Text
              style={[
                styles.tabLabel,
                { color: activeTab === 'diagnostics' ? '#FFFFFF' : colors.secondaryText },
              ]}
            >
              Device Diagnostics
            </Text>
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {activeTab === 'benchmarks' ? (
            <>
              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <Text style={[styles.sectionTitle, { color: colors.text }]}>Target Model</Text>
                {downloadedChatModels.length === 0 ? (
                  <Text style={[styles.emptyHint, { color: colors.secondaryText }]}>
                    Download at least one chat model first to run native benchmarks.
                  </Text>
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.pillsWrap}
                  >
                    {downloadedChatModels.map((m) => {
                      const active = selectedModel?.id === m.id;
                      return (
                        <Pressable
                          key={m.id}
                          onPress={() => setSelectedBenchModelId(m.id)}
                          style={[
                            styles.pillBtn,
                            {
                              borderColor: active ? colors.primary : colors.border,
                              backgroundColor: active
                                ? (isDark ? 'rgba(255,255,255,0.12)' : 'rgba(17,24,39,0.08)')
                                : 'transparent',
                            },
                          ]}
                        >
                          <Text style={[styles.pillText, { color: colors.text }]}>
                            {m.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                )}

                <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 6 }]}>Backend</Text>
                <View style={styles.pillsRow}>
                  {backendOptions.map((backend) => {
                    const active = selectedBenchBackend === backend;
                    return (
                      <Pressable
                        key={backend}
                        onPress={() => setSelectedBenchBackend(backend)}
                        style={[
                          styles.pillBtn,
                          {
                            borderColor: active ? colors.primary : colors.border,
                            backgroundColor: active
                              ? (isDark ? 'rgba(255,255,255,0.12)' : 'rgba(17,24,39,0.08)')
                              : 'transparent',
                          },
                        ]}
                      >
                        <Text style={[styles.pillText, { color: colors.text }]}>{backend}</Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 6 }]}>
                  Workload Preset
                </Text>
                <View style={styles.pillsRow}>
                  {BENCHMARK_PRESETS.map((p) => {
                    const active = presetId === p.id;
                    return (
                      <Pressable
                        key={p.id}
                        testID={`bench-preset-${p.id}`}
                        onPress={() => setPresetId(p.id)}
                        style={[
                          styles.pillBtn,
                          {
                            borderColor: active ? colors.primary : colors.border,
                            backgroundColor: active
                              ? (isDark ? 'rgba(255,255,255,0.12)' : 'rgba(17,24,39,0.08)')
                              : 'transparent',
                          },
                        ]}
                      >
                        <Text style={[styles.pillText, { color: colors.text }]}>
                          {p.label} ({p.prefillTokens}/{p.decodeTokens})
                        </Text>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    testID="bench-preset-custom"
                    onPress={() => setPresetId('custom')}
                    style={[
                      styles.pillBtn,
                      {
                        borderColor: presetId === 'custom' ? colors.primary : colors.border,
                        backgroundColor:
                          presetId === 'custom'
                            ? (isDark ? 'rgba(255,255,255,0.12)' : 'rgba(17,24,39,0.08)')
                            : 'transparent',
                      },
                    ]}
                  >
                    <Text style={[styles.pillText, { color: colors.text }]}>Custom</Text>
                  </Pressable>
                </View>

                {presetId === 'custom' ? (
                  <View style={styles.customInputsRow}>
                    <View style={styles.customInputCol}>
                      <Text style={[styles.miniLabel, { color: colors.secondaryText }]}>Prefill Tokens</Text>
                      <TextInput
                        value={customPrefill}
                        onChangeText={setCustomPrefill}
                        keyboardType="number-pad"
                        style={[styles.numInput, { color: colors.text, borderColor: colors.border }]}
                      />
                    </View>
                    <View style={styles.customInputCol}>
                      <Text style={[styles.miniLabel, { color: colors.secondaryText }]}>Decode Tokens</Text>
                      <TextInput
                        value={customDecode}
                        onChangeText={setCustomDecode}
                        keyboardType="number-pad"
                        style={[styles.numInput, { color: colors.text, borderColor: colors.border }]}
                      />
                    </View>
                  </View>
                ) : null}

                <Pressable
                  testID="run-benchmark-suite-btn"
                  disabled={!selectedModel || isRunningBenchmark}
                  onPress={handleRunBenchmark}
                  style={[
                    styles.primaryBtn,
                    {
                      backgroundColor: colors.primary,
                      opacity: !selectedModel || isRunningBenchmark ? 0.55 : 1,
                    },
                  ]}
                >
                  {isRunningBenchmark ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
                  <Text style={styles.primaryBtnText}>
                    {isRunningBenchmark ? 'Running Benchmark…' : 'Run Benchmark Suite'}
                  </Text>
                </Pressable>
              </View>

              {/* Benchmark Comparison History */}
              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={styles.cardHeaderRow}>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    Comparison History ({history.length})
                  </Text>
                  {history.length > 0 ? (
                    <Pressable testID="bench-clear-history-btn" onPress={handleClearHistory}>
                      <Text style={{ color: '#EF4444', fontSize: 12, fontWeight: '700' }}>Clear</Text>
                    </Pressable>
                  ) : null}
                </View>

                {history.length === 0 ? (
                  <Text style={[styles.emptyHint, { color: colors.secondaryText }]}>
                    Run a benchmark across models or backends (NPU/GPU/CPU) to compare throughput and TTFT side by side.
                  </Text>
                ) : (
                  <View style={styles.historyList}>
                    {history.map((item) => (
                      <View
                        key={item.id}
                        style={[styles.historyRow, { borderColor: colors.border }]}
                      >
                        <View style={styles.historyTopRow}>
                          <Text style={[styles.historyModel, { color: colors.text }]} numberOfLines={1}>
                            {item.modelName}
                          </Text>
                          <Text style={[styles.historyBadge, { color: colors.primary }]}>
                            {item.backend} · {item.prefillTokens}/{item.decodeTokens}
                          </Text>
                        </View>
                        <Text style={[styles.historyMetrics, { color: colors.secondaryText }]}>
                          Decode {item.decodeTokPerSec.toFixed(1)} tok/s · Prefill{' '}
                          {item.prefillTokPerSec.toFixed(1)} tok/s · TTFT {item.ttftMs} ms
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </>
          ) : (
            <>
              {/* Device Memory & Disk */}
              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={styles.cardHeaderRow}>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>Memory &amp; Storage</Text>
                  <Pressable onPress={refreshDiagnostics} disabled={isRefreshingDiag} hitSlop={8}>
                    <ReloadIcon color={colors.secondaryText} size={15} />
                  </Pressable>
                </View>

                <View style={[styles.ramTrack, { backgroundColor: colors.border }]}>
                  <View
                    style={[
                      styles.ramFill,
                      { width: `${usedPct}%`, backgroundColor: usedPct > 85 ? '#EF4444' : colors.primary },
                    ]}
                  />
                </View>

                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.secondaryText }]}>System RAM (Free / Total)</Text>
                  <Text style={[styles.kvVal, { color: colors.text }]}>
                    {fmtGB(availRam)} / {fmtGB(totalRam)} ({usedPct}% used)
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.secondaryText }]}>Native C++ Heap</Text>
                  <Text style={[styles.kvVal, { color: colors.text }]}>
                    {fmtMB(diagnostics?.nativeHeapAllocatedBytes ?? memSnapshot?.nativeHeapBytes)}
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.secondaryText }]}>Free Storage</Text>
                  <Text style={[styles.kvVal, { color: colors.text }]}>
                    {fmtGB(freeDiskBytes ?? diagnostics?.freeDiskBytes)}
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.secondaryText }]}>Thermal Headroom</Text>
                  <Text style={[styles.kvVal, { color: colors.text }]}>
                    {thermalInfo?.label || (thermalGuard ? 'Monitored' : 'Guard Off')}
                  </Text>
                </View>

                <Pressable
                  testID="diag-purge-ram-btn"
                  onPress={handlePurgeAllocator}
                  style={[styles.secondaryBtn, { borderColor: colors.border }]}
                >
                  <Text style={[styles.secondaryBtnText, { color: colors.text }]}>
                    Purge Native Allocator RAM
                  </Text>
                </Pressable>
                {purgeSummary ? (
                  <Text style={[styles.purgeMsg, { color: colors.primary }]}>{purgeSummary}</Text>
                ) : null}
              </View>

              {/* Compute / Hardware Identity */}
              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <Text style={[styles.sectionTitle, { color: colors.text }]}>Compute &amp; Runtime</Text>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.secondaryText }]}>Device</Text>
                  <Text style={[styles.kvVal, { color: colors.text }]}>
                    {diagnostics ? `${diagnostics.manufacturer} ${diagnostics.model}` : 'Local Device'}
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.secondaryText }]}>SoC / Hardware</Text>
                  <Text style={[styles.kvVal, { color: colors.text }]}>
                    {diagnostics?.socModel || diagnostics?.hardware || diagnostics?.board || '—'}
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.secondaryText }]}>ABIs / CPU Cores</Text>
                  <Text style={[styles.kvVal, { color: colors.text }]}>
                    {diagnostics ? `${diagnostics.abis} · ${diagnostics.cpuCores} cores` : '—'}
                  </Text>
                </View>
                <View style={styles.kvRow}>
                  <Text style={[styles.kvKey, { color: colors.secondaryText }]}>OS / Runtime</Text>
                  <Text style={[styles.kvVal, { color: colors.text }]}>
                    {diagnostics
                      ? `Android ${diagnostics.androidVersion} (SDK ${diagnostics.sdkInt}) · LiteRT-LM 0.20.0`
                      : 'LiteRT-LM 0.20.0'}
                  </Text>
                </View>
              </View>
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  headerTitleCol: { flex: 1, paddingRight: 10 },
  headerTitle: { fontSize: 19, fontWeight: '800' },
  headerSub: { fontSize: 12, marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 4,
    gap: 4,
    marginBottom: 12,
  },
  tabItem: { flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center' },
  tabLabel: { fontSize: 13, fontWeight: '700' },
  scroll: { flex: 1 },
  scrollContent: { gap: 12, paddingBottom: 24 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { fontSize: 14, fontWeight: '700' },
  emptyHint: { fontSize: 12.5, lineHeight: 18 },
  pillsWrap: { gap: 8, paddingVertical: 2 },
  pillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pillBtn: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { fontSize: 12, fontWeight: '600' },
  customInputsRow: { flexDirection: 'row', gap: 10 },
  customInputCol: { flex: 1, gap: 4 },
  miniLabel: { fontSize: 11, fontWeight: '600' },
  numInput: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7, fontSize: 13 },
  primaryBtn: {
    marginTop: 4,
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  historyList: { gap: 8 },
  historyRow: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 4 },
  historyTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  historyModel: { fontSize: 13, fontWeight: '700', flex: 1 },
  historyBadge: { fontSize: 11.5, fontWeight: '700' },
  historyMetrics: { fontSize: 12 },
  ramTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  ramFill: { height: '100%', borderRadius: 4 },
  kvRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  kvKey: { fontSize: 12.5 },
  kvVal: { fontSize: 12.5, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  secondaryBtn: {
    marginTop: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700' },
  purgeMsg: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
});

export default memo(DiagnosticsBenchmarkModal);
