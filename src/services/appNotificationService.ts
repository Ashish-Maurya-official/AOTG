import { Alert, AlertButton, AlertOptions } from 'react-native';

export type NotificationTone = 'info' | 'success' | 'warning' | 'error';

export type AppAlertOptions = AlertOptions & {
    tone?: NotificationTone;
    presentation?: 'toast' | 'dialog';
};

export interface ToastNotificationOptions {
    title: string;
    message?: string;
    tone?: NotificationTone;
    durationMs?: number;
}

export interface ToastNotificationPayload {
    id: number;
    title: string;
    message?: string;
    tone: NotificationTone;
    durationMs: number;
}

export interface DialogNotificationPayload {
    id: number;
    title: string;
    message?: string;
    buttons: AlertButton[];
    cancelable: boolean;
    tone: NotificationTone;
    onDismiss?: () => void;
}

export type NotificationEvent =
    | { kind: 'toast'; payload: ToastNotificationPayload }
    | { kind: 'dialog'; payload: DialogNotificationPayload };

export const TOAST_DISMISS_ANIM_MS = 170;

export interface ActiveToastState {
    payload: ToastNotificationPayload;
    startedAt: number;
    expiresAt: number;
    isDismissing: boolean;
    targetOverlayId: number | null;
}

type NotificationListener = (event: NotificationEvent) => void;
type ToastOverlayListener = (state: ActiveToastState | null) => void;

const listeners = new Set<NotificationListener>();
const toastOverlayListeners = new Set<ToastOverlayListener>();
let nextNotificationId = 0;
let nextToastOverlayId = 0;
let rootOverlayId: number | null = null;
let modalOverlayIds: number[] = [];
let activeToastState: ActiveToastState | null = null;
let toastAutoHideTimer: ReturnType<typeof setTimeout> | null = null;
let toastDismissTimer: ReturnType<typeof setTimeout> | null = null;

const ERROR_PATTERN =
    /\b(error|failed|failure|denied|invalid|unavailable|cannot|unable|could not|exceeded|full|corrupt|crash|mismatch)\b/i;
const WARNING_PATTERN =
    /\b(warning|required|not ready|limit|too large|missing|stop|interrupt|delete|purge|remove|reset|clear)\b/i;
const SUCCESS_PATTERN =
    /\b(success|successfully|saved|exported|restored|ready|deleted|updated|imported|copied|completed|done|enabled|loaded|unloaded|cleared|freed)\b/i;

export const inferNotificationTone = (
    title: string,
    message?: string,
    buttons?: AlertButton[],
): NotificationTone => {
    if (buttons?.some((btn) => btn.style === 'destructive')) {
        return 'warning';
    }
    const combined = message ? `${title} ${message}` : title;
    if (ERROR_PATTERN.test(combined)) {
        return 'error';
    }
    if (WARNING_PATTERN.test(combined)) {
        return 'warning';
    }
    if (SUCCESS_PATTERN.test(combined)) {
        return 'success';
    }
    return 'info';
};

export const subscribeNotifications = (listener: NotificationListener): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const allocateToastOverlayId = (): number => ++nextToastOverlayId;

const getTargetOverlayId = (): number | null => {
    if (modalOverlayIds.length > 0) {
        return modalOverlayIds[modalOverlayIds.length - 1];
    }
    return rootOverlayId;
};

const clearToastTimers = (): void => {
    if (toastAutoHideTimer) {
        clearTimeout(toastAutoHideTimer);
        toastAutoHideTimer = null;
    }
    if (toastDismissTimer) {
        clearTimeout(toastDismissTimer);
        toastDismissTimer = null;
    }
};

const notifyToastOverlayListeners = (): void => {
    if (activeToastState) {
        const targetOverlayId = getTargetOverlayId();
        if (activeToastState.targetOverlayId !== targetOverlayId) {
            activeToastState = {
                ...activeToastState,
                targetOverlayId,
            };
        }
    }
    toastOverlayListeners.forEach((listener) => {
        listener(activeToastState);
    });
};

export const activateToastOverlay = (overlayId: number, isRoot = false): (() => void) => {
    if (isRoot) {
        rootOverlayId = overlayId;
    } else {
        modalOverlayIds = [...modalOverlayIds.filter((id) => id !== overlayId), overlayId];
    }
    notifyToastOverlayListeners();

    return () => {
        if (isRoot) {
            if (rootOverlayId === overlayId) {
                rootOverlayId = null;
            }
        } else {
            modalOverlayIds = modalOverlayIds.filter((id) => id !== overlayId);
        }
        notifyToastOverlayListeners();
    };
};

export const subscribeToastOverlay = (listener: ToastOverlayListener): (() => void) => {
    toastOverlayListeners.add(listener);
    listener(activeToastState);
    return () => {
        toastOverlayListeners.delete(listener);
    };
};

export const dismissAppToast = (): void => {
    if (!activeToastState || activeToastState.isDismissing) {
        return;
    }
    clearToastTimers();
    activeToastState = {
        ...activeToastState,
        isDismissing: true,
    };
    notifyToastOverlayListeners();

    toastDismissTimer = setTimeout(() => {
        toastDismissTimer = null;
        activeToastState = null;
        notifyToastOverlayListeners();
    }, TOAST_DISMISS_ANIM_MS);
};

export const hasNotificationHostListener = (): boolean =>
    listeners.size > 0 || toastOverlayListeners.size > 0;

const emitNotification = (event: NotificationEvent): void => {
    listeners.forEach((listener) => {
        listener(event);
    });
};

export const showAppToast = (options: ToastNotificationOptions): void => {
    if (!hasNotificationHostListener()) {
        Alert.alert(options.title, options.message);
        return;
    }

    const messageLength = options.message?.length ?? 0;
    const defaultDuration = messageLength > 72 ? 4200 : 3200;
    const payload: ToastNotificationPayload = {
        id: ++nextNotificationId,
        title: options.title,
        message: options.message,
        tone: options.tone ?? inferNotificationTone(options.title, options.message),
        durationMs: options.durationMs ?? defaultDuration,
    };

    clearToastTimers();
    const now = Date.now();
    activeToastState = {
        payload,
        startedAt: now,
        expiresAt: now + payload.durationMs,
        isDismissing: false,
        targetOverlayId: getTargetOverlayId(),
    };
    notifyToastOverlayListeners();

    toastAutoHideTimer = setTimeout(() => {
        toastAutoHideTimer = null;
        dismissAppToast();
    }, payload.durationMs);

    emitNotification({
        kind: 'toast',
        payload,
    });
};

export const notifyAlert = (
    title: string,
    message?: string,
    buttons?: AlertButton[],
    options?: AppAlertOptions,
): void => {
    const resolvedButtons = buttons ?? [];
    if (!hasNotificationHostListener()) {
        const nativeOptions: AlertOptions = { ...(options ?? {}) };
        delete (nativeOptions as AppAlertOptions).tone;
        delete (nativeOptions as AppAlertOptions).presentation;
        const hasNativeOptions = Object.keys(nativeOptions).length > 0;
        if (hasNativeOptions) {
            Alert.alert(title, message, buttons, nativeOptions);
        } else if (buttons !== undefined) {
            Alert.alert(title, message, buttons);
        } else if (message !== undefined) {
            Alert.alert(title, message);
        } else {
            Alert.alert(title);
        }
        return;
    }

    const isLongMessage = (message?.length ?? 0) > 140;
    const explicitPresentation = options?.presentation;
    const showAsToast =
        resolvedButtons.length === 0 &&
        (explicitPresentation === 'toast' ||
            (explicitPresentation === undefined && !isLongMessage));
    const resolvedTone =
        options?.tone ?? inferNotificationTone(title, message, resolvedButtons);

    if (showAsToast) {
        showAppToast({ title, message, tone: resolvedTone });
        return;
    }

    const dialogButtons = resolvedButtons.length > 0 ? resolvedButtons : [{ text: 'OK' }];

    emitNotification({
        kind: 'dialog',
        payload: {
            id: ++nextNotificationId,
            title,
            message,
            buttons: dialogButtons,
            cancelable: options?.cancelable !== false,
            tone: options?.tone ?? inferNotificationTone(title, message, dialogButtons),
            onDismiss: options?.onDismiss,
        },
    });
};
