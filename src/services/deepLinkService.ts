export type ParsedAotgDeepLink =
  | {
      kind: 'chat';
      prompt?: string;
      palId?: string;
    }
  | {
      kind: 'hub';
      repoId?: string;
      file?: string;
    }
  | {
      kind: 'live_talk';
    };

const VALID_HF_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VALID_PAL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return raw;
  }
}

function parseQueryParams(queryString: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!queryString) return out;
  for (const part of queryString.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = safeDecode(part.slice(0, eqIdx)).trim().toLowerCase();
    const v = safeDecode(part.slice(eqIdx + 1)).trim();
    if (k && v) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Parses deep links matching `aotg://chat`, `aotg://hub/run`, or `aotg://live`.
 * Never executes arbitrary URL schemes or malformed inputs.
 */
export function parseAotgDeepLink(rawUrl: string | null | undefined): ParsedAotgDeepLink | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith('aotg://')) return null;

  const withoutScheme = trimmed.slice('aotg://'.length);
  const qIdx = withoutScheme.indexOf('?');
  const pathPart = (qIdx >= 0 ? withoutScheme.slice(0, qIdx) : withoutScheme)
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  const query = parseQueryParams(qIdx >= 0 ? withoutScheme.slice(qIdx + 1) : '');

  if (pathPart === 'chat' || pathPart === '') {
    const prompt = query.prompt ? query.prompt.slice(0, 2000) : undefined;
    const palId =
      query.pal && VALID_PAL_ID_RE.test(query.pal) ? query.pal : undefined;
    return { kind: 'chat', ...(prompt ? { prompt } : {}), ...(palId ? { palId } : {}) };
  }

  if (pathPart === 'hub' || pathPart === 'hub/run') {
    const repoCandidate = query.repo?.replace(/^\/+|\/+$/g, '');
    const repoId =
      repoCandidate && VALID_HF_REPO_RE.test(repoCandidate) ? repoCandidate : undefined;
    const file = query.file ? query.file.slice(0, 200) : undefined;
    return { kind: 'hub', ...(repoId ? { repoId } : {}), ...(file ? { file } : {}) };
  }

  if (pathPart === 'live' || pathPart === 'live-talk' || pathPart === 'livetalk') {
    return { kind: 'live_talk' };
  }

  return null;
}
