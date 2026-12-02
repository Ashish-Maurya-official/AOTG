import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  configure(definitionsJson: string, instructions: string): Promise<boolean>;
  resolveTool(requestId: string, resultJson: string): Promise<boolean>;
  fetchPage(requestId: string, url: string): Promise<string>;
  fetchBatch(batchId: string, requestsJson: string): Promise<string>;
  renderPage(requestId: string, url: string): Promise<string>;
  saveSource(url: string): Promise<string>;
  searchSources(query: string): Promise<string>;
  listSources(): Promise<string>;
  deleteSource(url: string): Promise<boolean>;
  sourceStatus(): Promise<string>;
  clearSources(): Promise<boolean>;
  cancelFetch(requestId: string): Promise<boolean>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.get<Spec>('AgentTools');
