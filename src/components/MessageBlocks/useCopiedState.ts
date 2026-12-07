import { useCallback, useEffect, useRef, useState } from 'react';
import Clipboard from '@react-native-clipboard/clipboard';

const COPIED_RESET_MS = 2000;

/**
 * Shared clipboard copy feedback hook with automatic unmount timer cleanup.
 */
export function useCopiedState(resetMs: number = COPIED_RESET_MS) {
    const [copied, setCopied] = useState(false);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        return () => {
            if (timerRef.current) {
                clearTimeout(timerRef.current);
            }
        };
    }, []);

    const copy = useCallback(
        (value: string) => {
            if (!value) return;
            Clipboard.setString(value);
            setCopied(true);
            if (timerRef.current) {
                clearTimeout(timerRef.current);
            }
            timerRef.current = setTimeout(() => {
                setCopied(false);
                timerRef.current = null;
            }, resetMs);
        },
        [resetMs],
    );

    return { copied, copy };
}
