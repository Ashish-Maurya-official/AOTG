import { useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_COPIED_RESET_MS = 2000;

export function writeTextToClipboard(value: string): boolean {
  try {
    const mod = require('@react-native-clipboard/clipboard');
    const api = mod?.default ?? mod;
    if (typeof api?.setString === 'function') {
      api.setString(value);
      return true;
    }
  } catch {
    // Headless test environments without RNCClipboard TurboModule
  }
  return false;
}

export interface UseCopiedStateOptions {
  resetMs?: number;
  onCopySuccess?: () => void;
}

/**
 * Shared clipboard copy feedback hook with key tracking, optional feedback callback,
 * and automatic unmount timer cleanup.
 */
export function useCopiedState(resetMsOrOptions: number | UseCopiedStateOptions = DEFAULT_COPIED_RESET_MS) {
  const resetMs =
    typeof resetMsOrOptions === 'number'
      ? resetMsOrOptions
      : (resetMsOrOptions.resetMs ?? DEFAULT_COPIED_RESET_MS);
  const onCopySuccessRef = useRef(
    typeof resetMsOrOptions === 'number' ? undefined : resetMsOrOptions.onCopySuccess,
  );
  onCopySuccessRef.current =
    typeof resetMsOrOptions === 'number' ? undefined : resetMsOrOptions.onCopySuccess;

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const copy = useCallback(
    (value: string, key = '__default__') => {
      if (!value) return;
      writeTextToClipboard(value);
      setCopiedKey(key);
      onCopySuccessRef.current?.();
      clearTimer();
      timerRef.current = setTimeout(() => {
        setCopiedKey(null);
        timerRef.current = null;
      }, resetMs);
    },
    [clearTimer, resetMs],
  );

  const reset = useCallback(() => {
    clearTimer();
    setCopiedKey(null);
  }, [clearTimer]);

  return {
    copied: copiedKey !== null,
    copiedKey,
    copy,
    reset,
  };
}
