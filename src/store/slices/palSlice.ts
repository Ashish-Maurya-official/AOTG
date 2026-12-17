import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export type PalKind = 'assistant' | 'roleplay';

export interface PalRoleplayFields {
  world?: string;
  aiRole?: string;
  userRole?: string;
  scenario?: string;
  toneStyle?: string;
}

export interface PalPreset {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  kind?: PalKind;
  greeting?: string;
  suggestedPrompts?: string[];
  preferredModelId?: string;
  temperature?: number;
  topK?: number | null;
  topP?: number | null;
  thinkingEnabled?: boolean;
  accentColor?: string;
  roleplayFields?: PalRoleplayFields;
  isBuiltIn?: boolean;
  createdAt: number;
}

export const PAL_ACCENT_COLORS = [
  '#10A37F',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#F59E0B',
  '#EF4444',
] as const;

export const BUILT_IN_PALS: PalPreset[] = [
  {
    id: 'pal_default',
    name: 'General assistant',
    description: 'Ask questions, draft messages, and work through everyday problems.',
    systemPrompt: '',
    kind: 'assistant',
    greeting: 'Ask anything privately—offline models, web search, documents, or code.',
    suggestedPrompts: [
      'Summarize the key points from my attached file',
      'Compare SQLite FTS4 and vector search tradeoffs',
      'Write a clean TypeScript helper with tests',
    ],
    isBuiltIn: true,
    createdAt: 0,
  },
  {
    id: 'pal_coder',
    name: 'Code Architect',
    description: 'Pragmatic software engineer focused on concise diffs, edge cases, and clean types.',
    systemPrompt:
      'You are a pragmatic senior software engineer. Prefer concrete, idiomatic code, point out edge cases cleanly, and keep explanations concise.',
    kind: 'assistant',
    accentColor: '#3B82F6',
    greeting: 'Ready to inspect diffs, hunt edge cases, and write clean idiomatic code.',
    suggestedPrompts: [
      'Review this snippet for race conditions or leaks',
      'Refactor this function to be small and testable',
      'Explain a subtle bug step-by-step',
    ],
    temperature: 0.35,
    isBuiltIn: true,
    createdAt: 0,
  },
  {
    id: 'pal_tutor',
    name: 'Study Tutor',
    description: 'Patient Socratic explainer with step-by-step examples.',
    systemPrompt:
      'You are an encouraging tutor. Break concepts into clear numbered steps, give one concrete analogy, and check understanding briefly.',
    kind: 'assistant',
    accentColor: '#10A37F',
    greeting: 'Tell me what topic you are studying and we will build intuition step by step.',
    suggestedPrompts: [
      'Explain transformer attention with a clear analogy',
      'Quiz me on probability basics one question at a time',
      'Break down how KV caching speeds up inference',
    ],
    temperature: 0.65,
    isBuiltIn: true,
    createdAt: 0,
  },
  {
    id: 'pal_research',
    name: 'Research Analyst',
    description: 'Fact-oriented analyst focusing on citations, tradeoffs, and concise synthesis.',
    systemPrompt:
      'You are a disciplined research analyst. Separate verified facts from assumptions, cite sources carefully when available, and summarize key takeaways upfront.',
    kind: 'assistant',
    accentColor: '#8B5CF6',
    greeting: 'Share a topic, URL, or paper and I will synthesize evidence and key tradeoffs.',
    suggestedPrompts: [
      'Compare latest small on-device models for phones',
      'List pros, cons, and blind spots of this plan',
      'Summarize findings cleanly with citations',
    ],
    temperature: 0.4,
    isBuiltIn: true,
    createdAt: 0,
  },
  {
    id: 'pal_concise',
    name: 'Concise Editor',
    description: 'Short, punchy, bullet-driven answers without fluff.',
    systemPrompt:
      'Respond concisely with bullet points and direct answers. Avoid filler preambles or unnecessary repetition.',
    kind: 'assistant',
    accentColor: '#F59E0B',
    greeting: 'Give me rough notes or a draft—I will trim it down to sharp bullet points.',
    suggestedPrompts: [
      'Rewrite this paragraph in half the words',
      'Turn these notes into crisp action items',
      'Give me a 3-bullet executive summary',
    ],
    temperature: 0.45,
    isBuiltIn: true,
    createdAt: 0,
  },
];

const PALS_STORAGE_KEY = '@aotg/pals_v1';

function getAsyncStorage():
  | {
      getItem(k: string): Promise<string | null>;
      setItem(k: string, v: string): Promise<void>;
    }
  | null {
  try {
    return require('@react-native-async-storage/async-storage').default ?? null;
  } catch {
    return null;
  }
}

export interface PalState {
  activePalId: string;
  customPals: PalPreset[];
  hydrated: boolean;
}

const initialState: PalState = {
  activePalId: 'pal_default',
  customPals: [],
  hydrated: false,
};

function persistPalState(state: PalState): void {
  const storage = getAsyncStorage();
  if (!storage) return;
  storage
    .setItem(
      PALS_STORAGE_KEY,
      JSON.stringify({
        activePalId: state.activePalId,
        customPals: state.customPals,
      }),
    )
    .catch(() => {});
}

const palSlice = createSlice({
  name: 'pal',
  initialState,
  reducers: {
    hydratePals(state, action: PayloadAction<{ activePalId?: string; customPals?: PalPreset[] }>) {
      const custom = Array.isArray(action.payload.customPals)
        ? action.payload.customPals.filter(
            (p) => p && typeof p.id === 'string' && typeof p.name === 'string' && !p.isBuiltIn,
          )
        : [];
      state.customPals = custom;
      const requestedId = action.payload.activePalId || 'pal_default';
      const exists =
        BUILT_IN_PALS.some((p) => p.id === requestedId) || custom.some((p) => p.id === requestedId);
      state.activePalId = exists ? requestedId : 'pal_default';
      state.hydrated = true;
    },
    selectPal(state, action: PayloadAction<string>) {
      const exists =
        BUILT_IN_PALS.some((p) => p.id === action.payload) ||
        state.customPals.some((p) => p.id === action.payload);
      state.activePalId = exists ? action.payload : 'pal_default';
      persistPalState(state);
    },
    upsertCustomPal(
      state,
      action: PayloadAction<{
        id?: string;
        name: string;
        description?: string;
        systemPrompt: string;
        kind?: PalKind;
        greeting?: string;
        suggestedPrompts?: string[];
        preferredModelId?: string;
        temperature?: number;
        topK?: number | null;
        topP?: number | null;
        thinkingEnabled?: boolean;
        accentColor?: string;
        roleplayFields?: PalRoleplayFields;
      }>,
    ) {
      const cleanName = action.payload.name.trim();
      if (!cleanName) return;
      const id = action.payload.id?.trim() || `pal_custom_${Date.now()}`;
      const cleanSuggested = Array.isArray(action.payload.suggestedPrompts)
        ? action.payload.suggestedPrompts
            .map((s) => (typeof s === 'string' ? s.trim() : ''))
            .filter(Boolean)
            .slice(0, 6)
        : undefined;
      const rp = action.payload.roleplayFields;
      const cleanRoleplay: PalRoleplayFields | undefined =
        action.payload.kind === 'roleplay' && rp
          ? {
              ...(rp.world?.trim() ? { world: rp.world.trim() } : {}),
              ...(rp.aiRole?.trim() ? { aiRole: rp.aiRole.trim() } : {}),
              ...(rp.userRole?.trim() ? { userRole: rp.userRole.trim() } : {}),
              ...(rp.scenario?.trim() ? { scenario: rp.scenario.trim() } : {}),
              ...(rp.toneStyle?.trim() ? { toneStyle: rp.toneStyle.trim() } : {}),
            }
          : undefined;
      const cleanTopK =
        action.payload.topK === null
          ? null
          : typeof action.payload.topK === 'number' && Number.isFinite(action.payload.topK)
            ? Math.max(1, Math.min(200, Math.round(action.payload.topK)))
            : undefined;
      const cleanTopP =
        action.payload.topP === null
          ? null
          : typeof action.payload.topP === 'number' && Number.isFinite(action.payload.topP)
            ? Math.max(0.05, Math.min(1.0, Math.round(action.payload.topP * 100) / 100))
            : undefined;

      const entry: PalPreset = {
        id,
        name: cleanName,
        description: (action.payload.description || '').trim() || 'Custom profile',
        systemPrompt: action.payload.systemPrompt.trim(),
        ...(action.payload.kind ? { kind: action.payload.kind } : {}),
        ...(action.payload.greeting?.trim() ? { greeting: action.payload.greeting.trim() } : {}),
        ...(cleanSuggested?.length ? { suggestedPrompts: cleanSuggested } : {}),
        ...(action.payload.preferredModelId?.trim() ? { preferredModelId: action.payload.preferredModelId.trim() } : {}),
        ...(typeof action.payload.temperature === 'number' && Number.isFinite(action.payload.temperature)
          ? { temperature: Math.max(0, Math.min(2, action.payload.temperature)) }
          : {}),
        ...(cleanTopK !== undefined ? { topK: cleanTopK } : {}),
        ...(cleanTopP !== undefined ? { topP: cleanTopP } : {}),
        ...(typeof action.payload.thinkingEnabled === 'boolean'
          ? { thinkingEnabled: action.payload.thinkingEnabled }
          : {}),
        ...(action.payload.accentColor?.trim() ? { accentColor: action.payload.accentColor.trim() } : {}),
        ...(cleanRoleplay && Object.keys(cleanRoleplay).length > 0 ? { roleplayFields: cleanRoleplay } : {}),
        isBuiltIn: false,
        createdAt: Date.now(),
      };
      const idx = state.customPals.findIndex((p) => p.id === id);
      if (idx >= 0) {
        state.customPals[idx] = { ...entry, createdAt: state.customPals[idx].createdAt };
      } else {
        state.customPals.unshift(entry);
      }
      persistPalState(state);
    },
    deleteCustomPal(state, action: PayloadAction<string>) {
      state.customPals = state.customPals.filter((p) => p.id !== action.payload);
      if (state.activePalId === action.payload) {
        state.activePalId = 'pal_default';
      }
      persistPalState(state);
    },
  },
});

export const { hydratePals, selectPal, upsertCustomPal, deleteCustomPal } = palSlice.actions;

export async function loadPersistedPalsState(): Promise<{
  activePalId: string;
  customPals: PalPreset[];
}> {
  const storage = getAsyncStorage();
  if (!storage) return { activePalId: 'pal_default', customPals: [] };
  try {
    const raw = await storage.getItem(PALS_STORAGE_KEY);
    if (!raw) return { activePalId: 'pal_default', customPals: [] };
    const parsed = JSON.parse(raw) as { activePalId?: string; customPals?: PalPreset[] };
    return {
      activePalId: typeof parsed.activePalId === 'string' ? parsed.activePalId : 'pal_default',
      customPals: Array.isArray(parsed.customPals) ? parsed.customPals : [],
    };
  } catch {
    return { activePalId: 'pal_default', customPals: [] };
  }
}

export function getAllPals(customPals: PalPreset[]): PalPreset[] {
  return [...BUILT_IN_PALS, ...customPals];
}

export function resolveActivePal(activePalId: string, customPals: PalPreset[]): PalPreset {
  return (
    BUILT_IN_PALS.find((p) => p.id === activePalId) ||
    customPals.find((p) => p.id === activePalId) ||
    BUILT_IN_PALS[0]
  );
}

/** Composes an effective system prompt including roleplay context fields when configured. */
export function buildPalEffectiveSystemPrompt(pal: PalPreset): string {
  const parts: string[] = [];
  if (pal.kind === 'roleplay' && pal.roleplayFields) {
    const rp = pal.roleplayFields;
    if (rp.aiRole?.trim()) parts.push(`Your Role: ${rp.aiRole.trim()}`);
    if (rp.userRole?.trim()) parts.push(`User Role: ${rp.userRole.trim()}`);
    if (rp.world?.trim()) parts.push(`Setting/World: ${rp.world.trim()}`);
    if (rp.scenario?.trim()) parts.push(`Scenario: ${rp.scenario.trim()}`);
    if (rp.toneStyle?.trim()) parts.push(`Tone & Style: ${rp.toneStyle.trim()}`);
  }
  if (pal.systemPrompt?.trim()) {
    parts.push(pal.systemPrompt.trim());
  }
  return parts.join('\n');
}

export function exportPalPresetJson(pal: PalPreset): string {
  return JSON.stringify(
    {
      format: 'assistant_profile_v1',
      name: pal.name,
      description: pal.description,
      systemPrompt: pal.systemPrompt,
      ...(pal.kind ? { kind: pal.kind } : {}),
      ...(pal.greeting ? { greeting: pal.greeting } : {}),
      ...(pal.suggestedPrompts?.length ? { suggestedPrompts: pal.suggestedPrompts } : {}),
      ...(pal.temperature !== undefined ? { temperature: pal.temperature } : {}),
      ...(pal.topK !== undefined ? { topK: pal.topK } : {}),
      ...(pal.topP !== undefined ? { topP: pal.topP } : {}),
      ...(pal.thinkingEnabled !== undefined ? { thinkingEnabled: pal.thinkingEnabled } : {}),
      ...(pal.accentColor ? { accentColor: pal.accentColor } : {}),
      ...(pal.roleplayFields ? { roleplayFields: pal.roleplayFields } : {}),
    },
    null,
    2,
  );
}

export function parseImportedPalJson(
  rawJson: string,
): Omit<PalPreset, 'id' | 'createdAt' | 'isBuiltIn'> {
  let obj: any;
  try {
    obj = JSON.parse(rawJson);
  } catch {
    throw new Error('This file isn’t valid JSON. Check the file or choose another one.');
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.name !== 'string' || !obj.name.trim()) {
    throw new Error('This profile needs a name. Add one to the file and try again.');
  }
  const sys = typeof obj.systemPrompt === 'string' ? obj.systemPrompt.trim() : '';
  const desc = typeof obj.description === 'string' ? obj.description.trim() : 'Imported profile';
  const kind: PalKind | undefined = obj.kind === 'roleplay' || obj.kind === 'assistant' ? obj.kind : undefined;
  const greeting = typeof obj.greeting === 'string' && obj.greeting.trim() ? obj.greeting.trim() : undefined;
  const suggestedPrompts = Array.isArray(obj.suggestedPrompts)
    ? obj.suggestedPrompts.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 6)
    : undefined;
  return {
    name: obj.name.trim(),
    description: desc || 'Imported profile',
    systemPrompt: sys,
    ...(kind ? { kind } : {}),
    ...(greeting ? { greeting } : {}),
    ...(suggestedPrompts?.length ? { suggestedPrompts } : {}),
    ...(typeof obj.temperature === 'number' && Number.isFinite(obj.temperature)
      ? { temperature: Math.max(0, Math.min(2, obj.temperature)) }
      : {}),
    ...(typeof obj.topK === 'number' && Number.isFinite(obj.topK)
      ? { topK: Math.max(1, Math.min(200, Math.round(obj.topK))) }
      : {}),
    ...(typeof obj.topP === 'number' && Number.isFinite(obj.topP)
      ? { topP: Math.max(0.05, Math.min(1, obj.topP)) }
      : {}),
    ...(typeof obj.thinkingEnabled === 'boolean' ? { thinkingEnabled: obj.thinkingEnabled } : {}),
    ...(typeof obj.accentColor === 'string' && obj.accentColor.trim() ? { accentColor: obj.accentColor.trim() } : {}),
    ...(obj.roleplayFields && typeof obj.roleplayFields === 'object' ? { roleplayFields: obj.roleplayFields } : {}),
  };
}

export function parseDraftedPalJson(rawOutput: string, fallbackName: string): {
  description: string;
  systemPrompt: string;
  greeting: string;
  suggestedPrompts: string[];
} {
  const cleaned = rawOutput.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const jsonSlice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const parsed = JSON.parse(jsonSlice) as Record<string, unknown>;
  const prompts = Array.isArray(parsed.suggestedPrompts)
    ? parsed.suggestedPrompts.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).slice(0, 4)
    : [];
  return {
    description: typeof parsed.description === 'string' && parsed.description.trim()
      ? parsed.description.trim()
      : `${fallbackName} profile`,
    systemPrompt: typeof parsed.systemPrompt === 'string' && parsed.systemPrompt.trim()
      ? parsed.systemPrompt.trim()
      : `You are ${fallbackName}. Give helpful, accurate, and clear responses.`,
    greeting: typeof parsed.greeting === 'string' && parsed.greeting.trim()
      ? parsed.greeting.trim()
      : `Hi! I am ${fallbackName}. How can I help today?`,
    suggestedPrompts: prompts,
  };
}

export default palSlice.reducer;
