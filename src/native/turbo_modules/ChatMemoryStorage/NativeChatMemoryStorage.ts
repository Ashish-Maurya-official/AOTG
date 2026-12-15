import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  migrateLegacyJson(
    sessionsJson: string,
    activeSessionId: string,
    personalizationJson: string,
  ): Promise<boolean>;
  listSessionIndexJson(): Promise<string>;
  getSessionJson(sessionId: string): Promise<string>;
  upsertSessionJson(sessionJson: string): Promise<boolean>;
  updateSessionFieldsJson(sessionId: string, patchJson: string): Promise<string>;
  deleteSession(sessionId: string): Promise<boolean>;
  clearAllSessions(): Promise<boolean>;
  searchSessionsJson(query: string, includeArchived: boolean): Promise<string>;
  getActiveSessionId(): Promise<string>;
  setActiveSessionId(sessionId: string): Promise<boolean>;
  getPersonalizationJson(): Promise<string>;
  savePersonalizationJson(stateJson: string): Promise<boolean>;
  exportAllSessionsJson(): Promise<string>;
  configureEmbeddingModel?(modelPath: string): Promise<boolean>;
  indexSessionDocumentJson?(
    sessionId: string,
    docId: string,
    fileName: string,
    mimeType: string,
    sourceUri: string,
    text: string,
    pageCount: number,
    isIncognito: boolean,
  ): Promise<string>;
  listSessionDocumentsJson?(sessionId: string): Promise<string>;
  deleteSessionDocument?(docId: string): Promise<boolean>;
  querySessionRagJson?(
    sessionId: string,
    query: string,
    maxChars: number,
    docIdsJson: string,
  ): Promise<string>;
  cacheWebPage?(
    sessionId: string,
    url: string,
    title: string,
    content: string,
    ttlMs: number,
    isIncognito: boolean,
  ): Promise<boolean>;
  getCachedWebPageJson?(url: string): Promise<string>;
  saveSecureToken?(key: string, value: string): Promise<boolean>;
  getSecureToken?(key: string): Promise<string>;
  hasSecureToken?(key: string): Promise<boolean>;
  deleteSecureToken?(key: string): Promise<boolean>;
}

export default TurboModuleRegistry.get<Spec>('ChatMemoryStorage');
