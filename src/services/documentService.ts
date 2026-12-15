import { NativeEventEmitter, Platform } from 'react-native';
import NativeDocumentProcessor, { DocumentResult } from '../native/turbo_modules/DocumentProcessor/NativeDocumentProcessor';
import NativeChatMemoryStorage from '../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage';
import type { DocumentChunk } from '../utils/BM25';
import { chunkText, retrieveContext } from '../rag/retrieval';

export interface DocumentProgressEvent {
  message: string;
  progress: number;
}

export interface ProcessOptions {
  maxPages?: number;
  maxChars?: number;
  renderPageImages?: boolean;
  maxRenderedPages?: number;
}

export interface SessionDocumentMeta {
  id: string;
  fileName: string;
  mimeType: string;
  sourceUri: string;
  pageCount: number;
  charCount: number;
  chunkCount: number;
  summary?: string;
  createdAt: number;
  isIncognito?: boolean;
}

export interface RagQueryHit {
  id: string;
  docId: string;
  sourceName: string;
  pageLabel?: string | null;
  chunkIndex: number;
  text: string;
  score: number;
}

export interface RagQueryResult {
  totalCandidates: number;
  usedEmbeddings: boolean;
  contextText: string;
  hits: RagQueryHit[];
}

export interface CachedWebPage {
  url: string;
  title: string;
  textContent: string;
  fetchedAt: number;
  expiresAt: number;
}

interface JsFallbackDoc {
  id: string;
  fileName: string;
  mimeType: string;
  sourceUri: string;
  pageCount: number;
  text: string;
  createdAt: number;
  isIncognito: boolean;
}

const jsFallbackDocsBySession = new Map<string, JsFallbackDoc[]>();
const jsFallbackWebCache = new Map<string, CachedWebPage>();

class DocumentServiceImpl {
  private eventEmitter: NativeEventEmitter | null = null;

  constructor() {
    if (Platform.OS === 'android') {
      try {
        this.eventEmitter = new NativeEventEmitter(NativeDocumentProcessor as any);
      } catch (err) {
        console.warn('[DocumentService] Could not initialize NativeEventEmitter:', err);
      }
    }
  }

  /**
   * Process a document natively (extract text, OCR, parse OOXML).
   */
  public async processDocument(filePath: string, options?: ProcessOptions): Promise<DocumentResult> {
    const optionsJson = JSON.stringify(options || {});
    const resultString = await NativeDocumentProcessor.processDocument(filePath, optionsJson);
    const result: DocumentResult = JSON.parse(resultString);
    if (!result.success) {
      throw new Error(result.errorMessage || 'Unknown document processing error');
    }
    return result;
  }

  /**
   * Cancel in-flight processing.
   */
  public cancelProcessing(): Promise<boolean> {
    return NativeDocumentProcessor.cancelProcessing();
  }

  /**
   * Listen to progress events.
   */
  public onProgress(callback: (event: DocumentProgressEvent | any) => void): () => void {
    if (!this.eventEmitter) {
      return () => {};
    }
    const sub = this.eventEmitter.addListener('onDocumentProgress', callback);
    return () => sub.remove();
  }

  /**
   * Helper to chunk the extracted text by semantic boundaries (like pages or paragraphs).
   */
  public chunkDocumentText(text: string): DocumentChunk[] {
    return chunkText(text);
  }

  /**
   * Retrieves the most relevant chunks based on the user's query and a token limit.
   */
  public getRelevantContext(query: string, documentText: string, maxTokens: number = 2000): string {
    // Script-density estimation prevents a single em-dash or accented character from
    // collapsing the entire context budget to 0.75 chars/token.
    const sample = documentText.slice(0, 4000);
    let nonAsciiCount = 0;
    for (let i = 0; i < sample.length; i++) {
      if (sample.charCodeAt(i) > 0x7f) nonAsciiCount++;
    }
    const nonAsciiRatio = sample.length > 0 ? nonAsciiCount / sample.length : 0;
    const charsPerToken = nonAsciiRatio > 0.30 ? 1.6 : 3.4;
    return retrieveContext(query, documentText, Math.floor(Math.max(0, maxTokens) * charsPerToken));
  }

  /**
   * Computes a dynamic character budget (~50% of remaining prompt tokens, clamped 1500..24000).
   */
  public computeDynamicEvidenceMaxChars(remainingTokens: number, fallbackTokens: number = 2000): number {
    const safeRemaining =
      Number.isFinite(remainingTokens) && remainingTokens > 0
        ? remainingTokens
        : fallbackTokens * 2;
    const tokenShare = Math.max(450, Math.floor(safeRemaining * 0.5));
    return Math.min(24000, Math.max(1500, Math.floor(tokenShare * 3.4)));
  }

  public async configureEmbeddingModel(modelPath: string): Promise<boolean> {
    if (typeof NativeChatMemoryStorage?.configureEmbeddingModel === 'function') {
      try {
        return await NativeChatMemoryStorage.configureEmbeddingModel(modelPath);
      } catch {
        return false;
      }
    }
    return false;
  }

  public async indexSessionDocument(params: {
    sessionId: string;
    docId?: string;
    fileName: string;
    mimeType: string;
    sourceUri: string;
    text: string;
    pageCount?: number;
    isIncognito?: boolean;
  }): Promise<{ docId: string; chunkCount: number; charCount: number; embeddedCount: number }> {
    const docId =
      params.docId ||
      `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const isIncognito = Boolean(params.isIncognito);
    if (typeof NativeChatMemoryStorage?.indexSessionDocumentJson === 'function') {
      try {
        const raw = await NativeChatMemoryStorage.indexSessionDocumentJson(
          params.sessionId,
          docId,
          params.fileName,
          params.mimeType,
          params.sourceUri,
          params.text,
          params.pageCount ?? 1,
          isIncognito,
        );
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.docId === 'string') {
          return parsed;
        }
      } catch {
        // Fallback to in-memory JS cache below
      }
    }

    const list = jsFallbackDocsBySession.get(params.sessionId) ?? [];
    const filtered = list.filter((d) => d.id !== docId && d.sourceUri !== params.sourceUri);
    filtered.unshift({
      id: docId,
      fileName: params.fileName,
      mimeType: params.mimeType,
      sourceUri: params.sourceUri,
      pageCount: params.pageCount ?? 1,
      text: params.text,
      createdAt: Date.now(),
      isIncognito,
    });
    jsFallbackDocsBySession.set(params.sessionId, filtered);
    return {
      docId,
      chunkCount: this.chunkDocumentText(params.text).length,
      charCount: params.text.length,
      embeddedCount: 0,
    };
  }

  public async listSessionDocuments(sessionId: string): Promise<SessionDocumentMeta[]> {
    if (!sessionId) return [];
    if (typeof NativeChatMemoryStorage?.listSessionDocumentsJson === 'function') {
      try {
        const raw = await NativeChatMemoryStorage.listSessionDocumentsJson(sessionId);
        const parsed = JSON.parse(raw || '[]');
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // Fallback below
      }
    }
    return (jsFallbackDocsBySession.get(sessionId) ?? []).map((d) => ({
      id: d.id,
      fileName: d.fileName,
      mimeType: d.mimeType,
      sourceUri: d.sourceUri,
      pageCount: d.pageCount,
      charCount: d.text.length,
      chunkCount: this.chunkDocumentText(d.text).length,
      createdAt: d.createdAt,
      isIncognito: d.isIncognito,
    }));
  }

  public async deleteSessionDocument(sessionId: string, docId: string): Promise<boolean> {
    const existing = jsFallbackDocsBySession.get(sessionId);
    if (existing) {
      jsFallbackDocsBySession.set(
        sessionId,
        existing.filter((d) => d.id !== docId),
      );
    }
    if (typeof NativeChatMemoryStorage?.deleteSessionDocument === 'function') {
      try {
        return await NativeChatMemoryStorage.deleteSessionDocument(docId);
      } catch {
        return false;
      }
    }
    return Boolean(existing);
  }

  public async querySessionRag(
    sessionId: string,
    query: string,
    maxChars: number = 6000,
    docIds?: string[],
  ): Promise<RagQueryResult> {
    if (!sessionId) {
      return { totalCandidates: 0, usedEmbeddings: false, contextText: '', hits: [] };
    }
    if (typeof NativeChatMemoryStorage?.querySessionRagJson === 'function') {
      try {
        const raw = await NativeChatMemoryStorage.querySessionRagJson(
          sessionId,
          query,
          maxChars,
          JSON.stringify(docIds ?? []),
        );
        const parsed = JSON.parse(raw || '{}');
        if (parsed && typeof parsed.contextText === 'string') {
          return {
            totalCandidates: Number(parsed.totalCandidates) || 0,
            usedEmbeddings: Boolean(parsed.usedEmbeddings),
            contextText: parsed.contextText,
            hits: Array.isArray(parsed.hits) ? parsed.hits : [],
          };
        }
      } catch {
        // Fallback below
      }
    }

    const docs = (jsFallbackDocsBySession.get(sessionId) ?? []).filter(
      (d) => !docIds?.length || docIds.includes(d.id),
    );
    if (docs.length === 0) {
      return { totalCandidates: 0, usedEmbeddings: false, contextText: '', hits: [] };
    }
    const perDocChars = Math.max(800, Math.floor(maxChars / docs.length));
    const sections = docs
      .map((d) => {
        const excerpt = retrieveContext(query || d.fileName, d.text, perDocChars);
        return excerpt ? `[Source: ${d.fileName}]\n${excerpt}` : '';
      })
      .filter(Boolean);
    const contextText = sections.join('\n\n').slice(0, maxChars);
    return {
      totalCandidates: docs.length,
      usedEmbeddings: false,
      contextText,
      hits: [],
    };
  }

  public async cacheWebPageForRag(params: {
    sessionId?: string;
    url: string;
    title: string;
    content: string;
    ttlMs?: number;
    isIncognito?: boolean;
  }): Promise<boolean> {
    const ttlMs = params.ttlMs ?? 30 * 60 * 1000;
    const now = Date.now();
    jsFallbackWebCache.set(params.url, {
      url: params.url,
      title: params.title,
      textContent: params.content,
      fetchedAt: now,
      expiresAt: now + ttlMs,
    });
    if (typeof NativeChatMemoryStorage?.cacheWebPage === 'function') {
      try {
        return await NativeChatMemoryStorage.cacheWebPage(
          params.sessionId ?? '',
          params.url,
          params.title,
          params.content,
          ttlMs,
          Boolean(params.isIncognito),
        );
      } catch {
        return false;
      }
    }
    return true;
  }

  public async getCachedWebPage(url: string): Promise<CachedWebPage | null> {
    const local = jsFallbackWebCache.get(url);
    if (local && local.expiresAt >= Date.now()) {
      return local;
    }
    jsFallbackWebCache.delete(url);
    if (typeof NativeChatMemoryStorage?.getCachedWebPageJson === 'function') {
      try {
        const raw = await NativeChatMemoryStorage.getCachedWebPageJson(url);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CachedWebPage;
        return parsed?.url ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export default new DocumentServiceImpl();
