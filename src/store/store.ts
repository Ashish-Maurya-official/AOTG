import { configureStore } from '@reduxjs/toolkit';
import themeReducer from './slices/themeSlice';
import llmReducer from './slices/llmSlice';
import liveTalkReducer from './slices/liveTalkSlice';
import personalizationReducer from './slices/personalizationSlice';

export const store = configureStore({
  reducer: {
    theme: themeReducer,
    llm: llmReducer,
    liveTalk: liveTalkReducer,
    personalization: personalizationReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

