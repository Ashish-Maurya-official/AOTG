import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export interface PalPreset {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  temperature?: number;
  isBuiltIn?: boolean;
  createdAt: number;
}

export const BUILT_IN_PALS: PalPreset[] = [
  {
    id: 'pal_default',
    name: 'AOTG Assistant',
    description: 'Balanced private on-device AI assistant.',
    systemPrompt: '',
    isBuiltIn: true,
    createdAt: 0,
  },
  {
    id: 'pal_coder',
    name: 'Code Architect',
    description: 'Pragmatic software engineer focused on concise diffs, edge cases, and clean types.',
    systemPrompt:
      'You are a pragmatic senior software engineer. Prefer concrete, idiomatic code, point out edge cases cleanly, and keep explanations concise.',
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
        temperature?: number;
      }>,
    ) {
      const cleanName = action.payload.name.trim();
      if (!cleanName) return;
      const id = action.payload.id?.trim() || `pal_custom_${Date.now()}`;
      const entry: PalPreset = {
        id,
        name: cleanName,
        description: (action.payload.description || '').trim() || 'Custom persona',
        systemPrompt: action.payload.systemPrompt.trim(),
        ...(typeof action.payload.temperature === 'number' && Number.isFinite(action.payload.temperature)
          ? { temperature: Math.max(0, Math.min(2, action.payload.temperature)) }
          : {}),
        isBuiltIn: false,
        createdAt: Date.now(),
      };
      const idx = state.customPals.findIndex((p) => p.id === id);
      if (idx >= 0) {
        state.customPals[idx] = { ...state.customPals[idx], ...entry, createdAt: state.customPals[idx].createdAt };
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

export default palSlice.reducer;
