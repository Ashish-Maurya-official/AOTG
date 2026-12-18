import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

const isInitialForeground = (state?: AppStateStatus | string | null): boolean =>
  state !== 'background' && state !== 'inactive';

/**
 * Tracks whether the application is currently in the foreground state
 * and optionally invokes `onChange` whenever AppState transitions.
 */
export function useAppActive(
  onChange?: (isActive: boolean, nextState: AppStateStatus) => void,
): boolean {
  const [isAppActive, setIsAppActive] = useState<boolean>(
    () => isInitialForeground(AppState.currentState),
  );
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const nextActive = nextState === 'active';
      setIsAppActive(nextActive);
      onChangeRef.current?.(nextActive, nextState);
    });
    return () => {
      sub.remove();
    };
  }, []);

  return isAppActive;
}

/**
 * Invokes `onResume` when AppState transitions back to `'active'`.
 */
export function useOnAppResume(onResume: () => void): boolean {
  const onResumeRef = useRef(onResume);
  onResumeRef.current = onResume;
  return useAppActive((isActive) => {
    if (isActive) {
      onResumeRef.current();
    }
  });
}
