import {
  hasSecureToken,
  readSecureToken,
  removeSecureToken,
  writeSecureToken,
} from './secureStorage';
import type { BackendType, ModelInfo } from '../store/slices/llmSlice';
import { formatBytes } from '../utils/formatters';
import { inferModelCapabilities } from '../utils/modelMatching';

export const HF_TOKEN_KEYSTORE_KEY = 'hf_pat';

export interface HfModelFileEntry {
  filename: string;
  sizeBytes: number;
  downloadUrl: string;
  extension: '.litertlm' | '.task';
  isRunnableOnLiteRtLm?: boolean;
}

export interface HfModelRepoSummary {
  repoId: string;
  author: string;
  name: string;
  downloads: number;
  likes: number;
  gated: boolean | string;
  tags: string[];
  lastModified?: string;
  compatibleFilesCount: number;
  taskFilesCount?: number;
  libraryName?: string;
  pipelineTag?: string;
  license?: string;
  description?: string;
  runnableFileNames?: string[];
}

export interface HfRepoInspectionResult {
  repoId: string;
  gated: boolean | string;
  files: HfModelFileEntry[];
  tags?: string[];
  libraryName?: string;
  pipelineTag?: string;
  downloads?: number;
  likes?: number;
  lastModified?: string;
  license?: string;
  baseModel?: string;
  description?: string;
}

export class HfHubError extends Error {
  code: 'HF_AUTH_REQUIRED' | 'HF_NETWORK_ERROR' | 'HF_NOT_FOUND';

  constructor(code: 'HF_AUTH_REQUIRED' | 'HF_NETWORK_ERROR' | 'HF_NOT_FOUND', message: string) {
    super(message);
    this.code = code;
  }
}

export async function saveHuggingFaceToken(token: string): Promise<boolean> {
  return writeSecureToken(HF_TOKEN_KEYSTORE_KEY, token.trim());
}

export async function getHuggingFaceToken(): Promise<string> {
  return readSecureToken(HF_TOKEN_KEYSTORE_KEY);
}

export async function hasHuggingFaceToken(): Promise<boolean> {
  return hasSecureToken(HF_TOKEN_KEYSTORE_KEY);
}

export async function clearHuggingFaceToken(): Promise<boolean> {
  return removeSecureToken(HF_TOKEN_KEYSTORE_KEY);
}

function encodeRepoId(repoId: string): string {
  return repoId
    .split('/')
    .map((part) => encodeURIComponent(part.trim()))
    .filter(Boolean)
    .join('/');
}

function encodeFilePath(rfilename: string): string {
  return rfilename
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

export function isLegacyTaskFilename(filename: string): boolean {
  return filename.trim().toLowerCase().endsWith('.task');
}

export function isCompatibleLiteRtFilename(filename: string): boolean {
  return filename.trim().toLowerCase().endsWith('.litertlm');
}

export function buildHfResolveUrl(repoId: string, rfilename: string): string {
  return `https://huggingface.co/${encodeRepoId(repoId)}/resolve/main/${encodeFilePath(rfilename)}`;
}

export function buildHfRepoPageUrl(repoId: string): string {
  return `https://huggingface.co/${encodeRepoId(repoId)}`;
}

const DIRECT_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Extracts a normalized "owner/repo" identifier if the user typed or pasted
 * a direct Hugging Face repository ID or URL.
 */
export function isDirectHfRepoId(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/huggingface\.co\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  if (!cleaned || !DIRECT_REPO_RE.test(cleaned)) return null;
  return cleaned;
}

export type HfSortOption = 'downloads' | 'likes' | 'lastModified';
export type HfFamilyFilter = 'all' | 'gemma' | 'qwen' | 'vision' | 'coder';

export function matchesHfFamilyFilter(
  repo: Pick<HfModelRepoSummary, 'repoId' | 'tags' | 'pipelineTag' | 'runnableFileNames'>,
  family: HfFamilyFilter,
): boolean {
  if (family === 'all') return true;
  const hay = `${repo.repoId} ${repo.pipelineTag || ''} ${repo.tags.join(' ')} ${(repo.runnableFileNames || []).join(' ')}`.toLowerCase();
  if (family === 'vision') {
    return /vision|multimodal|image-text|vlm|gemma-?4|gemma-?3n|-vl\b|_vl\b|internvl|llava|smolvlm|ovis|minicpm-?v/.test(hay);
  }
  return hay.includes(family);
}

async function resolveOptionalToken(explicit?: string): Promise<string> {
  if (explicit && explicit.trim()) return explicit.trim();
  return getHuggingFaceToken().catch(() => '');
}

function extractStringField(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    const first = value.find((v): v is string => typeof v === 'string' && Boolean(v.trim()));
    return first ? first.trim() : undefined;
  }
  return undefined;
}

function extractLicenseFromTags(tags: string[]): string | undefined {
  const lic = tags.find((t) => t.toLowerCase().startsWith('license:'));
  return lic ? lic.slice('license:'.length).trim() || undefined : undefined;
}

function isLiteRtRepoItem(
  item: Record<string, unknown>,
  tags: string[],
  compatCount: number,
): boolean {
  if (compatCount > 0) return true;
  const repoId = typeof item.id === 'string' ? item.id.toLowerCase() : '';
  const lib = typeof item.library_name === 'string' ? item.library_name.toLowerCase() : '';
  if (lib === 'litert-lm' || lib === 'litertlm') return true;
  if (repoId.startsWith('litert-community/')) return true;
  if (repoId.includes('litert-lm') || repoId.includes('litertlm')) return true;
  return tags.some((t) => {
    const lt = t.toLowerCase();
    return lt === 'litert-lm' || lt === 'litertlm';
  });
}

function mapRawRepoItem(item: Record<string, unknown>): HfModelRepoSummary | null {
  const repoId = typeof item.id === 'string' ? item.id : '';
  if (!repoId || !repoId.includes('/')) return null;
  const tags = Array.isArray(item.tags)
    ? item.tags.filter((t): t is string => typeof t === 'string')
    : [];
  const siblings = Array.isArray(item.siblings) ? item.siblings : [];
  const runnableFiles: string[] = [];
  let taskCount = 0;
  for (const s of siblings) {
    if (!s || typeof s !== 'object') continue;
    const rf = (s as { rfilename?: unknown }).rfilename;
    if (typeof rf !== 'string') continue;
    if (isCompatibleLiteRtFilename(rf)) {
      runnableFiles.push(rf);
    } else if (isLegacyTaskFilename(rf)) {
      taskCount += 1;
    }
  }
  const compatCount = runnableFiles.length;
  if (!isLiteRtRepoItem(item, tags, compatCount)) return null;
  // Exclude repos that explicitly have sibling listings containing only .task / non-.litertlm files
  if (siblings.length > 0 && compatCount === 0 && taskCount > 0) return null;

  const cardData =
    item.cardData && typeof item.cardData === 'object'
      ? (item.cardData as Record<string, unknown>)
      : null;
  const libraryName = extractStringField(item.library_name) || extractStringField(cardData?.library_name);
  const pipelineTag = extractStringField(item.pipeline_tag) || extractStringField(cardData?.pipeline_tag);
  const license = extractStringField(cardData?.license) || extractLicenseFromTags(tags);
  const slashIdx = repoId.indexOf('/');
  const author = slashIdx > 0 ? repoId.slice(0, slashIdx) : '';
  const name = slashIdx >= 0 ? repoId.slice(slashIdx + 1) : repoId;
  const summaryParts = [
    pipelineTag ? pipelineTag.replace(/-/g, ' ') : 'LiteRT-LM repository',
    compatCount > 0 ? `${compatCount} .litertlm file${compatCount === 1 ? '' : 's'}` : '',
    license ? `${license}` : '',
  ].filter(Boolean);

  return {
    repoId,
    author,
    name,
    downloads: typeof item.downloads === 'number' ? item.downloads : 0,
    likes: typeof item.likes === 'number' ? item.likes : 0,
    gated: typeof item.gated === 'boolean' || typeof item.gated === 'string' ? item.gated : false,
    tags,
    lastModified: typeof item.lastModified === 'string' ? item.lastModified : undefined,
    compatibleFilesCount: compatCount,
    taskFilesCount: taskCount > 0 ? taskCount : undefined,
    libraryName,
    pipelineTag,
    license,
    description: summaryParts.join(' · '),
    runnableFileNames: runnableFiles.slice(0, 3),
  };
}

async function runHfListQuery(
  params: URLSearchParams,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<Array<Record<string, unknown>>> {
  const response = await fetch(`https://huggingface.co/api/models?${params.toString()}`, {
    method: 'GET',
    headers,
    signal,
  });
  if (response.status === 401 || response.status === 403) {
    throw new HfHubError('HF_AUTH_REQUIRED', 'Hugging Face authentication required or token invalid.');
  }
  if (!response.ok) {
    throw new HfHubError('HF_NETWORK_ERROR', `Hugging Face search failed (${response.status})`);
  }
  const rawList = (await response.json()) as Array<Record<string, unknown>>;
  return Array.isArray(rawList) ? rawList : [];
}

function isGenericLiteRtQuery(cleanQuery: string): boolean {
  const lower = cleanQuery.toLowerCase();
  return (
    !lower ||
    lower === 'litert' ||
    lower === 'litertlm' ||
    lower === 'litert-lm' ||
    lower === 'litert-community'
  );
}

export async function searchHuggingFaceLiteRtModels(
  query: string,
  opts?: {
    limit?: number;
    token?: string;
    signal?: AbortSignal;
    sort?: HfSortOption;
    family?: HfFamilyFilter;
  },
): Promise<HfModelRepoSummary[]> {
  const limit = Math.max(1, Math.min(30, opts?.limit ?? 15));
  const sort = opts?.sort || 'downloads';
  const family = opts?.family || 'all';
  const cleanQuery = query.trim();
  const isGeneric = isGenericLiteRtQuery(cleanQuery);
  const queryLimit = String(limit * 2);

  const token = await resolveOptionalToken(opts?.token);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const makeParams = (extra: Record<string, string>) =>
    new URLSearchParams({
      ...extra,
      sort,
      direction: '-1',
      limit: queryLimit,
      full: 'true',
    });

  const baseQueries = isGeneric
    ? [
        makeParams({ author: 'litert-community' }),
        makeParams({ filter: 'litert-lm' }),
        makeParams({ filter: 'litertlm' }),
      ]
    : [
        makeParams({ search: cleanQuery, filter: 'litert-lm' }),
        makeParams({ search: cleanQuery, author: 'litert-community' }),
        makeParams({ search: cleanQuery, filter: 'litertlm' }),
      ];

  const settled = await Promise.allSettled(
    baseQueries.map((params) => runHfListQuery(params, headers, opts?.signal)),
  );

  const deduped = new Map<string, HfModelRepoSummary>();
  let authError: HfHubError | null = null;
  let lastError: unknown = null;
  let anySucceeded = false;

  const absorb = (items: Array<Record<string, unknown>>) => {
    for (const item of items) {
      const mapped = mapRawRepoItem(item);
      if (!mapped) continue;
      const key = mapped.repoId.toLowerCase();
      const prev = deduped.get(key);
      if (!prev || mapped.compatibleFilesCount > prev.compatibleFilesCount) {
        deduped.set(key, mapped);
      }
    }
  };

  for (const res of settled) {
    if (res.status === 'fulfilled') {
      anySucceeded = true;
      absorb(res.value);
    } else if (res.reason instanceof HfHubError && res.reason.code === 'HF_AUTH_REQUIRED') {
      authError = res.reason;
    } else {
      lastError = res.reason;
    }
  }

  // Fallback keyword search when filtered queries yield very few matches for a specific term.
  if (!isGeneric && deduped.size < 3 && !opts?.signal?.aborted) {
    try {
      const extra = await runHfListQuery(makeParams({ search: cleanQuery }), headers, opts?.signal);
      anySucceeded = true;
      absorb(extra);
    } catch (err) {
      if (err instanceof HfHubError && err.code === 'HF_AUTH_REQUIRED') {
        authError = err;
      } else {
        lastError = err;
      }
    }
  }

  if (!anySucceeded) {
    if (authError) throw authError;
    if (lastError instanceof Error) throw lastError;
    throw new HfHubError('HF_NETWORK_ERROR', 'Hugging Face search failed.');
  }

  const filtered = Array.from(deduped.values()).filter((summary) =>
    matchesHfFamilyFilter(summary, family),
  );

  filtered.sort((a, b) => {
    const compatDiff = Number(b.compatibleFilesCount > 0) - Number(a.compatibleFilesCount > 0);
    if (compatDiff !== 0) return compatDiff;
    if (sort === 'likes') return b.likes - a.likes;
    if (sort === 'lastModified') {
      const bt = b.lastModified ? Date.parse(b.lastModified) || 0 : 0;
      const at = a.lastModified ? Date.parse(a.lastModified) || 0 : 0;
      return bt - at;
    }
    return b.downloads - a.downloads;
  });

  return filtered.slice(0, limit);
}

export async function fetchHuggingFaceRepoFiles(
  repoId: string,
  opts?: { token?: string; signal?: AbortSignal },
): Promise<HfRepoInspectionResult> {
  const cleanRepo = repoId.trim().replace(/^https?:\/\/huggingface\.co\//i, '').replace(/\/+$/, '');
  if (!cleanRepo || !cleanRepo.includes('/')) {
    throw new HfHubError('HF_NOT_FOUND', 'Repository ID must be in "owner/repo" format.');
  }

  const token = await resolveOptionalToken(opts?.token);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(
    `https://huggingface.co/api/models/${encodeRepoId(cleanRepo)}?blobs=true`,
    {
      method: 'GET',
      headers,
      signal: opts?.signal,
    },
  );

  if (response.status === 401 || response.status === 403) {
    throw new HfHubError(
      'HF_AUTH_REQUIRED',
      `Repository "${cleanRepo}" requires an authorized Hugging Face token (PAT) and license acceptance.`,
    );
  }
  if (response.status === 404) {
    throw new HfHubError('HF_NOT_FOUND', `Repository "${cleanRepo}" was not found on Hugging Face.`);
  }
  if (!response.ok) {
    throw new HfHubError('HF_NETWORK_ERROR', `Failed to inspect "${cleanRepo}" (${response.status}).`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  const tags = Array.isArray(data.tags)
    ? data.tags.filter((t): t is string => typeof t === 'string')
    : [];
  const cardData =
    data.cardData && typeof data.cardData === 'object'
      ? (data.cardData as Record<string, unknown>)
      : null;
  const siblings = Array.isArray(data.siblings) ? data.siblings : [];
  const files: HfModelFileEntry[] = [];

  for (const s of siblings) {
    if (!s || typeof s !== 'object') continue;
    const obj = s as Record<string, unknown>;
    const rfilename = typeof obj.rfilename === 'string' ? obj.rfilename : '';
    const isLiteRt = isCompatibleLiteRtFilename(rfilename);
    const isTask = isLegacyTaskFilename(rfilename);
    if (!isLiteRt && !isTask) continue;
    const lfs = obj.lfs && typeof obj.lfs === 'object' ? (obj.lfs as Record<string, unknown>) : null;
    const sizeBytes =
      typeof obj.size === 'number' && Number.isFinite(obj.size)
        ? obj.size
        : typeof lfs?.size === 'number' && Number.isFinite(lfs.size)
          ? lfs.size
          : 0;
    const ext = isTask ? '.task' : '.litertlm';
    files.push({
      filename: rfilename,
      sizeBytes,
      downloadUrl: buildHfResolveUrl(cleanRepo, rfilename),
      extension: ext,
      isRunnableOnLiteRtLm: isLiteRt,
    });
  }

  files.sort((a, b) => {
    const runnableDiff = Number(b.isRunnableOnLiteRtLm !== false) - Number(a.isRunnableOnLiteRtLm !== false);
    if (runnableDiff !== 0) return runnableDiff;
    return a.sizeBytes - b.sizeBytes;
  });

  const libraryName = extractStringField(data.library_name) || extractStringField(cardData?.library_name);
  const pipelineTag = extractStringField(data.pipeline_tag) || extractStringField(cardData?.pipeline_tag);
  const license = extractStringField(cardData?.license) || extractLicenseFromTags(tags);
  const baseModel = extractStringField(cardData?.base_model);

  return {
    repoId: cleanRepo,
    gated: typeof data.gated === 'boolean' || typeof data.gated === 'string' ? data.gated : false,
    files,
    tags,
    libraryName,
    pipelineTag,
    downloads: typeof data.downloads === 'number' ? data.downloads : undefined,
    likes: typeof data.likes === 'number' ? data.likes : undefined,
    lastModified: typeof data.lastModified === 'string' ? data.lastModified : undefined,
    license,
    baseModel,
    description: [
      pipelineTag ? pipelineTag.replace(/-/g, ' ') : 'LiteRT-LM repository',
      baseModel ? `Base: ${baseModel}` : '',
      license ? `License: ${license}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

export function buildHfRepoModelInfo(repo: HfModelRepoSummary): ModelInfo {
  const hint = `${repo.repoId} ${repo.tags.join(' ')} ${(repo.runnableFileNames || []).join(' ')}`;
  const inferred = inferModelCapabilities(hint);
  const fileCountLabel =
    repo.compatibleFilesCount > 0
      ? `${repo.compatibleFilesCount} file${repo.compatibleFilesCount === 1 ? '' : 's'}`
      : 'Repo';
  return {
    id: `hf-repo-${repo.repoId.replace(/[^a-zA-Z0-9._-]/g, '-')}`,
    name: repo.name,
    tag: repo.author || 'hf-hub',
    size: fileCountLabel,
    description:
      repo.description ||
      `${repo.downloads.toLocaleString()} downloads · ${repo.likes} likes on Hugging Face Hub.`,
    url: buildHfRepoPageUrl(repo.repoId),
    fileName: repo.runnableFileNames?.[0] || repo.repoId,
    badge:
      repo.author === 'litert-community'
        ? 'Official'
        : inferred.badge && inferred.badge !== 'Custom'
          ? inferred.badge
          : 'HF Hub',
    supportsVision: inferred.supportsVision ?? /image-text|vision/.test(repo.pipelineTag || ''),
    supportsAudio: inferred.supportsAudio ?? false,
    supportsThinking: inferred.supportsThinking ?? false,
    supportedBackends: (inferred.supportedBackends || ['GPU', 'CPU']) as BackendType[],
    maxContextLength: inferred.maxContextLength || 4096,
    quantization: inferred.quantization,
    isEmbedding: inferred.isEmbedding ?? false,
    isCoder: inferred.isCoder ?? false,
    isInstruct: inferred.isInstruct ?? true,
    supportsFunctionCalling: inferred.supportsFunctionCalling ?? false,
    isDraftModel: false,
    isASR: inferred.isASR ?? false,
  };
}

export function buildHfFileModelInfo(
  repoId: string,
  file: HfModelFileEntry,
  repoMeta?: Partial<HfRepoInspectionResult>,
): ModelInfo {
  const baseFile = file.filename.split('/').pop() || file.filename;
  const tagHay = `${repoId} ${baseFile} ${(repoMeta?.tags || []).join(' ')}`;
  const inferred = inferModelCapabilities(tagHay);
  const sizeLabel = formatBytes(file.sizeBytes, { zeroLabel: 'Unknown', compactMb: true });
  const isTask = file.extension === '.task' || file.isRunnableOnLiteRtLm === false;
  return {
    id: `hf-file-${repoId}-${file.filename}`.replace(/[^a-zA-Z0-9._-]/g, '-'),
    name: baseFile.replace(/\.(litertlm|task)$/i, ''),
    tag: repoId.split('/')[0] || 'hf-hub',
    size: sizeLabel,
    description: isTask
      ? `Legacy MediaPipe .task bundle in ${repoId}. Incompatible with LiteRT-LM 0.20.0.`
      : repoMeta?.description
        ? `${repoMeta.description} · From ${repoId}`
        : `LiteRT-LM package from ${repoId} on Hugging Face Hub.`,
    url: file.downloadUrl,
    fileName: baseFile,
    badge: isTask
      ? 'Legacy'
      : inferred.badge && inferred.badge !== 'Custom'
        ? inferred.badge
        : 'HF Hub',
    supportsVision: inferred.supportsVision ?? /image-text|vision/.test(repoMeta?.pipelineTag || ''),
    supportsAudio: inferred.supportsAudio ?? false,
    supportsThinking: inferred.supportsThinking ?? false,
    supportedBackends: (inferred.supportedBackends || ['GPU', 'CPU']) as BackendType[],
    maxContextLength: inferred.maxContextLength || 4096,
    quantization: inferred.quantization,
    isEmbedding: inferred.isEmbedding ?? false,
    isCoder: inferred.isCoder ?? false,
    isInstruct: inferred.isInstruct ?? true,
    supportsFunctionCalling: inferred.supportsFunctionCalling ?? false,
    isDraftModel: false,
    isASR: inferred.isASR ?? false,
  };
}
