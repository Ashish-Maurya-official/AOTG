import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export type AssistantProfileType = 'assistant' | 'roleplay';
/** @deprecated Use AssistantProfileType */
export type PalKind = AssistantProfileType;

export interface AssistantRoleplayFields {
  world?: string;
  aiRole?: string;
  userRole?: string;
  scenario?: string;
  toneStyle?: string;
}
/** @deprecated Use AssistantRoleplayFields */
export type PalRoleplayFields = AssistantRoleplayFields;

export interface AssistantProfile {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  kind?: AssistantProfileType;
  greeting?: string;
  suggestedPrompts?: string[];
  preferredModelId?: string;
  temperature?: number;
  topK?: number | null;
  topP?: number | null;
  thinkingEnabled?: boolean;
  accentColor?: string;
  roleplayFields?: AssistantRoleplayFields;
  isBuiltIn?: boolean;
  createdAt: number;
}
/** @deprecated Use AssistantProfile */
export type PalPreset = AssistantProfile;

export const PROFILE_ACCENT_COLORS = [
  '#10A37F',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#F59E0B',
  '#EF4444',
] as const;
/** @deprecated Use PROFILE_ACCENT_COLORS */
export const PAL_ACCENT_COLORS = PROFILE_ACCENT_COLORS;

export const BUILT_IN_ASSISTANT_PROFILES: AssistantProfile[] = [
  {
    id: 'pal_default',
    name: 'General assistant',
    description: 'Ask questions, draft messages and work through everyday problems.',
    systemPrompt: '',
    kind: 'assistant',
    greeting: 'Ask questions, share a document or try a suggestion below.',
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
    name: 'Coding assistant',
    description: 'Review code, find bugs and suggest focused changes.',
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
    name: 'Study tutor',
    description: 'Learn a topic through examples and guided questions.',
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
    name: 'Research assistant',
    description: 'Compare evidence, weigh trade-offs and identify gaps.',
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
    name: 'Concise editor',
    description: 'Tighten a draft and make the main points easier to scan.',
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
/** @deprecated Use BUILT_IN_ASSISTANT_PROFILES */
export const BUILT_IN_PALS = BUILT_IN_ASSISTANT_PROFILES;

const DEFAULT_ASSISTANT_PROFILE_ID = 'pal_default';
const ASSISTANT_PROFILES_STORAGE_KEY = '@aotg/pals_v1';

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

export interface AssistantProfilesState {
  activePalId: string;
  customPals: AssistantProfile[];
  hydrated: boolean;
}
/** @deprecated Use AssistantProfilesState */
export type PalState = AssistantProfilesState;

const initialState: AssistantProfilesState = {
  activePalId: DEFAULT_ASSISTANT_PROFILE_ID,
  customPals: [],
  hydrated: false,
};

function persistAssistantProfilesState(state: AssistantProfilesState): void {
  const storage = getAsyncStorage();
  if (!storage) return;
  storage
    .setItem(
      ASSISTANT_PROFILES_STORAGE_KEY,
      JSON.stringify({
        activePalId: state.activePalId,
        customPals: state.customPals,
      }),
    )
    .catch(() => {});
}

const assistantProfilesSlice = createSlice({
  name: 'pal',
  initialState,
  reducers: {
    hydrateAssistantProfiles(
      state,
      action: PayloadAction<{ activePalId?: string; customPals?: AssistantProfile[] }>,
    ) {
      const custom = Array.isArray(action.payload.customPals)
        ? action.payload.customPals.filter(
            (p) => p && typeof p.id === 'string' && typeof p.name === 'string' && !p.isBuiltIn,
          )
        : [];
      state.customPals = custom;
      const requestedId = action.payload.activePalId || DEFAULT_ASSISTANT_PROFILE_ID;
      const exists =
        BUILT_IN_ASSISTANT_PROFILES.some((p) => p.id === requestedId) ||
        custom.some((p) => p.id === requestedId);
      state.activePalId = exists ? requestedId : DEFAULT_ASSISTANT_PROFILE_ID;
      state.hydrated = true;
    },
    setActiveAssistantProfile(state, action: PayloadAction<string>) {
      const exists =
        BUILT_IN_ASSISTANT_PROFILES.some((p) => p.id === action.payload) ||
        state.customPals.some((p) => p.id === action.payload);
      state.activePalId = exists ? action.payload : DEFAULT_ASSISTANT_PROFILE_ID;
      persistAssistantProfilesState(state);
    },
    upsertCustomAssistantProfile(
      state,
      action: PayloadAction<{
        id?: string;
        name: string;
        description?: string;
        systemPrompt: string;
        kind?: AssistantProfileType;
        greeting?: string;
        suggestedPrompts?: string[];
        preferredModelId?: string;
        temperature?: number;
        topK?: number | null;
        topP?: number | null;
        thinkingEnabled?: boolean;
        accentColor?: string;
        roleplayFields?: AssistantRoleplayFields;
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
      const cleanRoleplay: AssistantRoleplayFields | undefined =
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

      const entry: AssistantProfile = {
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
      persistAssistantProfilesState(state);
    },
    deleteCustomAssistantProfile(state, action: PayloadAction<string>) {
      state.customPals = state.customPals.filter((p) => p.id !== action.payload);
      if (state.activePalId === action.payload) {
        state.activePalId = DEFAULT_ASSISTANT_PROFILE_ID;
      }
      persistAssistantProfilesState(state);
    },
  },
});

export const {
  hydrateAssistantProfiles,
  setActiveAssistantProfile,
  upsertCustomAssistantProfile,
  deleteCustomAssistantProfile,
} = assistantProfilesSlice.actions;

/** @deprecated Use hydrateAssistantProfiles */
export const hydratePals = hydrateAssistantProfiles;
/** @deprecated Use setActiveAssistantProfile */
export const selectPal = setActiveAssistantProfile;
/** @deprecated Use upsertCustomAssistantProfile */
export const upsertCustomPal = upsertCustomAssistantProfile;
/** @deprecated Use deleteCustomAssistantProfile */
export const deleteCustomPal = deleteCustomAssistantProfile;

export async function loadPersistedAssistantProfilesState(): Promise<{
  activePalId: string;
  customPals: AssistantProfile[];
}> {
  const storage = getAsyncStorage();
  if (!storage) return { activePalId: DEFAULT_ASSISTANT_PROFILE_ID, customPals: [] };
  try {
    const raw = await storage.getItem(ASSISTANT_PROFILES_STORAGE_KEY);
    if (!raw) return { activePalId: DEFAULT_ASSISTANT_PROFILE_ID, customPals: [] };
    const parsed = JSON.parse(raw) as { activePalId?: string; customPals?: AssistantProfile[] };
    return {
      activePalId: typeof parsed.activePalId === 'string' ? parsed.activePalId : DEFAULT_ASSISTANT_PROFILE_ID,
      customPals: Array.isArray(parsed.customPals) ? parsed.customPals : [],
    };
  } catch {
    return { activePalId: DEFAULT_ASSISTANT_PROFILE_ID, customPals: [] };
  }
}
/** @deprecated Use loadPersistedAssistantProfilesState */
export const loadPersistedPalsState = loadPersistedAssistantProfilesState;

export function getAllAssistantProfiles(customProfiles: AssistantProfile[]): AssistantProfile[] {
  return [...BUILT_IN_ASSISTANT_PROFILES, ...customProfiles];
}
/** @deprecated Use getAllAssistantProfiles */
export const getAllPals = getAllAssistantProfiles;

export function resolveActiveAssistantProfile(
  activeProfileId: string,
  customProfiles: AssistantProfile[],
): AssistantProfile {
  return (
    BUILT_IN_ASSISTANT_PROFILES.find((p) => p.id === activeProfileId) ||
    customProfiles.find((p) => p.id === activeProfileId) ||
    BUILT_IN_ASSISTANT_PROFILES[0]
  );
}
/** @deprecated Use resolveActiveAssistantProfile */
export const resolveActivePal = resolveActiveAssistantProfile;

/** Composes an effective system prompt including roleplay context fields when configured. */
export function buildAssistantEffectiveSystemPrompt(profile: AssistantProfile): string {
  const parts: string[] = [];
  if (profile.kind === 'roleplay' && profile.roleplayFields) {
    const rp = profile.roleplayFields;
    if (rp.aiRole?.trim()) parts.push(`Your Role: ${rp.aiRole.trim()}`);
    if (rp.userRole?.trim()) parts.push(`User Role: ${rp.userRole.trim()}`);
    if (rp.world?.trim()) parts.push(`Setting/World: ${rp.world.trim()}`);
    if (rp.scenario?.trim()) parts.push(`Scenario: ${rp.scenario.trim()}`);
    if (rp.toneStyle?.trim()) parts.push(`Tone & Style: ${rp.toneStyle.trim()}`);
  }
  if (profile.systemPrompt?.trim()) {
    parts.push(profile.systemPrompt.trim());
  }
  return parts.join('\n');
}
/** @deprecated Use buildAssistantEffectiveSystemPrompt */
export const buildPalEffectiveSystemPrompt = buildAssistantEffectiveSystemPrompt;

export function exportAssistantProfileJson(profile: AssistantProfile): string {
  return JSON.stringify(
    {
      format: 'assistant_profile_v1',
      name: profile.name,
      description: profile.description,
      systemPrompt: profile.systemPrompt,
      ...(profile.kind ? { kind: profile.kind } : {}),
      ...(profile.greeting ? { greeting: profile.greeting } : {}),
      ...(profile.suggestedPrompts?.length ? { suggestedPrompts: profile.suggestedPrompts } : {}),
      ...(profile.temperature !== undefined ? { temperature: profile.temperature } : {}),
      ...(profile.topK !== undefined ? { topK: profile.topK } : {}),
      ...(profile.topP !== undefined ? { topP: profile.topP } : {}),
      ...(profile.thinkingEnabled !== undefined ? { thinkingEnabled: profile.thinkingEnabled } : {}),
      ...(profile.accentColor ? { accentColor: profile.accentColor } : {}),
      ...(profile.roleplayFields ? { roleplayFields: profile.roleplayFields } : {}),
    },
    null,
    2,
  );
}
/** @deprecated Use exportAssistantProfileJson */
export const exportPalPresetJson = exportAssistantProfileJson;

export function parseImportedAssistantProfileJson(
  rawJson: string,
): Omit<AssistantProfile, 'id' | 'createdAt' | 'isBuiltIn'> {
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
  const kind: AssistantProfileType | undefined =
    obj.kind === 'roleplay' || obj.kind === 'assistant' ? obj.kind : undefined;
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
/** @deprecated Use parseImportedAssistantProfileJson */
export const parseImportedPalJson = parseImportedAssistantProfileJson;

export function parseDraftedAssistantProfileJson(rawOutput: string, fallbackName: string): {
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
/** @deprecated Use parseDraftedAssistantProfileJson */
export const parseDraftedPalJson = parseDraftedAssistantProfileJson;

export default assistantProfilesSlice.reducer;
