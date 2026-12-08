import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import {
  DEFAULT_PERSONALIZATION_STATE,
  MAX_CUSTOM_INSTRUCTIONS_CHARS,
  MAX_DISPLAY_NAME_CHARS,
  MAX_ROLE_CONTEXT_CHARS,
  MemoryCategory,
  MemoryExportBundle,
  MemorySource,
  UserPersonalizationState,
  mergeImportedPersonalization,
  mergeMemoryItem,
  sanitizePersonalizationState,
  savePersonalizationState,
} from '../../services/personalizationService';

function persistDraftSnapshot(state: UserPersonalizationState): void {
  savePersonalizationState({
    schemaVersion: state.schemaVersion,
    enabled: state.enabled,
    autoExtract: state.autoExtract,
    displayName: state.displayName,
    roleOrContext: state.roleOrContext,
    customInstructions: state.customInstructions,
    memories: state.memories.map((m) => ({ ...m })),
  });
}

const personalizationSlice = createSlice({
  name: 'personalization',
  initialState: DEFAULT_PERSONALIZATION_STATE as UserPersonalizationState,
  reducers: {
    hydratePersonalization: (_state, action: PayloadAction<UserPersonalizationState>) =>
      sanitizePersonalizationState(action.payload),

    setPersonalizationEnabled: (state, action: PayloadAction<boolean>) => {
      state.enabled = action.payload;
      persistDraftSnapshot(state);
    },

    setAutoExtractEnabled: (state, action: PayloadAction<boolean>) => {
      state.autoExtract = action.payload;
      persistDraftSnapshot(state);
    },

    updateUserProfile: (
      state,
      action: PayloadAction<{ displayName?: string; roleOrContext?: string }>,
    ) => {
      if (typeof action.payload.displayName === 'string') {
        state.displayName = action.payload.displayName
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, MAX_DISPLAY_NAME_CHARS);
      }
      if (typeof action.payload.roleOrContext === 'string') {
        state.roleOrContext = action.payload.roleOrContext
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, MAX_ROLE_CONTEXT_CHARS);
      }
      persistDraftSnapshot(state);
    },

    setCustomInstructions: (state, action: PayloadAction<string>) => {
      state.customInstructions = action.payload
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, MAX_CUSTOM_INSTRUCTIONS_CHARS);
      persistDraftSnapshot(state);
    },

    upsertMemory: (
      state,
      action: PayloadAction<{
        id?: string;
        text: string;
        category?: MemoryCategory;
        pinned?: boolean;
        source?: MemorySource;
      }>,
    ) => {
      state.memories = mergeMemoryItem(
        state.memories.map((m) => ({ ...m })),
        action.payload,
      );
      persistDraftSnapshot(state);
    },

    togglePinMemory: (state, action: PayloadAction<string>) => {
      const idx = state.memories.findIndex((m) => m.id === action.payload);
      if (idx >= 0) {
        state.memories[idx].pinned = !state.memories[idx].pinned;
        state.memories.sort((a, b) => {
          const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
          if (pinDiff !== 0) return pinDiff;
          return (b.updatedAt || 0) - (a.updatedAt || 0);
        });
        persistDraftSnapshot(state);
      }
    },

    deleteMemory: (state, action: PayloadAction<string>) => {
      state.memories = state.memories.filter((m) => m.id !== action.payload);
      persistDraftSnapshot(state);
    },

    deleteMemoriesByIds: (state, action: PayloadAction<string[]>) => {
      if (!action.payload.length) return;
      const removeSet = new Set(action.payload);
      state.memories = state.memories.filter((m) => !removeSet.has(m.id));
      persistDraftSnapshot(state);
    },

    clearAllMemories: (state) => {
      state.memories = [];
      persistDraftSnapshot(state);
    },

    importPersonalizationBundle: (
      state,
      action: PayloadAction<{ bundle: MemoryExportBundle; mode?: 'merge' | 'replace' }>,
    ) => {
      const next = mergeImportedPersonalization(
        {
          schemaVersion: state.schemaVersion,
          enabled: state.enabled,
          autoExtract: state.autoExtract,
          displayName: state.displayName,
          roleOrContext: state.roleOrContext,
          customInstructions: state.customInstructions,
          memories: state.memories.map((m) => ({ ...m })),
        },
        action.payload.bundle,
        action.payload.mode ?? 'merge',
      );
      state.displayName = next.displayName;
      state.roleOrContext = next.roleOrContext;
      state.customInstructions = next.customInstructions;
      state.memories = next.memories;
      persistDraftSnapshot(state);
    },

    resetPersonalization: () => {
      const clean = sanitizePersonalizationState(DEFAULT_PERSONALIZATION_STATE);
      persistDraftSnapshot(clean);
      return clean;
    },
  },
});

export const {
  hydratePersonalization,
  setPersonalizationEnabled,
  setAutoExtractEnabled,
  updateUserProfile,
  setCustomInstructions,
  upsertMemory,
  togglePinMemory,
  deleteMemory,
  deleteMemoriesByIds,
  clearAllMemories,
  importPersonalizationBundle,
  resetPersonalization,
} = personalizationSlice.actions;

export default personalizationSlice.reducer;
