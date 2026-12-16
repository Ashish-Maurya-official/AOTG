import AsyncStorage from '@react-native-async-storage/async-storage';

const BENCHMARK_HISTORY_KEY = '@aotg/benchmark_history_v1';
const MAX_BENCHMARK_ENTRIES = 25;

export type BenchmarkPresetId = 'fast' | 'balanced' | 'stress' | 'custom';

export interface BenchmarkPreset {
  id: Exclude<BenchmarkPresetId, 'custom'>;
  label: string;
  subtitle: string;
  prefillTokens: number;
  decodeTokens: number;
}

export const BENCHMARK_PRESETS: BenchmarkPreset[] = [
  {
    id: 'fast',
    label: 'Fast',
    subtitle: '32 prefill · 32 decode',
    prefillTokens: 32,
    decodeTokens: 32,
  },
  {
    id: 'balanced',
    label: 'Balanced',
    subtitle: '64 prefill · 64 decode',
    prefillTokens: 64,
    decodeTokens: 64,
  },
  {
    id: 'stress',
    label: 'Stress',
    subtitle: '256 prefill · 128 decode',
    prefillTokens: 256,
    decodeTokens: 128,
  },
];

export interface BenchmarkHistoryEntry {
  id: string;
  timestamp: number;
  modelId: string;
  modelName: string;
  backend: string;
  presetId: BenchmarkPresetId;
  prefillTokens: number;
  decodeTokens: number;
  maxTokens: number;
  prefillTokPerSec: number;
  decodeTokPerSec: number;
  ttftMs: number;
  peakMemoryBytes?: number;
}

export function sanitizeBenchmarkTokenCount(
  raw: string | number | null | undefined,
  fallback: number,
): number {
  const num = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isFinite(num)) return fallback;
  return Math.max(8, Math.min(2048, Math.round(num)));
}

export async function loadBenchmarkHistory(): Promise<BenchmarkHistoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(BENCHMARK_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is BenchmarkHistoryEntry =>
          Boolean(item && typeof item.id === 'string' && typeof item.modelName === 'string'),
      )
      .slice(0, MAX_BENCHMARK_ENTRIES);
  } catch {
    return [];
  }
}

export async function saveBenchmarkRun(
  entry: Omit<BenchmarkHistoryEntry, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: number;
  },
): Promise<BenchmarkHistoryEntry[]> {
  const now = entry.timestamp ?? Date.now();
  const fullEntry: BenchmarkHistoryEntry = {
    ...entry,
    id: entry.id || `bench_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
  };
  const prev = await loadBenchmarkHistory();
  const next = [fullEntry, ...prev.filter((item) => item.id !== fullEntry.id)].slice(
    0,
    MAX_BENCHMARK_ENTRIES,
  );
  try {
    await AsyncStorage.setItem(BENCHMARK_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal persistence miss
  }
  return next;
}

export async function clearBenchmarkHistory(): Promise<void> {
  try {
    await AsyncStorage.removeItem(BENCHMARK_HISTORY_KEY);
  } catch {
    // Ignore storage failure
  }
}
