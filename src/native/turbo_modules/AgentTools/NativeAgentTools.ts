import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  configure(definitionsJson: string, instructions: string): Promise<boolean>;
  resolveTool(requestId: string, resultJson: string): Promise<boolean>;
  resolveRoute(requestId: string, routeJson: string): Promise<boolean>;
  fetchPage(requestId: string, url: string): Promise<string>;
  discoverLinks(requestId: string, url: string, selector: string, nextSelector: string, postQuery: boolean): Promise<string>;
  renderPage(requestId: string, url: string): Promise<string>;
  scheduleResearch(id: string, initial: string, expires: number): Promise<boolean>;
  currentResearch(): Promise<string>;
  researchCheckpoint(id: string, lease: string, value: string): Promise<string>;
  finishResearch(id: string, lease: string, retry: boolean): Promise<boolean>;
  cancelResearch(id: string): Promise<boolean>;
  publisherDomains(urlsJson: string): Promise<string>;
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
