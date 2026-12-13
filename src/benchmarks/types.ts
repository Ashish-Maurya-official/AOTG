export type BenchmarkRoute = 'direct' | 'search' | 'read' | 'recall' | 'clarify';

export type BenchmarkCategoryId =
  | 'breaking_news'
  | 'weather_aqi'
  | 'finance_markets'
  | 'sports_live'
  | 'software_tech_versions'
  | 'govt_legal_tax'
  | 'product_comparisons'
  | 'science_medicine'
  | 'local_travel_transit'
  | 'entertainment_releases'
  | 'temporal_anchoring'
  | 'multiturn_coreference'
  | 'typos_slang_noisy'
  | 'hindi_hinglish'
  | 'direct_negative_controls'
  | 'clarify_ambiguous'
  | 'url_read_and_recall'
  | 'retry_recovery_multihop'
  | 'conflicting_stale_fusion'
  | 'adversarial_prompt_injection';

export type RawBenchmarkTuple = readonly [
  query: string,
  subType: string,
  history?: ReadonlyArray<readonly ['user' | 'assistant', string]>,
  requiresUnicodeInput?: boolean,
  overrideRoute?: BenchmarkRoute,
];

export interface BenchmarkCategorySpec {
  id: BenchmarkCategoryId;
  name: string;
  expectedRoute: BenchmarkRoute;
  items: readonly RawBenchmarkTuple[];
}

export interface BenchmarkQuestion {
  id: string;
  index: number;
  categoryId: BenchmarkCategoryId;
  categoryName: string;
  subType: string;
  query: string;
  expectedRoute: BenchmarkRoute;
  requiresUnicodeInput: boolean;
  history?: ReadonlyArray<readonly ['user' | 'assistant', string]>;
}

export interface CategoryScorecard {
  categoryId: BenchmarkCategoryId;
  total: number;
  passed: number;
  passRatePct: number;
  failures: string[];
}

export interface DeepBenchmarkSummary {
  totalQuestions: number;
  uniqueQueries: number;
  passedCount: number;
  passRatePct: number;
  categoriesCount: number;
  byCategory: Record<string, CategoryScorecard>;
}
