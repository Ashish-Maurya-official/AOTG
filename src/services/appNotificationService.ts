import { Alert, AlertButton, AlertOptions } from 'react-native';

export type NotificationTone = 'info' | 'success' | 'warning' | 'error';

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

type NotificationListener = (event: NotificationEvent) => void;

const listeners = new Set<NotificationListener>();
let nextNotificationId = 0;

const ERROR_PATTERN =
    /\b(error|failed|failure|denied|invalid|unavailable|cannot|unable|exceeded|full|corrupt|crash|mismatch)\b/i;
const WARNING_PATTERN =
    /\b(warning|required|not ready|limit|too large|missing|stop|interrupt|delete|purge|remove|reset|clear)\b/i;
const SUCCESS_PATTERN =
    /\b(success|saved|exported|restored|ready|deleted|updated|imported|copied|completed|done|enabled|loaded|unloaded)\b/i;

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

export const hasNotificationHostListener = (): boolean => listeners.size > 0;

const emitNotification = (event: NotificationEvent): void => {
    listeners.forEach((listener) => {
        listener(event);
    });
};

export const showAppToast = (options: ToastNotificationOptions): void => {
    if (listeners.size === 0) {
        Alert.alert(options.title, options.message);
        return;
    }

    const messageLength = options.message?.length ?? 0;
    const defaultDuration = messageLength > 72 ? 4200 : 3200;

    emitNotification({
        kind: 'toast',
        payload: {
            id: ++nextNotificationId,
            title: options.title,
            message: options.message,
            tone: options.tone ?? inferNotificationTone(options.title, options.message),
            durationMs: options.durationMs ?? defaultDuration,
        },
    });
};

export const notifyAlert = (
    title: string,
    message?: string,
    buttons?: AlertButton[],
    options?: AlertOptions,
): void => {
    if (listeners.size === 0) {
        if (options !== undefined) {
            Alert.alert(title, message, buttons, options);
        } else if (buttons !== undefined) {
            Alert.alert(title, message, buttons);
        } else if (message !== undefined) {
            Alert.alert(title, message);
        } else {
            Alert.alert(title);
        }
        return;
    }

    const resolvedButtons = buttons ?? [];
    const isSimpleNotice =
        resolvedButtons.length === 0 ||
        (resolvedButtons.length === 1 && typeof resolvedButtons[0]?.onPress !== 'function');

    if (isSimpleNotice) {
        showAppToast({ title, message });
        return;
    }

    emitNotification({
        kind: 'dialog',
        payload: {
            id: ++nextNotificationId,
            title,
            message,
            buttons: resolvedButtons,
            cancelable: options?.cancelable !== false,
            tone: inferNotificationTone(title, message, resolvedButtons),
            onDismiss: options?.onDismiss,
        },
    });
};
