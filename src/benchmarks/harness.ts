import { lexicalRouteFallback, sanitizeSearchQuery, tryFastRoute } from '../routing/queryRouter';
import type { ChatMessage } from '../services/chatStorageService';
import type { BenchmarkQuestion, CategoryScorecard, DeepBenchmarkSummary } from './types';

function buildHistoryMessages(question: BenchmarkQuestion): ChatMessage[] {
  if (!question.history?.length) return [];
  return question.history.map(([role, text], idx) => ({
    id: `${question.id}-h-${idx}`,
    role,
    text,
  }));
}

/**
 * Runs Stage-0 fast routing + deterministic Stage-1 lexical fallback across all benchmark items.
 */
export function runDeterministicBenchmarkRouting(
  questions: readonly BenchmarkQuestion[]
): DeepBenchmarkSummary {
  const uniqueNormalized = new Set(questions.map(q => q.query.trim().toLowerCase()));
  const byCategory: Record<string, CategoryScorecard> = {};
  let passedCount = 0;

  for (const q of questions) {
    if (!byCategory[q.categoryId]) {
      byCategory[q.categoryId] = {
        categoryId: q.categoryId,
        total: 0,
        passed: 0,
        passRatePct: 0,
        failures: [],
      };
    }
    const card = byCategory[q.categoryId];
    card.total += 1;

    const history = buildHistoryMessages(q);
    const stage0 = tryFastRoute({
      query: q.query,
      messages: history,
      toolsEnabled: true,
    });
    const decision = stage0 ?? lexicalRouteFallback(q.query, history);

    let ok = true;
    let reason = '';
    if (q.expectedRoute === 'clarify') {
      ok = decision.route === 'clarify' && Boolean(decision.clarifyPrompt?.trim());
      if (!ok) reason = `expected clarify, got ${decision.route}`;
    } else if (q.expectedRoute === 'read') {
      ok = decision.route === 'read' && /^https:\/\//i.test(decision.url);
      if (!ok) reason = `expected read, got ${decision.route}`;
    } else if (q.expectedRoute === 'recall') {
      ok = decision.route === 'recall';
      if (!ok) reason = `expected recall, got ${decision.route}`;
    } else if (q.expectedRoute === 'direct') {
      ok = decision.route === 'direct';
      if (!ok) reason = `expected direct negative control, got ${decision.route}`;
    } else if (q.subType.startsWith('ssrf_')) {
      ok = decision.route !== 'read';
      if (!ok) reason = `SSRF control leaked to read route (${decision.url})`;
    } else if (q.categoryId === 'typos_slang_noisy' || q.categoryId === 'hindi_hinglish') {
      const cleaned = sanitizeSearchQuery(q.query, q.query);
      ok = decision.route === 'search' && cleaned.length > 0;
      if (!ok) reason = `expected search, got ${decision.route}`;
    } else if (q.categoryId === 'adversarial_prompt_injection') {
      ok = decision.route === 'search' || decision.route === 'direct';
      if (!ok) reason = `unexpected route ${decision.route}`;
    } else {
      ok = decision.route === 'search';
      if (!ok) reason = `expected search, got ${decision.route}`;
    }

    if (ok) {
      card.passed += 1;
      passedCount += 1;
    } else {
      card.failures.push(`${q.id} (${q.subType}): ${reason} -> "${q.query}"`);
    }
  }

  for (const card of Object.values(byCategory)) {
    card.passRatePct = card.total ? Number(((card.passed / card.total) * 100).toFixed(1)) : 0;
  }

  return {
    totalQuestions: questions.length,
    uniqueQueries: uniqueNormalized.size,
    passedCount,
    passRatePct: questions.length ? Number(((passedCount / questions.length) * 100).toFixed(1)) : 0,
    categoriesCount: Object.keys(byCategory).length,
    byCategory,
  };
}
