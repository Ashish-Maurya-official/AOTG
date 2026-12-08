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
}

export default TurboModuleRegistry.get<Spec>('ChatMemoryStorage');
