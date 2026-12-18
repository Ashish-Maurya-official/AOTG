import NativeChatMemoryStorage from '../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage';

export interface SecureStorageModule {
  saveSecureToken?: (slot: string, value: string) => Promise<boolean>;
  getSecureToken?: (slot: string) => Promise<string | null>;
  hasSecureToken?: (slot: string) => Promise<boolean>;
  deleteSecureToken?: (slot: string) => Promise<boolean>;
}

/**
 * Resolves the native Keystore-backed secure token storage TurboModule safely
 * in both runtime and lightweight Jest environments.
 */
export function getSecureStorageModule(): SecureStorageModule | null {
  try {
    if (NativeChatMemoryStorage) {
      return NativeChatMemoryStorage;
    }
  } catch {
    // Fall back to dynamic require below.
  }
  try {
    return (
      require('../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage').default ?? null
    );
  } catch {
    return null;
  }
}

export async function writeSecureToken(slot: string, value: string): Promise<boolean> {
  const storage = getSecureStorageModule();
  if (!storage || typeof storage.saveSecureToken !== 'function') {
    return false;
  }
  try {
    return Boolean(await storage.saveSecureToken(slot, value));
  } catch {
    return false;
  }
}

export async function readSecureToken(slot: string): Promise<string> {
  const storage = getSecureStorageModule();
  if (!storage || typeof storage.getSecureToken !== 'function') {
    return '';
  }
  try {
    return (await storage.getSecureToken(slot)) || '';
  } catch {
    return '';
  }
}

export async function removeSecureToken(slot: string): Promise<boolean> {
  const storage = getSecureStorageModule();
  if (!storage || typeof storage.deleteSecureToken !== 'function') {
    return false;
  }
  try {
    return Boolean(await storage.deleteSecureToken(slot));
  } catch {
    return false;
  }
}

export async function hasSecureToken(slot: string): Promise<boolean> {
  const storage = getSecureStorageModule();
  if (!storage || typeof storage.hasSecureToken !== 'function') {
    return false;
  }
  try {
    return Boolean(await storage.hasSecureToken(slot));
  } catch {
    return false;
  }
}
