import { BENCHMARK_CATEGORIES_PART1 } from './questionsPart1';
import { BENCHMARK_CATEGORIES_PART2 } from './questionsPart2';
import type { BenchmarkCategorySpec, BenchmarkQuestion } from './types';

export const BENCHMARK_CATEGORIES: readonly BenchmarkCategorySpec[] = [
  ...BENCHMARK_CATEGORIES_PART1,
  ...BENCHMARK_CATEGORIES_PART2,
];

function buildAllBenchmarkQuestions(): BenchmarkQuestion[] {
  const result: BenchmarkQuestion[] = [];
  let seq = 1;
  for (const category of BENCHMARK_CATEGORIES) {
    for (const item of category.items) {
      const [query, subType, history, requiresUnicodeInput, overrideRoute] = item;
      result.push({
        id: `q-${String(seq).padStart(4, '0')}`,
        index: seq,
        categoryId: category.id,
        categoryName: category.name,
        subType,
        query: query.trim(),
        expectedRoute: overrideRoute ?? category.expectedRoute,
        requiresUnicodeInput: Boolean(requiresUnicodeInput),
        ...(Array.isArray(history) ? { history } : {}),
      });
      seq += 1;
    }
  }
  return result;
}

export const BENCHMARK_QUESTIONS_1000: readonly BenchmarkQuestion[] = buildAllBenchmarkQuestions();
