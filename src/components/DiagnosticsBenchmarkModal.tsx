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
  const { mode: themeMode } = useTheme();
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

  const sheetBg = isDark ? 'rgba(18, 19, 23, 0.96)' : 'rgba(246, 246, 248, 0.97)';
  const cardBg = isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(255, 255, 255, 0.86)';
  const subBg = isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.045)';
  const borderColor = isDark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(0, 0, 0, 0.10)';
  const destructiveBorder = isDark ? 'rgba(255, 255, 255, 0.34)' : 'rgba(0, 0, 0, 0.28)';
  const primaryInk = isDark ? '#FFFFFF' : '#09090B';
  const secondaryInk = isDark ? '#A1A1AA' : '#52525B';
  const solidBg = isDark ? '#FFFFFF' : '#090A0D';
  const solidInk = isDark ? '#090A0D' : '#FFFFFF';
  const handleBg = isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(0, 0, 0, 0.18)';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={[styles.backdrop, { backgroundColor: isDark ? 'rgba(0,0,0,0.68)' : 'rgba(9,10,13,0.40)' }]}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: sheetBg,
              borderColor,
              paddingBottom: Math.max(insets.bottom + 12, 18),
            },
          ]}
        >
          <View style={styles.handleWrap}>
            <View style={[styles.handleBar, { backgroundColor: handleBg }]} />
          </View>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleCol}>
              <Text style={[styles.headerTitle, { color: primaryInk }]}>
                Benchmarks &amp; Diagnostics
              </Text>
              <Text style={[styles.headerSub, { color: secondaryInk }]}>
                LiteRT-LM native profiling · Keep-awake enabled during runs
              </Text>
            </View>
            <Pressable
              testID="diag-close-btn"
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close Diagnostics"
              style={[styles.closeBtn, { borderColor, backgroundColor: subBg }]}
            >
              <CloseIcon color={primaryInk} size={15} />
            </Pressable>
          </View>

          {/* Segmented Tab Switcher */}
          <View style={[styles.tabBar, { backgroundColor: subBg, borderColor }]}>
            <Pressable
              testID="diag-tab-benchmarks"
              onPress={() => setActiveTab('benchmarks')}
              style={[
                styles.tabItem,
                activeTab === 'benchmarks' ? { backgroundColor: solidBg } : null,
              ]}
            >
              <Text
                style={[
                  styles.tabLabel,
                  { color: activeTab === 'benchmarks' ? solidInk : secondaryInk },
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
                activeTab === 'diagnostics' ? { backgroundColor: solidBg } : null,
              ]}
            >
              <Text
                style={[
                  styles.tabLabel,
                  { color: activeTab === 'diagnostics' ? solidInk : secondaryInk },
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
                <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
                  <Text style={[styles.sectionTitle, { color: primaryInk }]}>Target Model</Text>
                  {downloadedChatModels.length === 0 ? (
                    <Text style={[styles.emptyHint, { color: secondaryInk }]}>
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
                                borderColor: active ? solidBg : borderColor,
                                backgroundColor: active ? solidBg : subBg,
                              },
                            ]}
                          >
                            <Text style={[styles.pillText, { color: active ? solidInk : primaryInk }]}>
                              {m.name}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  )}

                  <Text style={[styles.sectionTitle, styles.sectionSpaced, { color: primaryInk }]}>Backend</Text>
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
                              borderColor: active ? solidBg : borderColor,
                              backgroundColor: active ? solidBg : subBg,
                            },
                          ]}
                        >
                          <Text style={[styles.pillText, { color: active ? solidInk : primaryInk }]}>{backend}</Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.sectionTitle, styles.sectionSpaced, { color: primaryInk }]}>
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
                              borderColor: active ? solidBg : borderColor,
                              backgroundColor: active ? solidBg : subBg,
                            },
                          ]}
                        >
                          <Text style={[styles.pillText, { color: active ? solidInk : primaryInk }]}>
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
                          borderColor: presetId === 'custom' ? solidBg : borderColor,
                          backgroundColor: presetId === 'custom' ? solidBg : subBg,
                        },
                      ]}
                    >
                      <Text style={[styles.pillText, { color: presetId === 'custom' ? solidInk : primaryInk }]}>
                        Custom
                      </Text>
                    </Pressable>
                  </View>

                  {presetId === 'custom' ? (
                    <View style={styles.customInputsRow}>
                      <View style={styles.customInputCol}>
                        <Text style={[styles.miniLabel, { color: secondaryInk }]}>Prefill Tokens</Text>
                        <TextInput
                          value={customPrefill}
                          onChangeText={setCustomPrefill}
                          keyboardType="number-pad"
                          style={[styles.numInput, { color: primaryInk, borderColor, backgroundColor: subBg }]}
                        />
                      </View>
                      <View style={styles.customInputCol}>
                        <Text style={[styles.miniLabel, { color: secondaryInk }]}>Decode Tokens</Text>
                        <TextInput
                          value={customDecode}
                          onChangeText={setCustomDecode}
                          keyboardType="number-pad"
                          style={[styles.numInput, { color: primaryInk, borderColor, backgroundColor: subBg }]}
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
                        backgroundColor: solidBg,
                        opacity: !selectedModel || isRunningBenchmark ? 0.55 : 1,
                      },
                    ]}
                  >
                    {isRunningBenchmark ? <ActivityIndicator size="small" color={solidInk} /> : null}
                    <Text style={[styles.primaryBtnText, { color: solidInk }]}>
                      {isRunningBenchmark ? 'Running Benchmark…' : 'Run Benchmark Suite'}
                    </Text>
                  </Pressable>
                </View>

                {/* Benchmark Comparison History */}
                <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
                  <View style={styles.cardHeaderRow}>
                    <Text style={[styles.sectionTitle, { color: primaryInk }]}>
                      Comparison History ({history.length})
                    </Text>
                    {history.length > 0 ? (
                      <Pressable
                        testID="bench-clear-history-btn"
                        onPress={handleClearHistory}
                        style={[styles.clearOutlineBtn, { borderColor: destructiveBorder, backgroundColor: subBg }]}
                      >
                        <Text style={[styles.clearOutlineText, { color: primaryInk }]}>Clear</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {history.length === 0 ? (
                    <Text style={[styles.emptyHint, { color: secondaryInk }]}>
                      Run a benchmark across models or backends (NPU/GPU/CPU) to compare throughput and TTFT side by side.
                    </Text>
                  ) : (
                    <View style={styles.historyList}>
                      {history.map((item) => (
                        <View
                          key={item.id}
                          style={[styles.historyRow, { borderColor, backgroundColor: subBg }]}
                        >
                          <View style={styles.historyTopRow}>
                            <Text style={[styles.historyModel, { color: primaryInk }]} numberOfLines={1}>
                              {item.modelName}
                            </Text>
                            <Text style={[styles.historyBadge, { color: secondaryInk }]}>
                              {item.backend} · {item.prefillTokens}/{item.decodeTokens}
                            </Text>
                          </View>
                          <Text style={[styles.historyMetrics, { color: secondaryInk }]}>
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
                <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
                  <View style={styles.cardHeaderRow}>
                    <Text style={[styles.sectionTitle, { color: primaryInk }]}>Memory &amp; Storage</Text>
                    <Pressable onPress={refreshDiagnostics} disabled={isRefreshingDiag} hitSlop={8}>
                      <ReloadIcon color={secondaryInk} size={15} />
                    </Pressable>
                  </View>

                  <View style={[styles.ramTrack, { backgroundColor: subBg }]}>
                    <View
                      style={[
                        styles.ramFill,
                        { width: `${usedPct}%`, backgroundColor: solidBg, opacity: usedPct > 85 ? 1 : 0.72 },
                      ]}
                    />
                  </View>

                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: secondaryInk }]}>System RAM (Free / Total)</Text>
                    <Text numberOfLines={2} style={[styles.kvVal, { color: primaryInk }]}>
                      {fmtGB(availRam)} / {fmtGB(totalRam)} ({usedPct}% used)
                    </Text>
                  </View>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: secondaryInk }]}>Native C++ Heap</Text>
                    <Text numberOfLines={2} style={[styles.kvVal, { color: primaryInk }]}>
                      {fmtMB(diagnostics?.nativeHeapAllocatedBytes ?? memSnapshot?.nativeHeapBytes)}
                    </Text>
                  </View>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: secondaryInk }]}>Free Storage</Text>
                    <Text numberOfLines={2} style={[styles.kvVal, { color: primaryInk }]}>
                      {fmtGB(freeDiskBytes ?? diagnostics?.freeDiskBytes)}
                    </Text>
                  </View>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: secondaryInk }]}>Thermal Headroom</Text>
                    <Text numberOfLines={2} style={[styles.kvVal, { color: primaryInk }]}>
                      {thermalInfo?.label || (thermalGuard ? 'Monitored' : 'Guard Off')}
                    </Text>
                  </View>

                  <Pressable
                    testID="diag-purge-ram-btn"
                    onPress={handlePurgeAllocator}
                    style={[styles.secondaryBtn, { borderColor, backgroundColor: subBg }]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: primaryInk }]}>
                      Purge Native Allocator RAM
                    </Text>
                  </Pressable>
                  {purgeSummary ? (
                    <Text style={[styles.purgeMsg, { color: primaryInk }]}>{purgeSummary}</Text>
                  ) : null}
                </View>

                {/* Compute / Hardware Identity */}
                <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
                  <Text style={[styles.sectionTitle, { color: primaryInk }]}>Compute &amp; Runtime</Text>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: secondaryInk }]}>Device</Text>
                    <Text numberOfLines={2} style={[styles.kvVal, { color: primaryInk }]}>
                      {diagnostics ? `${diagnostics.manufacturer} ${diagnostics.model}` : 'Local Device'}
                    </Text>
                  </View>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: secondaryInk }]}>SoC / Hardware</Text>
                    <Text numberOfLines={2} style={[styles.kvVal, { color: primaryInk }]}>
                      {diagnostics?.socModel || diagnostics?.hardware || diagnostics?.board || '—'}
                    </Text>
                  </View>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: secondaryInk }]}>ABIs / CPU Cores</Text>
                    <Text numberOfLines={2} style={[styles.kvVal, { color: primaryInk }]}>
                      {diagnostics ? `${diagnostics.abis} · ${diagnostics.cpuCores} cores` : '—'}
                    </Text>
                  </View>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: secondaryInk }]}>OS / Runtime</Text>
                    <Text numberOfLines={2} style={[styles.kvVal, { color: primaryInk }]}>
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
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    height: '86%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  handleWrap: { alignItems: 'center', paddingBottom: 6 },
  handleBar: { width: 40, height: 4, borderRadius: 2 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  headerTitleCol: { flex: 1, minWidth: 0, paddingRight: 10 },
  headerTitle: { fontSize: 19, fontWeight: '800' },
  headerSub: { fontSize: 12, marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
  sectionSpaced: { marginTop: 6 },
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
  primaryBtnText: { fontSize: 14, fontWeight: '700' },
  clearOutlineBtn: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 3 },
  clearOutlineText: { fontSize: 11.5, fontWeight: '700' },
  historyList: { gap: 8 },
  historyRow: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 4 },
  historyTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  historyModel: { fontSize: 13, fontWeight: '700', flex: 1, minWidth: 0 },
  historyBadge: { fontSize: 11.5, fontWeight: '700', flexShrink: 0 },
  historyMetrics: { fontSize: 12 },
  ramTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  ramFill: { height: '100%', borderRadius: 4 },
  kvRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  kvKey: { fontSize: 12.5, flexShrink: 0, maxWidth: '46%' },
  kvVal: { fontSize: 12.5, fontWeight: '700', flex: 1, minWidth: 0, textAlign: 'right' },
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
