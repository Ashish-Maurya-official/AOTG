import NativeChatMemoryStorage from '../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage';

export const HF_TOKEN_KEYSTORE_KEY = 'hf_pat';

export interface HfModelFileEntry {
  filename: string;
  sizeBytes: number;
  downloadUrl: string;
  extension: '.litertlm' | '.task';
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
}

export interface HfRepoInspectionResult {
  repoId: string;
  gated: boolean | string;
  files: HfModelFileEntry[];
}

export class HfHubError extends Error {
  code: 'HF_AUTH_REQUIRED' | 'HF_NETWORK_ERROR' | 'HF_NOT_FOUND';

  constructor(code: 'HF_AUTH_REQUIRED' | 'HF_NETWORK_ERROR' | 'HF_NOT_FOUND', message: string) {
    super(message);
    this.code = code;
  }
}

export async function saveHuggingFaceToken(token: string): Promise<boolean> {
  if (typeof NativeChatMemoryStorage?.saveSecureToken === 'function') {
    return NativeChatMemoryStorage.saveSecureToken(HF_TOKEN_KEYSTORE_KEY, token.trim());
  }
  return false;
}

export async function getHuggingFaceToken(): Promise<string> {
  if (typeof NativeChatMemoryStorage?.getSecureToken === 'function') {
    return (await NativeChatMemoryStorage.getSecureToken(HF_TOKEN_KEYSTORE_KEY)) || '';
  }
  return '';
}

export async function hasHuggingFaceToken(): Promise<boolean> {
  if (typeof NativeChatMemoryStorage?.hasSecureToken === 'function') {
    return Boolean(await NativeChatMemoryStorage.hasSecureToken(HF_TOKEN_KEYSTORE_KEY));
  }
  return false;
}

export async function clearHuggingFaceToken(): Promise<boolean> {
  if (typeof NativeChatMemoryStorage?.deleteSecureToken === 'function') {
    return NativeChatMemoryStorage.deleteSecureToken(HF_TOKEN_KEYSTORE_KEY);
  }
  return false;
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

export function isCompatibleLiteRtFilename(filename: string): boolean {
  const lower = filename.trim().toLowerCase();
  return lower.endsWith('.litertlm') || lower.endsWith('.task');
}

export function buildHfResolveUrl(repoId: string, rfilename: string): string {
  return `https://huggingface.co/${encodeRepoId(repoId)}/resolve/main/${encodeFilePath(rfilename)}`;
}

export function buildHfRepoPageUrl(repoId: string): string {
  return `https://huggingface.co/${encodeRepoId(repoId)}`;
}

export type HfSortOption = 'downloads' | 'likes' | 'lastModified';
export type HfFamilyFilter = 'all' | 'gemma' | 'qwen' | 'vision' | 'coder';

export function matchesHfFamilyFilter(
  repo: Pick<HfModelRepoSummary, 'repoId' | 'tags'>,
  family: HfFamilyFilter,
): boolean {
  if (family === 'all') return true;
  const hay = `${repo.repoId} ${repo.tags.join(' ')}`.toLowerCase();
  if (family === 'vision') {
    return /vision|multimodal|image-text|gemma-?4|gemma-?3n|-vl\b/.test(hay);
  }
  return hay.includes(family);
}

async function resolveOptionalToken(explicit?: string): Promise<string> {
  if (explicit && explicit.trim()) return explicit.trim();
  return getHuggingFaceToken().catch(() => '');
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
  const baseSearch = cleanQuery || 'litertlm';
  const familyHint =
    family === 'all' || baseSearch.toLowerCase().includes(family)
      ? ''
      : family === 'vision'
        ? ' gemma'
        : ` ${family}`;
  const effectiveSearch = `${baseSearch}${familyHint}`.trim();
  const params = new URLSearchParams({
    search: effectiveSearch,
    sort,
    direction: '-1',
    limit: String(limit * 2),
    full: 'true',
  });
  const token = await resolveOptionalToken(opts?.token);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`https://huggingface.co/api/models?${params.toString()}`, {
    method: 'GET',
    headers,
    signal: opts?.signal,
  });

  if (response.status === 401 || response.status === 403) {
    throw new HfHubError('HF_AUTH_REQUIRED', 'Hugging Face authentication required or token invalid.');
  }
  if (!response.ok) {
    throw new HfHubError('HF_NETWORK_ERROR', `Hugging Face search failed (${response.status})`);
  }

  const rawList = (await response.json()) as Array<Record<string, unknown>>;
  if (!Array.isArray(rawList)) return [];

  const mapped: HfModelRepoSummary[] = [];
  for (const item of rawList) {
    const repoId = typeof item.id === 'string' ? item.id : '';
    if (!repoId || !repoId.includes('/')) continue;
    const tags = Array.isArray(item.tags) ? item.tags.filter((t): t is string => typeof t === 'string') : [];
    const siblings = Array.isArray(item.siblings) ? item.siblings : [];
    const compatCount = siblings.filter(
      (s) => s && typeof s === 'object' && typeof (s as { rfilename?: unknown }).rfilename === 'string' &&
        isCompatibleLiteRtFilename((s as { rfilename: string }).rfilename),
    ).length;

    const lowerRepo = repoId.toLowerCase();
    const looksLiteRt =
      compatCount > 0 ||
      lowerRepo.includes('litert') ||
      lowerRepo.includes('mediapipe') ||
      tags.some((t) => t.toLowerCase().includes('litert') || t.toLowerCase().includes('mediapipe'));
    if (!looksLiteRt) continue;

    const slashIdx = repoId.indexOf('/');
    const summary: HfModelRepoSummary = {
      repoId,
      author: slashIdx > 0 ? repoId.slice(0, slashIdx) : '',
      name: slashIdx >= 0 ? repoId.slice(slashIdx + 1) : repoId,
      downloads: typeof item.downloads === 'number' ? item.downloads : 0,
      likes: typeof item.likes === 'number' ? item.likes : 0,
      gated: typeof item.gated === 'boolean' || typeof item.gated === 'string' ? item.gated : false,
      tags,
      lastModified: typeof item.lastModified === 'string' ? item.lastModified : undefined,
      compatibleFilesCount: compatCount,
    };
    if (matchesHfFamilyFilter(summary, family)) {
      mapped.push(summary);
    }
  }

  mapped.sort((a, b) => {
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

  return mapped.slice(0, limit);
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
  const siblings = Array.isArray(data.siblings) ? data.siblings : [];
  const files: HfModelFileEntry[] = [];

  for (const s of siblings) {
    if (!s || typeof s !== 'object') continue;
    const obj = s as Record<string, unknown>;
    const rfilename = typeof obj.rfilename === 'string' ? obj.rfilename : '';
    if (!isCompatibleLiteRtFilename(rfilename)) continue;
    const lfs = obj.lfs && typeof obj.lfs === 'object' ? (obj.lfs as Record<string, unknown>) : null;
    const sizeBytes =
      typeof obj.size === 'number' && Number.isFinite(obj.size)
        ? obj.size
        : typeof lfs?.size === 'number' && Number.isFinite(lfs.size)
          ? lfs.size
          : 0;
    const ext = rfilename.toLowerCase().endsWith('.task') ? '.task' : '.litertlm';
    files.push({
      filename: rfilename,
      sizeBytes,
      downloadUrl: buildHfResolveUrl(cleanRepo, rfilename),
      extension: ext,
    });
  }

  files.sort((a, b) => a.sizeBytes - b.sizeBytes);
  return {
    repoId: cleanRepo,
    gated: typeof data.gated === 'boolean' || typeof data.gated === 'string' ? data.gated : false,
    files,
  };
}
