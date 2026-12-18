import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { LocalServerStatusResult } from '../native/turbo_modules/LLM/NativeLLM';

const LOCAL_SERVER_CFG_KEY = '@aotg/local_api_server_cfg';
const LOCAL_API_TOKEN_KEY = 'local_api_token';

export interface LocalApiServerConfig {
  port: number;
  allowLan: boolean;
}

const DEFAULT_CONFIG: LocalApiServerConfig = {
  port: 11435,
  allowLan: false,
};

function getNativeLlm(): typeof import('../native/turbo_modules/LLM/NativeLLM').default | null {
  try {
    return require('../native/turbo_modules/LLM/NativeLLM').default ?? null;
  } catch {
    return null;
  }
}

function getMemStorage(): typeof import('../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage').default | null {
  try {
    return require('../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage').default ?? null;
  } catch {
    return null;
  }
}

export function generateRandomApiToken(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = 'aotg_';
  for (let i = 0; i < 24; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export interface LocalApiTokenResult {
  token: string;
  persistedInKeystore: boolean;
}

export async function getOrCreateLocalApiTokenWithStatus(): Promise<LocalApiTokenResult> {
  const storage = getMemStorage();
  if (storage && typeof storage.getSecureToken === 'function' && typeof storage.saveSecureToken === 'function') {
    const existing = await storage.getSecureToken(LOCAL_API_TOKEN_KEY).catch(() => '');
    if (existing && existing.trim()) {
      return { token: existing.trim(), persistedInKeystore: true };
    }
    const fresh = generateRandomApiToken();
    const saved = await storage.saveSecureToken(LOCAL_API_TOKEN_KEY, fresh).catch(() => false);
    return { token: saved ? fresh : '', persistedInKeystore: Boolean(saved) };
  }
  return { token: '', persistedInKeystore: false };
}

export async function getOrCreateLocalApiToken(): Promise<string> {
  const res = await getOrCreateLocalApiTokenWithStatus();
  if (res.token) return res.token;
  return generateRandomApiToken();
}

export async function rotateLocalApiTokenWithStatus(): Promise<LocalApiTokenResult> {
  const fresh = generateRandomApiToken();
  const storage = getMemStorage();
  if (storage && typeof storage.saveSecureToken === 'function') {
    const saved = await storage.saveSecureToken(LOCAL_API_TOKEN_KEY, fresh).catch(() => false);
    if (saved) {
      return { token: fresh, persistedInKeystore: true };
    }
  }
  return { token: '', persistedInKeystore: false };
}

export async function rotateLocalApiToken(): Promise<string> {
  const res = await rotateLocalApiTokenWithStatus();
  return res.token || generateRandomApiToken();
}

export async function loadLocalApiServerConfig(): Promise<LocalApiServerConfig> {
  try {
    const raw = await AsyncStorage.getItem(LOCAL_SERVER_CFG_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw);
    const port = Number(parsed?.port);
    return {
      port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 11435,
      allowLan: Boolean(parsed?.allowLan),
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export async function saveLocalApiServerConfig(cfg: LocalApiServerConfig): Promise<void> {
  try {
    await AsyncStorage.setItem(LOCAL_SERVER_CFG_KEY, JSON.stringify(cfg));
  } catch {
    // Non-fatal
  }
}

export function isLocalServerSupported(): boolean {
  const nativeLlm = getNativeLlm();
  return Platform.OS === 'android' && typeof nativeLlm?.startLocalServer === 'function';
}

export async function startLocalApiServer(
  cfg: LocalApiServerConfig,
  token: string,
): Promise<LocalServerStatusResult> {
  const nativeLlm = getNativeLlm();
  if (!isLocalServerSupported() || !nativeLlm?.startLocalServer) {
    throw new Error('Local HTTP server requires native Android support.');
  }
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('An access token could not be stored securely. Check device Keystore availability.');
  }
  await saveLocalApiServerConfig(cfg);
  return nativeLlm.startLocalServer(cfg.port, cfg.allowLan, cleanToken);
}

export async function stopLocalApiServer(): Promise<boolean> {
  const nativeLlm = getNativeLlm();
  if (typeof nativeLlm?.stopLocalServer !== 'function') return false;
  return nativeLlm.stopLocalServer();
}

export async function getLocalApiServerStatus(): Promise<LocalServerStatusResult | null> {
  const nativeLlm = getNativeLlm();
  if (typeof nativeLlm?.getLocalServerStatus !== 'function') return null;
  try {
    return await nativeLlm.getLocalServerStatus();
  } catch {
    return null;
  }
}
