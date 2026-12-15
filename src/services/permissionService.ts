import { AppState, Linking, PermissionsAndroid, Platform } from 'react-native';

function getCameraPickerModule():
  | typeof import('../native/turbo_modules/CameraPicker/NativeCameraPicker').default
  | null {
  try {
    return require('../native/turbo_modules/CameraPicker/NativeCameraPicker').default ?? null;
  } catch {
    return null;
  }
}

export type PermissionKind =
  | 'microphone'
  | 'notifications'
  | 'bluetooth'
  | 'camera'
  | 'photos';

export type PermissionState = 'granted' | 'denied' | 'blocked';

const NO_DIALOG_GUARD_MS = 250;
let notificationPromptedThisSession = false;

function getAndroidApiLevel(): number {
  if (Platform.OS !== 'android') return 0;
  const parsed =
    typeof Platform.Version === 'number'
      ? Platform.Version
      : parseInt(String(Platform.Version), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getAndroidPermissionString(kind: PermissionKind): string | null {
  if (Platform.OS !== 'android') return null;
  const api = getAndroidApiLevel();
  switch (kind) {
    case 'microphone':
      return PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
    case 'notifications':
      return api >= 33 ? PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS ?? null : null;
    case 'bluetooth':
      return api >= 31 ? PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT ?? null : null;
    case 'camera':
      return PermissionsAndroid.PERMISSIONS.CAMERA;
    case 'photos':
      return api >= 33
        ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES ?? null
        : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE ?? null;
    default:
      return null;
  }
}

export async function checkPermission(kind: PermissionKind): Promise<PermissionState> {
  if (Platform.OS === 'android') {
    const perm = getAndroidPermissionString(kind);
    if (!perm) return 'granted';
    if (typeof PermissionsAndroid.check !== 'function') return 'denied';
    try {
      const granted = await PermissionsAndroid.check(perm as any);
      return granted ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }

  if (Platform.OS === 'ios') {
    if (kind === 'notifications' || kind === 'bluetooth') {
      return 'granted';
    }
    const cameraPicker = getCameraPickerModule();
    if (typeof cameraPicker?.checkPermissions === 'function') {
      try {
        const status = await cameraPicker.checkPermissions();
        if (kind === 'microphone') return status.microphone === true ? 'granted' : 'denied';
        if (kind === 'camera') return status.camera === true ? 'granted' : 'denied';
        if (kind === 'photos') {
          return status.photoLibrary === 'granted' || status.photoLibrary === 'limited'
            ? 'granted'
            : 'denied';
        }
      } catch {
        return 'denied';
      }
    }
    return 'denied';
  }

  return 'denied';
}

export async function requestPermission(kind: PermissionKind): Promise<PermissionState> {
  const already = await checkPermission(kind);
  if (already === 'granted') return 'granted';

  if (Platform.OS === 'android') {
    const perm = getAndroidPermissionString(kind);
    if (!perm) return 'granted';
    if (typeof PermissionsAndroid.request !== 'function') return 'denied';

    if (kind === 'notifications') {
      notificationPromptedThisSession = true;
    }

    let sawAppStateTransition = false;
    const sub =
      typeof AppState?.addEventListener === 'function'
        ? AppState.addEventListener('change', (nextState) => {
            if (nextState !== 'active') {
              sawAppStateTransition = true;
            }
          })
        : null;

    const startedAt = Date.now();
    try {
      const result = await PermissionsAndroid.request(perm as any);
      if (result === PermissionsAndroid.RESULTS.GRANTED) {
        return 'granted';
      }
      if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
        return 'blocked';
      }
      // Android 15/16 silent suppression returns 'denied' quickly without presenting a system dialog
      // and without blurring AppState. Treat fast no-dialog suppression as 'blocked'.
      const elapsed = Date.now() - startedAt;
      if (!sawAppStateTransition && elapsed < NO_DIALOG_GUARD_MS) {
        return 'blocked';
      }
      return 'denied';
    } catch {
      return 'denied';
    } finally {
      sub?.remove?.();
    }
  }

  if (Platform.OS === 'ios') {
    if (kind === 'notifications' || kind === 'bluetooth') {
      return 'granted';
    }
    const cameraPicker = getCameraPickerModule();
    if (typeof cameraPicker?.requestPermissions === 'function') {
      try {
        const res = await cameraPicker.requestPermissions(
          kind === 'microphone',
          kind === 'photos',
        );
        if (kind === 'microphone') return res.microphone === true ? 'granted' : 'blocked';
        if (kind === 'camera') return res.camera === true ? 'granted' : 'blocked';
        if (kind === 'photos') {
          return res.photoLibrary === 'granted' || res.photoLibrary === 'limited'
            ? 'granted'
            : 'blocked';
        }
      } catch {
        return 'denied';
      }
    }
    return 'denied';
  }

  return 'denied';
}

export async function ensureNotificationPermissionOnce(): Promise<PermissionState> {
  if (Platform.OS !== 'android') return 'granted';
  const current = await checkPermission('notifications');
  if (current === 'granted') return 'granted';
  if (notificationPromptedThisSession) return current;
  return requestPermission('notifications');
}

export async function openAppPermissionSettings(): Promise<boolean> {
  if (Platform.OS === 'ios') {
    const cameraPicker = getCameraPickerModule();
    if (typeof cameraPicker?.openAppSettings === 'function') {
      try {
        const ok = await cameraPicker.openAppSettings();
        if (ok) return true;
      } catch {
        // Fallback to RN Linking below
      }
    }
  }
  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}

export function subscribePermissionResumeRecheck(
  kind: PermissionKind,
  onState: (state: PermissionState) => void,
): () => void {
  if (typeof AppState?.addEventListener !== 'function') return () => {};
  let prevState = AppState.currentState;
  const sub = AppState.addEventListener('change', (nextState) => {
    if (prevState !== 'active' && nextState === 'active') {
      checkPermission(kind).then(onState).catch(() => {});
    }
    prevState = nextState;
  });
  return () => sub?.remove?.();
}

export function resetPermissionSessionFlagsForTests(): void {
  notificationPromptedThisSession = false;
}
