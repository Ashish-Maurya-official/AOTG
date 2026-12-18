const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * 1024;
const BYTES_PER_GB = BYTES_PER_MB * 1024;
const DEFAULT_FALLBACK_MODEL_BYTES = 2 * BYTES_PER_GB;

export interface FormatBytesOptions {
  zeroLabel?: string;
  compactMb?: boolean;
}

/**
 * Formats a byte count into MB / GB strings consistently across download cards and repo lists.
 */
export function formatBytes(bytes: number, options: FormatBytesOptions = {}): string {
  const { zeroLabel = '0 B', compactMb = false } = options;
  if (!Number.isFinite(bytes) || bytes <= 0) return zeroLabel;
  const mb = bytes / BYTES_PER_MB;
  if (mb < 1024) {
    return compactMb ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
  }
  return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
}

/**
 * Formats attachment sizes in B / KB / MB (returns empty string when unset or negative).
 */
export function formatFileSize(bytes?: number): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < BYTES_PER_KB) return `${bytes} B`;
  if (bytes < BYTES_PER_MB) return `${Math.round(bytes / BYTES_PER_KB)} KB`;
  return `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
}

export function formatBytesGB(bytes: number): string {
  return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
}

export function formatBytesMB(bytes: number): string {
  return `${Math.round(bytes / BYTES_PER_MB)} MB`;
}

/**
 * Parses model catalog size strings (e.g. "2.4 GB", "850 MB") into integer bytes.
 */
export function parseModelSizeBytes(
  sizeLabel?: string | null,
  fallbackBytes: number = DEFAULT_FALLBACK_MODEL_BYTES,
): number {
  if (!sizeLabel) return fallbackBytes;
  const match = sizeLabel.match(/([\d.]+)\s*(gb|mb)/i);
  if (!match) return fallbackBytes;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return fallbackBytes;
  const multiplier = match[2].toLowerCase() === 'gb' ? BYTES_PER_GB : BYTES_PER_MB;
  return Math.round(value * multiplier);
}

/**
 * Formats elapsed reasoning seconds into compact strings (`0s`, `45s`, `1m 15s`, `1h 1m`).
 */
export function formatThinkingDuration(elapsedSeconds: number): string {
  const safe = Math.max(0, Math.floor(elapsedSeconds));
  if (safe < 60) {
    return `${safe}s`;
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins < 60) {
    return `${mins}m ${secs}s`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours}h ${remMins}m`;
}

/**
 * Formats remaining download ETA seconds (`~2h 5m left`, `~3m 10s left`, `~12s left`).
 */
export function formatEtaSeconds(etaSeconds?: number): string {
  if (etaSeconds === undefined || !Number.isFinite(etaSeconds) || etaSeconds < 0) return '';
  if (etaSeconds >= 3600) {
    const hours = Math.floor(etaSeconds / 3600);
    const mins = Math.floor((etaSeconds % 3600) / 60);
    return mins > 0 ? `~${hours}h ${mins}m left` : `~${hours}h left`;
  }
  if (etaSeconds >= 60) {
    const mins = Math.floor(etaSeconds / 60);
    const secs = Math.floor(etaSeconds % 60);
    return secs > 0 ? `~${mins}m ${secs}s left` : `~${mins}m left`;
  }
  return `~${Math.floor(etaSeconds)}s left`;
}

/**
 * Formats millisecond durations as `m:ss` for media attachment cards.
 */
export function formatMediaDuration(durationMs?: number): string {
  if (!durationMs || !Number.isFinite(durationMs) || durationMs <= 0) return '';
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function formatContextCapLabel(maxContextLength?: number): string {
  if (!maxContextLength || maxContextLength <= 0) return '';
  if (maxContextLength >= 1000000) return '1M';
  if (maxContextLength >= 1000) return `${Math.round(maxContextLength / 1000)}K`;
  return String(maxContextLength);
}
