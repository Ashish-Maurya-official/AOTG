import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useAppTheme } from '../theme/useAppTheme';
import type { ModelInfo, ModelState } from '../store/slices/llmSlice';
import type { MemoryFitAssessment } from '../services/memory/memoryBudget';
import {
  scanLocalModelFile,
  type DeviceCapabilitiesResult,
  type DiagnosticIssue,
  type ModelCompatibilityReport,
} from '../services/compatibilityScanner';
import { formatBytesGB } from '../utils/formatters';
import { notifyAlert } from '../services/appNotificationService';
import FrostedDialogCard from './common/FrostedDialogCard';
import ModelFamilyIcon from './ModelFamilyIcon';

export interface ModelDetailsHfMeta {
  repoId: string;
  downloads?: number;
  likes?: number;
  gated?: boolean | string;
  lastModified?: string;
  license?: string;
  pipelineTag?: string;
  baseModel?: string;
  tags?: string[];
}

export interface ModelDetailsModalProps {
  visible: boolean;
  model: ModelInfo | null;
  modelPath?: string;
  modelState?: ModelState;
  activeBackend?: string | null;
  ramFit?: MemoryFitAssessment | null;
  compatBadge?: string | null;
  compatBlockers?: DiagnosticIssue[];
  compatWarnings?: DiagnosticIssue[];
  compatRemediations?: string[];
  deviceCaps?: DeviceCapabilitiesResult | null;
  hfMeta?: ModelDetailsHfMeta | null;
  isCustomModel?: boolean;
  onClose: () => void;
  onConfigure?: (model: ModelInfo) => void;
  onOpenHfPage?: (repoId: string) => void;
}

const ModelDetailsModal: React.FC<ModelDetailsModalProps> = ({
  visible,
  model,
  modelPath,
  modelState,
  activeBackend = null,
  ramFit = null,
  compatBadge = null,
  compatBlockers = [],
  compatWarnings = [],
  compatRemediations = [],
  deviceCaps = null,
  hfMeta = null,
  isCustomModel = false,
  onClose,
  onConfigure,
  onOpenHfPage,
}) => {
  const theme = useAppTheme();
  const [isScanning, setIsScanning] = useState(false);
  const [scanReport, setScanReport] = useState<ModelCompatibilityReport | null>(null);

  useEffect(() => {
    if (!visible) {
      setScanReport(null);
      setIsScanning(false);
    }
  }, [model?.id, visible]);

  const canScanLocal = Boolean(
    model &&
      (modelState?.status === 'downloaded' ||
        modelState?.status === 'loaded' ||
        Boolean(modelPath && (modelPath.startsWith('/') || modelPath.startsWith('file://')))),
  );

  const handleScanBinary = useCallback(async () => {
    if (!model || isScanning) return;
    const targetPath = modelPath || modelState?.localPath || model.fileName;
    setIsScanning(true);
    try {
      const report = await scanLocalModelFile(targetPath, {
        fileName: model.fileName,
        bypassCache: true,
      });
      if (!report) {
        notifyAlert('Scan Unavailable', 'Could not inspect this model file on this device.');
        return;
      }
      setScanReport(report);
    } finally {
      setIsScanning(false);
    }
  }, [isScanning, model, modelPath, modelState?.localPath]);

  const handleConfigurePress = useCallback(() => {
    if (!model || !onConfigure) return;
    onClose();
    onConfigure(model);
  }, [model, onClose, onConfigure]);

  const handleOpenHfPress = useCallback(() => {
    if (!hfMeta?.repoId || !onOpenHfPage) return;
    onOpenHfPage(hfMeta.repoId);
  }, [hfMeta?.repoId, onOpenHfPage]);

  const primaryInk = theme.colors.text;
  const mutedInk = theme.colors.secondaryText;
  const invertedInk = theme.colors.solidInk;

  const themeStyles = useMemo(
    () => ({
      iconWell: {
        backgroundColor: theme.colors.surfaceSubtle,
        borderColor: theme.colors.border,
      },
      card: {
        backgroundColor: theme.colors.surfaceSubtle,
        borderColor: theme.colors.border,
      },
      chip: {
        backgroundColor: theme.colors.surfacePill,
        borderColor: theme.colors.border,
      },
      primaryText: { color: primaryInk },
      secondaryText: { color: mutedInk },
      invertedText: { color: invertedInk },
      footerDivider: { borderTopColor: theme.colors.divider },
      outlineBtn: {
        backgroundColor: theme.colors.surfaceSubtle,
        borderColor: theme.colors.borderStrong,
      },
      solidBtn: {
        backgroundColor: theme.colors.solidBg,
        borderColor: theme.colors.solidBg,
      },
    }),
    [invertedInk, mutedInk, primaryInk, theme.colors],
  );

  const getOutlineStyle = useCallback(
    ({ pressed }: { pressed: boolean }) => [
      styles.footerBtn,
      themeStyles.outlineBtn,
      pressed ? styles.pressedDim : null,
    ],
    [themeStyles.outlineBtn],
  );

  const getSolidStyle = useCallback(
    ({ pressed }: { pressed: boolean }) => [
      styles.footerBtn,
      themeStyles.solidBtn,
      pressed ? styles.pressedDim : null,
    ],
    [themeStyles.solidBtn],
  );

  if (!model) return null;

  const effectiveBlockers = scanReport ? scanReport.blockers : compatBlockers;
  const effectiveWarnings = scanReport ? scanReport.warnings : compatWarnings;
  const effectiveRemediations = scanReport ? scanReport.remediations : compatRemediations;
  const formatLabel = scanReport?.format
    ? scanReport.format.toUpperCase()
    : model.fileName.toLowerCase().endsWith('.task')
      ? 'TASK'
      : 'LITERTLM';
  const modelTypeLabel = scanReport?.modelType
    ? scanReport.modelType
    : model.isEmbedding
      ? 'Embedding'
      : model.isASR
        ? 'ASR'
        : model.isOCR
          ? 'OCR'
          : model.isDraftModel
            ? 'Draft'
            : 'LLM';
  const quantLabel = (scanReport?.quantization || model.quantization || 'Unspecified').toUpperCase();
  const contextText =
    scanReport && scanReport.compiledMaxContextTokens > 0
      ? `${scanReport.compiledMaxContextTokens.toLocaleString()} (compiled) · ${model.maxContextLength.toLocaleString()} (declared)`
      : `${(model.maxContextLength || 4096).toLocaleString()} tokens`;
  const capabilityList = [
    model.supportsVision || scanReport?.supportsVision ? 'Vision' : null,
    model.supportsAudio || scanReport?.supportsAudio ? 'Audio' : null,
    model.supportsThinking || scanReport?.supportsThinking ? 'Thinking' : null,
    model.supportsFunctionCalling || scanReport?.supportsFunctionCalling ? 'Function Calling' : null,
    model.isCoder ? 'Code' : null,
    model.isInstruct ? 'Instruct' : null,
    scanReport?.hasSpeculativeDecoding ? 'Speculative Decoding' : null,
  ].filter((v): v is string => Boolean(v));
  const declaredBackends = model.supportedBackends?.join(', ') || 'CPU, GPU';
  const runnableBackends =
    scanReport?.effectiveTextBackends.join(', ') ||
    (deviceCaps
      ? model.supportedBackends
          .filter((b) => b !== 'NPU' || deviceCaps.hasAnyNpuRuntime)
          .join(', ') || 'None'
      : declaredBackends);
  const verdictLabel =
    scanReport?.verdict ||
    compatBadge ||
    (effectiveBlockers.length > 0 ? 'UNSUPPORTED' : effectiveWarnings.length > 0 ? 'LIMITED' : 'READY');
  const displayPath = modelPath || modelState?.localPath || modelState?.externalPath || '';
  const visibleTags = (hfMeta?.tags || []).slice(0, 8);

  return (
    <FrostedDialogCard
      visible={visible}
      onDismiss={onClose}
      title={model.name}
      subtitle={hfMeta?.repoId || model.fileName}
      cardTestID="model-details-dialog"
      showCloseButton={false}
      tabletMaxWidth={600}
      phoneMaxWidth={440}
      maxHeightRatio={0.88}
      headerLeftSlot={
        <View style={[styles.headerIconWell, themeStyles.iconWell]}>
          <ModelFamilyIcon model={model} color={primaryInk} size={20} />
        </View>
      }
      cardStyle={styles.dialogOverride}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}>
        <View style={styles.topBadgeRow}>
          <View style={[styles.pill, themeStyles.chip]}>
            <Text style={[styles.pillText, themeStyles.primaryText]}>{verdictLabel}</Text>
          </View>
          {activeBackend ? (
            <View style={[styles.pill, themeStyles.chip]}>
              <Text style={[styles.pillText, themeStyles.secondaryText]}>
                ACTIVE · {activeBackend}
              </Text>
            </View>
          ) : null}
          <View style={[styles.pill, themeStyles.chip]}>
            <Text style={[styles.pillText, themeStyles.secondaryText]}>{formatLabel}</Text>
          </View>
        </View>

        {model.description ? (
          <View style={[styles.sectionCard, themeStyles.card]}>
            <Text style={[styles.sectionTitle, themeStyles.primaryText]}>Overview</Text>
            <Text style={[styles.bodyText, themeStyles.secondaryText]}>{model.description}</Text>
          </View>
        ) : null}

        <View style={[styles.sectionCard, themeStyles.card]}>
          <Text style={[styles.sectionTitle, themeStyles.primaryText]}>Specifications</Text>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, themeStyles.secondaryText]}>Size</Text>
            <Text style={[styles.kvVal, themeStyles.primaryText]}>{model.size}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, themeStyles.secondaryText]}>Type</Text>
            <Text style={[styles.kvVal, themeStyles.primaryText]}>{modelTypeLabel}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, themeStyles.secondaryText]}>Quantization</Text>
            <Text style={[styles.kvVal, themeStyles.primaryText]}>{quantLabel}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, themeStyles.secondaryText]}>Context Window</Text>
            <Text style={[styles.kvVal, themeStyles.primaryText]}>{contextText}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, themeStyles.secondaryText]}>Source</Text>
            <Text style={[styles.kvVal, themeStyles.primaryText]}>{model.tag}</Text>
          </View>
          {capabilityList.length > 0 ? (
            <View style={styles.chipWrap}>
              {capabilityList.map((cap) => (
                <View key={cap} style={[styles.capChip, themeStyles.chip]}>
                  <Text style={[styles.capChipText, themeStyles.secondaryText]}>{cap}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        <View style={[styles.sectionCard, themeStyles.card]}>
          <Text style={[styles.sectionTitle, themeStyles.primaryText]}>Hardware &amp; Compatibility</Text>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, themeStyles.secondaryText]}>Declared Backends</Text>
            <Text style={[styles.kvVal, themeStyles.primaryText]}>{declaredBackends}</Text>
          </View>
          <View style={styles.kvRow}>
            <Text style={[styles.kvKey, themeStyles.secondaryText]}>Runnable on Device</Text>
            <Text style={[styles.kvVal, themeStyles.primaryText]}>{runnableBackends}</Text>
          </View>
          {scanReport?.recommendedBackend ? (
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, themeStyles.secondaryText]}>Recommended</Text>
              <Text style={[styles.kvVal, themeStyles.primaryText]}>
                {scanReport.recommendedBackend} ({scanReport.recommendedContextCap} ctx)
              </Text>
            </View>
          ) : null}
          {scanReport?.npuBrand || scanReport?.socName ? (
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, themeStyles.secondaryText]}>NPU / SoC Target</Text>
              <Text style={[styles.kvVal, themeStyles.primaryText]}>
                {[scanReport.npuBrand, scanReport.socName].filter(Boolean).join(' · ')}
              </Text>
            </View>
          ) : null}
          {ramFit && ramFit.estimatedRequiredBytes > 0 ? (
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, themeStyles.secondaryText]}>Estimated RAM</Text>
              <Text style={[styles.kvVal, themeStyles.primaryText]}>
                {formatBytesGB(ramFit.estimatedRequiredBytes)}
                {ramFit.availableBytes ? ` / ${formatBytesGB(ramFit.availableBytes)} free` : ''}
              </Text>
            </View>
          ) : null}
          {deviceCaps ? (
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, themeStyles.secondaryText]}>Runtime</Text>
              <Text style={[styles.kvVal, themeStyles.primaryText]}>
                {deviceCaps.platform === 'ios'
                  ? 'iOS (no local LiteRT-LM)'
                  : `LiteRT-LM ${deviceCaps.runtimeVersion} · ${deviceCaps.is64Bit ? '64-bit' : '32-bit'} · OpenCL ${deviceCaps.openClAvailable ? 'Yes' : 'Missing'} · NPU ${deviceCaps.hasAnyNpuRuntime ? 'Yes' : 'None'}`}
              </Text>
            </View>
          ) : null}
        </View>

        {effectiveBlockers.length > 0 || effectiveWarnings.length > 0 || effectiveRemediations.length > 0 ? (
          <View style={[styles.sectionCard, themeStyles.card]}>
            <Text style={[styles.sectionTitle, themeStyles.primaryText]}>Diagnostics</Text>
            {effectiveBlockers.map((item) => (
              <Text key={`b-${item.code}`} style={[styles.bodyText, themeStyles.primaryText]}>
                Blocker ({item.code}): {item.message}
              </Text>
            ))}
            {effectiveWarnings.map((item) => (
              <Text key={`w-${item.code}`} style={[styles.bodyText, themeStyles.secondaryText]}>
                Warning ({item.code}): {item.message}
              </Text>
            ))}
            {effectiveRemediations.map((fix) => (
              <Text key={`r-${fix}`} style={[styles.bodyText, themeStyles.secondaryText]}>
                Fix: {fix}
              </Text>
            ))}
          </View>
        ) : null}

        {hfMeta ? (
          <View style={[styles.sectionCard, themeStyles.card]}>
            <Text style={[styles.sectionTitle, themeStyles.primaryText]}>Hugging Face Hub</Text>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, themeStyles.secondaryText]}>Repository</Text>
              <Text style={[styles.kvVal, themeStyles.primaryText]}>{hfMeta.repoId}</Text>
            </View>
            {typeof hfMeta.downloads === 'number' ? (
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, themeStyles.secondaryText]}>Downloads</Text>
                <Text style={[styles.kvVal, themeStyles.primaryText]}>
                  {hfMeta.downloads.toLocaleString()}
                </Text>
              </View>
            ) : null}
            {typeof hfMeta.likes === 'number' ? (
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, themeStyles.secondaryText]}>Likes</Text>
                <Text style={[styles.kvVal, themeStyles.primaryText]}>
                  {hfMeta.likes.toLocaleString()}
                </Text>
              </View>
            ) : null}
            {hfMeta.license ? (
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, themeStyles.secondaryText]}>License</Text>
                <Text style={[styles.kvVal, themeStyles.primaryText]}>{hfMeta.license}</Text>
              </View>
            ) : null}
            {hfMeta.baseModel ? (
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, themeStyles.secondaryText]}>Base Model</Text>
                <Text style={[styles.kvVal, themeStyles.primaryText]}>{hfMeta.baseModel}</Text>
              </View>
            ) : null}
            {hfMeta.lastModified ? (
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, themeStyles.secondaryText]}>Updated</Text>
                <Text style={[styles.kvVal, themeStyles.primaryText]}>
                  {hfMeta.lastModified.slice(0, 10)}
                </Text>
              </View>
            ) : null}
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, themeStyles.secondaryText]}>Access</Text>
              <Text style={[styles.kvVal, themeStyles.primaryText]}>
                {hfMeta.gated ? 'Gated (HF Token required)' : 'Public'}
              </Text>
            </View>
            {visibleTags.length > 0 ? (
              <View style={styles.chipWrap}>
                {visibleTags.map((tag) => (
                  <View key={tag} style={[styles.capChip, themeStyles.chip]}>
                    <Text style={[styles.capChipText, themeStyles.secondaryText]}>{tag}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={[styles.sectionCard, themeStyles.card]}>
          <View style={styles.scanHeaderRow}>
            <Text style={[styles.sectionTitle, themeStyles.primaryText]}>File</Text>
            {canScanLocal ? (
              <Pressable
                onPress={handleScanBinary}
                disabled={isScanning}
                accessibilityRole="button"
                accessibilityLabel="Scan model binary"
                style={[styles.scanBtn, themeStyles.outlineBtn]}>
                <Text style={[styles.scanBtnText, themeStyles.primaryText]}>
                  {isScanning ? 'Scanning...' : 'Scan Binary'}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={[styles.monoText, themeStyles.secondaryText]}>{model.fileName}</Text>
          {displayPath ? (
            <Text style={[styles.monoText, themeStyles.secondaryText]}>{displayPath}</Text>
          ) : null}
        </View>
      </ScrollView>

      <View style={[styles.footer, themeStyles.footerDivider]}>
        {hfMeta?.repoId && onOpenHfPage ? (
          <Pressable onPress={handleOpenHfPress} style={getOutlineStyle}>
            <Text style={[styles.footerBtnText, themeStyles.primaryText]}>Open HF Page</Text>
          </Pressable>
        ) : null}
        {isCustomModel && onConfigure ? (
          <Pressable onPress={handleConfigurePress} style={getOutlineStyle}>
            <Text style={[styles.footerBtnText, themeStyles.primaryText]}>Configure</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={onClose} style={getSolidStyle}>
          <Text style={[styles.footerBtnText, themeStyles.invertedText]}>Close</Text>
        </Pressable>
      </View>
    </FrostedDialogCard>
  );
};

const styles = StyleSheet.create({
  dialogOverride: {
    padding: 20,
    gap: 12,
  },
  headerIconWell: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scrollContent: {
    gap: 10,
    paddingBottom: 6,
  },
  topBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  pillText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  sectionCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 6,
  },
  sectionTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  bodyText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  kvKey: {
    fontSize: 12,
    flexShrink: 0,
  },
  kvVal: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    textAlign: 'right',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 2,
  },
  capChip: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  capChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  scanHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  scanBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  scanBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  monoText: {
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  footer: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  footerBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  pressedDim: {
    opacity: 0.72,
  },
});

export default memo(ModelDetailsModal);
