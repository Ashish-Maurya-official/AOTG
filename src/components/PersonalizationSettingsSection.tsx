import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../store/store';
import { AVAILABLE_MODELS } from '../store/slices/llmSlice';
import LLMService from '../services/llmService';
import {
  clearAllMemories,
  deleteMemory,
  setAutoExtractEnabled,
  setCustomInstructions,
  setPersonalizationEnabled,
  togglePinMemory,
  updateUserProfile,
  upsertMemory,
} from '../store/slices/personalizationSlice';
import {
  PAL_ACCENT_COLORS,
  deleteCustomPal,
  exportPalPresetJson,
  getAllPals,
  parseDraftedPalJson,
  parseImportedPalJson,
  selectPal,
  upsertCustomPal,
  type PalKind,
  type PalPreset,
} from '../store/slices/palSlice';
import {
  DEFAULT_PERSONALIZATION_STATE,
  MAX_CUSTOM_INSTRUCTIONS_CHARS,
  MAX_DISPLAY_NAME_CHARS,
  MAX_MEMORIES,
  MAX_MEMORY_CHARS,
  MAX_ROLE_CONTEXT_CHARS,
  type MemoryCategory,
  type UserMemoryItem,
} from '../services/personalizationService';
import { notifyAlert } from '../services/appNotificationService';
import MonochromeSegmentedPills from './MonochromeSegmentedPills';
import { CloseIcon } from './SharedIcons';
import DeleteIcon from '../static/images/SVG/DeleteIcon';
import EditIcon from '../static/images/SVG/EditIcon';

const CATEGORY_OPTIONS: Array<{ key: MemoryCategory; label: string }> = [
  { key: 'fact', label: 'Fact' },
  { key: 'preference', label: 'Preference' },
  { key: 'project', label: 'Project' },
  { key: 'style', label: 'Style' },
];

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  fact: 'FACT',
  preference: 'PREF',
  project: 'PROJECT',
  style: 'STYLE',
};

interface MemoryRowProps {
  item: UserMemoryItem;
  onPin: (id: string) => void;
  onEdit: (item: UserMemoryItem) => void;
  onDelete: (item: UserMemoryItem) => void;
  themeColors: {
    cardBg: string;
    border: string;
    pillBg: string;
    pillBorder: string;
    activePillBg: string;
    activePillText: string;
    primaryText: string;
    secondaryText: string;
  };
}

const MemoryItemRow = memo(
  ({ item, onPin, onEdit, onDelete, themeColors }: MemoryRowProps) => {
    const handlePin = useCallback(() => onPin(item.id), [item.id, onPin]);
    const handleEdit = useCallback(() => onEdit(item), [item, onEdit]);
    const handleDelete = useCallback(() => onDelete(item), [item, onDelete]);

    return (
      <View
        style={[
          styles.memoryRow,
          {
            backgroundColor: themeColors.cardBg,
            borderColor: themeColors.border,
          },
        ]}>
        <View style={styles.memoryMainCol}>
          <View style={styles.memoryBadgeRow}>
            <View
              style={[
                styles.categoryBadge,
                {
                  backgroundColor: item.pinned ? themeColors.activePillBg : themeColors.pillBg,
                  borderColor: item.pinned ? themeColors.activePillBg : themeColors.pillBorder,
                },
              ]}>
              <Text
                numberOfLines={1}
                style={[
                  styles.categoryBadgeText,
                  {
                    color: item.pinned ? themeColors.activePillText : themeColors.secondaryText,
                  },
                ]}>
                {item.pinned ? `PINNED · ${CATEGORY_LABELS[item.category]}` : CATEGORY_LABELS[item.category]}
              </Text>
            </View>
            <Text numberOfLines={1} style={[styles.sourceTag, { color: themeColors.secondaryText }]}>
              {item.source.toUpperCase()}
            </Text>
          </View>
          <Text style={[styles.memoryText, { color: themeColors.primaryText }]}>
            {item.text}
          </Text>
        </View>

        <View style={styles.memoryActionsCol}>
          <Pressable
            onPress={handlePin}
            accessibilityRole="button"
            accessibilityLabel={item.pinned ? `Unpin memory ${item.text}` : `Pin memory ${item.text}`}
            style={[
              styles.smallPillBtn,
              {
                backgroundColor: item.pinned ? themeColors.activePillBg : themeColors.pillBg,
                borderColor: item.pinned ? themeColors.activePillBg : themeColors.pillBorder,
              },
            ]}>
            <Text
              style={[
                styles.smallPillText,
                { color: item.pinned ? themeColors.activePillText : themeColors.primaryText },
              ]}>
              {item.pinned ? 'Pinned' : 'Pin'}
            </Text>
          </Pressable>
          <View style={styles.iconActionsRow}>
            <Pressable
              onPress={handleEdit}
              accessibilityRole="button"
              accessibilityLabel={`Edit memory ${item.text}`}
              hitSlop={6}
              style={[
                styles.iconActionBtn,
                { backgroundColor: themeColors.pillBg, borderColor: themeColors.pillBorder },
              ]}>
              <EditIcon size={13} color={themeColors.primaryText} />
            </Pressable>
            <Pressable
              onPress={handleDelete}
              accessibilityRole="button"
              accessibilityLabel={`Delete memory ${item.text}`}
              hitSlop={6}
              style={[
                styles.iconActionBtn,
                { backgroundColor: themeColors.pillBg, borderColor: themeColors.pillBorder },
              ]}>
              <DeleteIcon size={13} color={themeColors.primaryText} />
            </Pressable>
          </View>
        </View>
      </View>
    );
  },
);

export interface PersonalizationSettingsSectionProps {
  isDark: boolean;
  isTablet: boolean;
}

const PersonalizationSettingsSection: React.FC<PersonalizationSettingsSectionProps> = memo(
  ({ isDark, isTablet }) => {
    const dispatch = useDispatch();
    const personalization =
      useSelector((state: RootState) => state.personalization) ?? DEFAULT_PERSONALIZATION_STATE;

    const [nameDraft, setNameDraft] = useState(personalization.displayName);
    const [roleDraft, setRoleDraft] = useState(personalization.roleOrContext);
    const [instructionsDraft, setInstructionsDraft] = useState(personalization.customInstructions);

    const [memoryModalVisible, setMemoryModalVisible] = useState(false);
    const [editingMemoryId, setEditingMemoryId] = useState<string | undefined>(undefined);
    const [memoryTextDraft, setMemoryTextDraft] = useState('');
    const [memoryCategoryDraft, setMemoryCategoryDraft] = useState<MemoryCategory>('fact');
    const [memoryPinnedDraft, setMemoryPinnedDraft] = useState(false);

    useEffect(() => {
      setNameDraft(personalization.displayName);
    }, [personalization.displayName]);

    useEffect(() => {
      setRoleDraft(personalization.roleOrContext);
    }, [personalization.roleOrContext]);

    useEffect(() => {
      setInstructionsDraft(personalization.customInstructions);
    }, [personalization.customInstructions]);

    const hasProfileChanges =
      nameDraft.trim() !== personalization.displayName ||
      roleDraft.trim() !== personalization.roleOrContext ||
      instructionsDraft.trim() !== personalization.customInstructions;

    const commitProfileDrafts = useCallback(() => {
      if (
        nameDraft.trim() !== personalization.displayName ||
        roleDraft.trim() !== personalization.roleOrContext
      ) {
        dispatch(
          updateUserProfile({
            displayName: nameDraft,
            roleOrContext: roleDraft,
          }),
        );
      }
      if (instructionsDraft.trim() !== personalization.customInstructions) {
        dispatch(setCustomInstructions(instructionsDraft));
      }
    }, [
      dispatch,
      instructionsDraft,
      nameDraft,
      personalization.customInstructions,
      personalization.displayName,
      personalization.roleOrContext,
      roleDraft,
    ]);

    const handleToggleEnabled = useCallback(
      (val: boolean) => {
        dispatch(setPersonalizationEnabled(val));
      },
      [dispatch],
    );

    const handleToggleAutoExtract = useCallback(
      (val: boolean) => {
        dispatch(setAutoExtractEnabled(val));
      },
      [dispatch],
    );

    const handleOpenAddMemory = useCallback(() => {
      setEditingMemoryId(undefined);
      setMemoryTextDraft('');
      setMemoryCategoryDraft('fact');
      setMemoryPinnedDraft(false);
      setMemoryModalVisible(true);
    }, []);

    const handleEditMemory = useCallback((item: UserMemoryItem) => {
      setEditingMemoryId(item.id);
      setMemoryTextDraft(item.text);
      setMemoryCategoryDraft(item.category);
      setMemoryPinnedDraft(Boolean(item.pinned));
      setMemoryModalVisible(true);
    }, []);

    const handleCloseMemoryModal = useCallback(() => {
      setMemoryModalVisible(false);
    }, []);

    const handleSaveMemoryModal = useCallback(() => {
      const clean = memoryTextDraft.replace(/\s+/g, ' ').trim();
      if (clean.length < 2) return;
      dispatch(
        upsertMemory({
          ...(editingMemoryId ? { id: editingMemoryId } : {}),
          text: clean,
          category: memoryCategoryDraft,
          pinned: memoryPinnedDraft,
          source: 'manual',
        }),
      );
      setMemoryModalVisible(false);
    }, [dispatch, editingMemoryId, memoryCategoryDraft, memoryPinnedDraft, memoryTextDraft]);

    const handleTogglePin = useCallback(
      (id: string) => {
        dispatch(togglePinMemory(id));
      },
      [dispatch],
    );

    const handleDeleteMemory = useCallback(
      (item: UserMemoryItem) => {
        dispatch(deleteMemory(item.id));
      },
      [dispatch],
    );

    const handleClearAllMemories = useCallback(() => {
      notifyAlert(
        'Clear All Memories',
        'Remove all saved personal memories? Profile name and custom instructions will remain.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Clear All',
            style: 'destructive',
            onPress: () => dispatch(clearAllMemories()),
          },
        ],
      );
    }, [dispatch]);

    const palState = useSelector((state: RootState) => state.pal) ?? {
      activePalId: 'pal_default',
      customPals: [] as PalPreset[],
      hydrated: false,
    };
    const customModels = useSelector((state: RootState) => state.llm?.customModels ?? []);
    const modelStatuses = useSelector((state: RootState) => state.llm?.modelStatuses ?? {});
    const availableModels = useMemo(() => [...AVAILABLE_MODELS, ...customModels], [customModels]);
    const allPals = useMemo(() => getAllPals(palState.customPals), [palState.customPals]);
    const [palModalVisible, setPalModalVisible] = useState(false);
    const [editingPalId, setEditingPalId] = useState<string | undefined>(undefined);
    const [palNameDraft, setPalNameDraft] = useState('');
    const [palPromptDraft, setPalPromptDraft] = useState('');
    const [palDescDraft, setPalDescDraft] = useState('');
    const [palKindDraft, setPalKindDraft] = useState<PalKind>('assistant');
    const [palGreetingDraft, setPalGreetingDraft] = useState('');
    const [palPromptsDraft, setPalPromptsDraft] = useState('');
    const [palAccentDraft, setPalAccentDraft] = useState<string>('');
    const [palModelIdDraft, setPalModelIdDraft] = useState<string>('');
    const [palWorldDraft, setPalWorldDraft] = useState('');
    const [palAiRoleDraft, setPalAiRoleDraft] = useState('');
    const [palUserRoleDraft, setPalUserRoleDraft] = useState('');
    const [palScenarioDraft, setPalScenarioDraft] = useState('');
    const [palToneDraft, setPalToneDraft] = useState('');
    const [isDraftingWithAi, setIsDraftingWithAi] = useState(false);

    const resetPalDrafts = useCallback(() => {
      setEditingPalId(undefined);
      setPalNameDraft('');
      setPalDescDraft('');
      setPalPromptDraft('');
      setPalKindDraft('assistant');
      setPalGreetingDraft('');
      setPalPromptsDraft('');
      setPalAccentDraft('');
      setPalModelIdDraft('');
      setPalWorldDraft('');
      setPalAiRoleDraft('');
      setPalUserRoleDraft('');
      setPalScenarioDraft('');
      setPalToneDraft('');
    }, []);

    const handleOpenNewPal = useCallback(() => {
      resetPalDrafts();
      setPalModalVisible(true);
    }, [resetPalDrafts]);

    const handleOpenEditPal = useCallback((pal: PalPreset) => {
      setEditingPalId(pal.id);
      setPalNameDraft(pal.name);
      setPalDescDraft(pal.description || '');
      setPalPromptDraft(pal.systemPrompt || '');
      setPalKindDraft(pal.kind || 'assistant');
      setPalGreetingDraft(pal.greeting || '');
      setPalPromptsDraft((pal.suggestedPrompts || []).join('\n'));
      setPalAccentDraft(pal.accentColor || '');
      setPalModelIdDraft(pal.preferredModelId || '');
      setPalWorldDraft(pal.roleplayFields?.world || '');
      setPalAiRoleDraft(pal.roleplayFields?.aiRole || '');
      setPalUserRoleDraft(pal.roleplayFields?.userRole || '');
      setPalScenarioDraft(pal.roleplayFields?.scenario || '');
      setPalToneDraft(pal.roleplayFields?.toneStyle || '');
      setPalModalVisible(true);
    }, []);

    const handleSelectPal = useCallback(
      (id: string) => {
        dispatch(selectPal(id));
      },
      [dispatch],
    );

    const handleAutoDraftPalWithAi = useCallback(async () => {
      const topic = (palNameDraft.trim() || palDescDraft.trim()).trim();
      if (!topic) {
        notifyAlert('Couldn’t create a draft', 'Try describing the assistant’s role and one task it should help with.');
        return;
      }
      if (typeof LLMService?.isModelLoaded !== 'function' || typeof LLMService?.routeTurn !== 'function') {
        notifyAlert('Model Unavailable', 'Load a local LiteRT-LM model first to auto-draft profiles.');
        return;
      }
      const loaded = await LLMService.isModelLoaded().catch(() => false);
      if (!loaded) {
        notifyAlert('No Model Loaded', 'Load an on-device model from the model selector first.');
        return;
      }
      setIsDraftingWithAi(true);
      try {
        const prompt = `Draft a concise ${palKindDraft === 'roleplay' ? 'role-play' : 'assistant'} profile JSON for "${topic}"${palDescDraft.trim() ? ` (${palDescDraft.trim()})` : ''}. Return strict JSON keys: description (1 sentence), systemPrompt (2-3 actionable instructions), greeting (1 friendly welcome sentence), suggestedPrompts (array of 3 short starter questions).`;
        const sys = 'You generate compact JSON assistant profiles. Output ONLY valid JSON matching {"description":"...","systemPrompt":"...","greeting":"...","suggestedPrompts":["...","...","..."]}.';
        const raw = await LLMService.routeTurn(prompt, sys);
        const drafted = parseDraftedPalJson(raw, topic);
        setPalDescDraft(drafted.description);
        setPalPromptDraft(drafted.systemPrompt);
        setPalGreetingDraft(drafted.greeting);
        if (drafted.suggestedPrompts.length > 0) {
          setPalPromptsDraft(drafted.suggestedPrompts.join('\n'));
        }
      } catch {
        notifyAlert('Couldn’t create a draft', 'Try describing the assistant’s role and one task it should help with.');
      } finally {
        setIsDraftingWithAi(false);
      }
    }, [palDescDraft, palKindDraft, palNameDraft]);

    const handleSharePal = useCallback(async (pal: PalPreset) => {
      try {
        const payload = exportPalPresetJson(pal);
        await Share.share({ title: `Assistant profile · ${pal.name}`, message: payload });
      } catch (err: any) {
        notifyAlert('Export Failed', err?.message || 'Could not share profile JSON.');
      }
    }, []);

    const handleImportPalJson = useCallback(async () => {
      try {
        const picker = require('@react-native-documents/picker') as typeof import('@react-native-documents/picker');
        const pickedList = await picker.pick({
          type: [picker.types.allFiles],
          allowMultiSelection: false,
        });
        const file = pickedList?.[0];
        if (!file?.uri) return;
        const response = await fetch(file.uri);
        const rawJson = await response.text();
        const parsed = parseImportedPalJson(rawJson);
        dispatch(upsertCustomPal(parsed));
        notifyAlert('Profile imported', `“${parsed.name}” is ready to use.`);
      } catch (err: any) {
        if (err?.code === 'OPERATION_CANCELED') return;
        notifyAlert(
          'Couldn’t import profile',
          err?.message || 'This file isn’t valid JSON. Check the file or choose another one.',
        );
      }
    }, [dispatch]);

    const handleCreatePal = useCallback(() => {
      const cleanName = palNameDraft.trim();
      const cleanPrompt = palPromptDraft.trim();
      if (!cleanName) {
        notifyAlert('Profile name required', 'Enter a profile name.');
        return;
      }
      if (!cleanPrompt && palKindDraft !== 'roleplay') {
        notifyAlert('Instructions required', 'Describe what the assistant should do and how it should respond.');
        return;
      }
      const starterList = palPromptsDraft
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 4);
      dispatch(
        upsertCustomPal({
          ...(editingPalId ? { id: editingPalId } : {}),
          name: cleanName,
          description: palDescDraft.trim() || 'Custom profile',
          systemPrompt: cleanPrompt || `Stay in character as ${palAiRoleDraft.trim() || cleanName}.`,
          kind: palKindDraft,
          ...(palGreetingDraft.trim() ? { greeting: palGreetingDraft.trim() } : {}),
          ...(starterList.length > 0 ? { suggestedPrompts: starterList } : {}),
          ...(palAccentDraft ? { accentColor: palAccentDraft } : {}),
          ...(palModelIdDraft ? { preferredModelId: palModelIdDraft } : {}),
          ...(palKindDraft === 'roleplay'
            ? {
                roleplayFields: {
                  world: palWorldDraft,
                  aiRole: palAiRoleDraft,
                  userRole: palUserRoleDraft,
                  scenario: palScenarioDraft,
                  toneStyle: palToneDraft,
                },
              }
            : {}),
        }),
      );
      resetPalDrafts();
      setPalModalVisible(false);
    }, [
      dispatch,
      editingPalId,
      palAccentDraft,
      palAiRoleDraft,
      palDescDraft,
      palGreetingDraft,
      palKindDraft,
      palModelIdDraft,
      palNameDraft,
      palPromptDraft,
      palPromptsDraft,
      palScenarioDraft,
      palToneDraft,
      palUserRoleDraft,
      palWorldDraft,
      resetPalDrafts,
    ]);

    const handleDeleteCustomPal = useCallback(
      (palId: string) => {
        dispatch(deleteCustomPal(palId));
      },
      [dispatch],
    );

    const palette = useMemo(
      () => ({
        subSurface: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.035)',
        border: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(0, 0, 0, 0.09)',
        pillBg: isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(0, 0, 0, 0.05)',
        pillBorder: isDark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(0, 0, 0, 0.11)',
        activePillBg: isDark ? '#FFFFFF' : '#111111',
        activePillText: isDark ? '#090A0D' : '#FFFFFF',
        primaryText: isDark ? '#FFFFFF' : '#09090B',
        secondaryText: isDark ? '#A1A1AA' : '#52525B',
        modalBg: isDark ? 'rgba(20, 22, 28, 0.97)' : 'rgba(250, 250, 252, 0.98)',
        backdropBg: isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(9, 10, 13, 0.42)',
        divider: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.09)',
        switchTrackOff: isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.16)',
        switchTrackOn: isDark ? 'rgba(255, 255, 255, 0.85)' : '#111111',
        switchThumb: isDark ? '#090A0D' : '#FFFFFF',
      }),
      [isDark],
    );

    const rowThemeColors = useMemo(
      () => ({
        cardBg: palette.subSurface,
        border: palette.border,
        pillBg: palette.pillBg,
        pillBorder: palette.pillBorder,
        activePillBg: palette.activePillBg,
        activePillText: palette.activePillText,
        primaryText: palette.primaryText,
        secondaryText: palette.secondaryText,
      }),
      [palette],
    );

    return (
      <View style={styles.root}>
        <Text style={[styles.controlHint, { color: palette.secondaryText }]}>
          Choose how the assistant responds and what it remembers about you.
        </Text>

        {/* Master Personalization Toggle */}
        <View style={styles.toggleRow}>
          <View style={styles.toggleTextCol}>
            <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
              Cross-Session Personalization
            </Text>
            <Text style={[styles.controlHint, { color: palette.secondaryText }]}>
              Apply your profile, custom instructions, and memories across chats &amp; voice
            </Text>
          </View>
          <Switch
            testID="personalization-enabled-switch"
            value={personalization.enabled}
            onValueChange={handleToggleEnabled}
            trackColor={{ false: palette.switchTrackOff, true: palette.switchTrackOn }}
            thumbColor={palette.switchThumb}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: palette.divider }]} />

        {/* Auto-Learn Memories Toggle */}
        <View style={styles.toggleRow}>
          <View style={styles.toggleTextCol}>
            <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
              Auto-Learn Facts &amp; Preferences
            </Text>
            <Text style={[styles.controlHint, { color: palette.secondaryText }]}>
              Capture durable personal facts when idle, or say &ldquo;Remember...&rdquo; anytime
            </Text>
          </View>
          <Switch
            testID="personalization-autoextract-switch"
            value={personalization.autoExtract}
            onValueChange={handleToggleAutoExtract}
            disabled={!personalization.enabled}
            trackColor={{ false: palette.switchTrackOff, true: palette.switchTrackOn }}
            thumbColor={palette.switchThumb}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: palette.divider }]} />

        {/* Preferred Name & About You */}
        <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
          Preferred name
        </Text>
        <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
          What should the assistant call you?
        </Text>
        <TextInput
          testID="personalization-name-input"
          value={nameDraft}
          onChangeText={setNameDraft}
          onEndEditing={commitProfileDrafts}
          placeholder="Enter your name or nickname"
          placeholderTextColor={palette.secondaryText}
          maxLength={MAX_DISPLAY_NAME_CHARS}
          style={[
            styles.textInput,
            {
              backgroundColor: palette.subSurface,
              borderColor: palette.border,
              color: palette.primaryText,
            },
          ]}
        />

        <Text style={[styles.controlLabel, styles.fieldSpacing, { color: palette.primaryText }]}>
          About You
        </Text>
        <TextInput
          testID="personalization-role-input"
          value={roleDraft}
          onChangeText={setRoleDraft}
          onEndEditing={commitProfileDrafts}
          placeholder="Role, tech stack, location, or context..."
          placeholderTextColor={palette.secondaryText}
          maxLength={MAX_ROLE_CONTEXT_CHARS}
          style={[
            styles.textInput,
            {
              backgroundColor: palette.subSurface,
              borderColor: palette.border,
              color: palette.primaryText,
            },
          ]}
        />

        <View style={[styles.labelCountRow, styles.fieldSpacing]}>
          <Text style={[styles.controlLabel, styles.shrinkLabel, { color: palette.primaryText }]}>
            Custom Instructions
          </Text>
          <Text style={[styles.charCount, { color: palette.secondaryText }]}>
            {instructionsDraft.length} / {MAX_CUSTOM_INSTRUCTIONS_CHARS}
          </Text>
        </View>
        <TextInput
          testID="personalization-instructions-input"
          value={instructionsDraft}
          onChangeText={setInstructionsDraft}
          onEndEditing={commitProfileDrafts}
          placeholder="Rules for how responses should be formatted or tailored..."
          placeholderTextColor={palette.secondaryText}
          maxLength={MAX_CUSTOM_INSTRUCTIONS_CHARS}
          multiline
          textAlignVertical="top"
          style={[
            styles.textInput,
            styles.multilineInput,
            {
              backgroundColor: palette.subSurface,
              borderColor: palette.border,
              color: palette.primaryText,
            },
          ]}
        />

        {hasProfileChanges ? (
          <Pressable
            onPress={commitProfileDrafts}
            accessibilityRole="button"
            accessibilityLabel="Save Personalization Profile"
            style={[
              styles.saveProfileBtn,
              {
                backgroundColor: palette.activePillBg,
                borderColor: palette.activePillBg,
              },
            ]}>
            <Text style={[styles.saveProfileBtnText, { color: palette.activePillText }]}>
              Save Profile &amp; Instructions
            </Text>
          </Pressable>
        ) : null}

        <View style={[styles.divider, { backgroundColor: palette.divider }]} />

        {/* Saved Memories Header */}
        <View style={styles.memoriesHeader}>
          <View style={styles.toggleTextCol}>
            <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
              Saved Memories ({personalization.memories.length} / {MAX_MEMORIES})
            </Text>
            <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
              Stored locally in SQLite · Structured for future export &amp; import
            </Text>
          </View>
          <Pressable
            testID="personalization-add-memory-btn"
            onPress={handleOpenAddMemory}
            accessibilityRole="button"
            accessibilityLabel="Add Memory"
            style={[
              styles.addMemoryPill,
              {
                backgroundColor: palette.activePillBg,
                borderColor: palette.activePillBg,
              },
            ]}>
            <Text style={[styles.addMemoryText, { color: palette.activePillText }]}>
              + Add
            </Text>
          </Pressable>
        </View>

        {personalization.memories.length === 0 ? (
          <View
            style={[
              styles.emptyMemoryBox,
              { backgroundColor: palette.subSurface, borderColor: palette.border },
            ]}>
            <Text style={[styles.emptyMemoryText, { color: palette.secondaryText }]}>
              No saved memories yet. Say &ldquo;Remember I prefer concise TypeScript answers&rdquo; in chat or tap + Add.
            </Text>
          </View>
        ) : (
          <View style={styles.memoriesList}>
            {personalization.memories.map((item) => (
              <MemoryItemRow
                key={item.id}
                item={item}
                onPin={handleTogglePin}
                onEdit={handleEditMemory}
                onDelete={handleDeleteMemory}
                themeColors={rowThemeColors}
              />
            ))}
          </View>
        )}

        {personalization.memories.length > 0 ? (
          <Pressable
            testID="personalization-clear-memories-btn"
            onPress={handleClearAllMemories}
            accessibilityRole="button"
            accessibilityLabel="Clear All Memories"
            style={[
              styles.clearMemoriesBtn,
              { backgroundColor: palette.subSurface, borderColor: palette.pillBorder },
            ]}>
            <Text style={[styles.clearMemoriesText, { color: palette.primaryText }]}>
              Clear All Memories
            </Text>
          </Pressable>
        ) : null}

        {/* Add / Edit Memory Modal */}
        <Modal
          visible={memoryModalVisible}
          transparent
          animationType="fade"
          onRequestClose={handleCloseMemoryModal}>
          <View style={[styles.modalBackdrop, { backgroundColor: palette.backdropBg }]}>
            <View
              style={[
                styles.modalCard,
                isTablet ? styles.modalCardTablet : null,
                {
                  backgroundColor: palette.modalBg,
                  borderColor: palette.pillBorder,
                },
              ]}>
              <View style={styles.modalHeader}>
                <Text numberOfLines={1} style={[styles.modalTitle, { color: palette.primaryText }]}>
                  {editingMemoryId ? 'Edit Memory' : 'Add Personal Memory'}
                </Text>
                <Pressable
                  onPress={handleCloseMemoryModal}
                  accessibilityRole="button"
                  accessibilityLabel="Close Memory Modal"
                  style={[
                    styles.modalCloseBtn,
                    { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                  ]}>
                  <CloseIcon size={14} color={palette.secondaryText} />
                </Pressable>
              </View>

              <MonochromeSegmentedPills
                options={CATEGORY_OPTIONS}
                selectedKey={memoryCategoryDraft}
                onSelect={setMemoryCategoryDraft}
                isDark={isDark}
                accessibilityLabel="Memory Category"
              />

              <TextInput
                testID="memory-modal-text-input"
                value={memoryTextDraft}
                onChangeText={setMemoryTextDraft}
                placeholder="e.g., I build React Native apps on macOS"
                placeholderTextColor={palette.secondaryText}
                maxLength={MAX_MEMORY_CHARS}
                multiline
                style={[
                  styles.textInput,
                  styles.modalInput,
                  {
                    backgroundColor: palette.subSurface,
                    borderColor: palette.border,
                    color: palette.primaryText,
                  },
                ]}
              />

              <View style={styles.modalPinRow}>
                <Text style={[styles.modalPinLabel, { color: palette.primaryText }]}>
                  Pin memory (always keep prioritized)
                </Text>
                <Switch
                  value={memoryPinnedDraft}
                  onValueChange={setMemoryPinnedDraft}
                  trackColor={{ false: palette.switchTrackOff, true: palette.switchTrackOn }}
                  thumbColor={palette.switchThumb}
                />
              </View>

              <View style={styles.modalButtonsRow}>
                <Pressable
                  onPress={handleCloseMemoryModal}
                  style={[
                    styles.modalActionBtn,
                    { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                  ]}>
                  <Text style={[styles.modalActionText, { color: palette.primaryText }]}>
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  testID="memory-modal-save-btn"
                  onPress={handleSaveMemoryModal}
                  style={[
                    styles.modalActionBtn,
                    { backgroundColor: palette.activePillBg, borderColor: palette.activePillBg },
                  ]}>
                  <Text style={[styles.modalActionText, { color: palette.activePillText }]}>
                    Save
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        <View style={[styles.divider, { backgroundColor: palette.divider }]} />

        {/* Assistant profiles */}
        <View style={styles.toggleTextCol}>
          <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
            Assistant profiles
          </Text>
          <Text style={[styles.controlHint, { color: palette.secondaryText }]}>
            Create profiles for different tasks, each with its own tone and instructions.
          </Text>
        </View>
        <View style={styles.palActionsBar}>
          <Pressable
            onPress={handleImportPalJson}
            accessibilityRole="button"
            accessibilityLabel="Import profile"
            style={[
              styles.addMemoryPill,
              {
                backgroundColor: palette.pillBg,
                borderColor: palette.pillBorder,
              },
            ]}>
            <Text style={[styles.addMemoryText, { color: palette.primaryText }]}>
              Import profile
            </Text>
          </Pressable>
          <Pressable
            onPress={handleOpenNewPal}
            accessibilityRole="button"
            accessibilityLabel="New profile"
            style={[
              styles.addMemoryPill,
              {
                backgroundColor: palette.activePillBg,
                borderColor: palette.activePillBg,
              },
            ]}>
            <Text style={[styles.addMemoryText, { color: palette.activePillText }]}>
              + New profile
            </Text>
          </Pressable>
        </View>
        <Text style={[styles.controlHint, { color: palette.secondaryText }]}>
          Import a profile from a JSON file, or export any saved profile as JSON.
        </Text>

        <View style={styles.memoriesList}>
          {allPals.map((pal) => {
            const isSelected = pal.id === palState.activePalId;
            return (
              <View
                key={pal.id}
                style={[
                  styles.memoryRow,
                  {
                    backgroundColor: isSelected ? palette.pillBg : palette.subSurface,
                    borderColor: isSelected ? palette.activePillBg : palette.border,
                  },
                ]}>
                <Pressable
                  onPress={() => handleSelectPal(pal.id)}
                  style={styles.memoryMainCol}>
                  <View style={styles.memoryBadgeRow}>
                    {pal.accentColor ? (
                      <View style={[styles.palAccentDot, { backgroundColor: pal.accentColor }]} />
                    ) : null}
                    <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
                      {pal.name}
                    </Text>
                    {pal.kind === 'roleplay' ? (
                      <View style={[styles.categoryBadge, { backgroundColor: palette.pillBg, borderColor: palette.pillBorder }]}>
                        <Text style={[styles.categoryBadgeText, { color: palette.secondaryText }]}>Role-play</Text>
                      </View>
                    ) : null}
                    {isSelected ? (
                      <View
                        style={[
                          styles.categoryBadge,
                          {
                            backgroundColor: palette.activePillBg,
                            borderColor: palette.activePillBg,
                          },
                        ]}>
                        <Text style={[styles.categoryBadgeText, { color: palette.activePillText }]}>
                          In use
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
                    {pal.description}
                  </Text>
                </Pressable>
                <View style={styles.iconActionsRow}>
                  <Pressable
                    onPress={() => handleSharePal(pal)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Export profile ${pal.name}`}
                    style={[
                      styles.smallPillBtn,
                      { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                    ]}>
                    <Text style={[styles.smallPillText, { color: palette.secondaryText }]}>Export profile</Text>
                  </Pressable>
                  {!pal.isBuiltIn ? (
                    <>
                      <Pressable
                        onPress={() => handleOpenEditPal(pal)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${pal.name}`}
                        style={[
                          styles.iconActionBtn,
                          { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                        ]}>
                        <EditIcon color={palette.primaryText} size={12} />
                      </Pressable>
                      <Pressable
                        onPress={() => handleDeleteCustomPal(pal.id)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${pal.name}`}
                        style={[
                          styles.iconActionBtn,
                          { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                        ]}>
                        <DeleteIcon color={palette.secondaryText} size={13} />
                      </Pressable>
                    </>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>

        <Modal
          visible={palModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setPalModalVisible(false)}>
          <View style={[styles.modalBackdrop, { backgroundColor: palette.backdropBg }]}>
            <View
              style={[
                styles.modalCard,
                styles.palEditorModalCard,
                isTablet ? styles.modalCardTablet : null,
                { backgroundColor: palette.modalBg, borderColor: palette.border },
              ]}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: palette.primaryText }]}>
                  {editingPalId ? 'Edit profile' : 'New profile'}
                </Text>
                <Pressable
                  onPress={() => setPalModalVisible(false)}
                  style={[
                    styles.modalCloseBtn,
                    { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                  ]}>
                  <CloseIcon color={palette.primaryText} size={14} />
                </Pressable>
              </View>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.palModalScroll}>
                <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
                  Profile type
                </Text>
                <MonochromeSegmentedPills
                  options={[
                    { key: 'assistant' as PalKind, label: 'Assistant' },
                    { key: 'roleplay' as PalKind, label: 'Role-play' },
                  ]}
                  selectedKey={palKindDraft}
                  onSelect={setPalKindDraft}
                  isDark={isDark}
                  accessibilityLabel="Profile type"
                />
                <Text style={[styles.controlLabel, styles.fieldSpacing, { color: palette.primaryText }]}>
                  Profile name
                </Text>
                <TextInput
                  value={palNameDraft}
                  onChangeText={setPalNameDraft}
                  placeholder="e.g., Kotlin Reviewer"
                  placeholderTextColor={palette.secondaryText}
                  style={[
                    styles.textInput,
                    {
                      backgroundColor: palette.subSurface,
                      borderColor: palette.border,
                      color: palette.primaryText,
                    },
                  ]}
                />
                <Text style={[styles.controlLabel, styles.fieldSpacing, { color: palette.primaryText }]}>
                  Description
                </Text>
                <TextInput
                  value={palDescDraft}
                  onChangeText={setPalDescDraft}
                  placeholder="Reviews Kotlin code for bugs and suggests fixes."
                  placeholderTextColor={palette.secondaryText}
                  style={[
                    styles.textInput,
                    {
                      backgroundColor: palette.subSurface,
                      borderColor: palette.border,
                      color: palette.primaryText,
                    },
                  ]}
                />
                {palKindDraft === 'roleplay' ? (
                  <View style={styles.roleplayGroup}>
                    <TextInput
                      value={palAiRoleDraft}
                      onChangeText={setPalAiRoleDraft}
                      placeholder="AI Character Role"
                      placeholderTextColor={palette.secondaryText}
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                    <TextInput
                      value={palUserRoleDraft}
                      onChangeText={setPalUserRoleDraft}
                      placeholder="User Role"
                      placeholderTextColor={palette.secondaryText}
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                    <TextInput
                      value={palWorldDraft}
                      onChangeText={setPalWorldDraft}
                      placeholder="Setting / World"
                      placeholderTextColor={palette.secondaryText}
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                    <TextInput
                      value={palToneDraft}
                      onChangeText={setPalToneDraft}
                      placeholder="Tone & Style (e.g. Cinematic, Crisp)"
                      placeholderTextColor={palette.secondaryText}
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                    <TextInput
                      value={palScenarioDraft}
                      onChangeText={setPalScenarioDraft}
                      placeholder="Starting Scenario..."
                      placeholderTextColor={palette.secondaryText}
                      multiline
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                  </View>
                ) : null}
                <View style={styles.labelCountRow}>
                  <Text style={[styles.controlLabel, styles.shrinkLabel, { color: palette.primaryText }]}>
                    Instructions
                  </Text>
                  <Pressable
                    onPress={handleAutoDraftPalWithAi}
                    disabled={isDraftingWithAi}
                    style={[
                      styles.smallPillBtn,
                      { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                    ]}>
                    {isDraftingWithAi ? (
                      <ActivityIndicator size="small" color={palette.primaryText} />
                    ) : (
                      <Text style={[styles.smallPillText, { color: palette.primaryText }]}>Draft with AI</Text>
                    )}
                  </Pressable>
                </View>
                <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
                  Describe what the assistant should do and how it should respond.
                </Text>
                <TextInput
                  value={palPromptDraft}
                  onChangeText={setPalPromptDraft}
                  placeholder="Flag bugs first. Explain each issue briefly, then suggest the smallest fix."
                  placeholderTextColor={palette.secondaryText}
                  multiline
                  style={[
                    styles.textInput,
                    styles.modalInput,
                    {
                      backgroundColor: palette.subSurface,
                      borderColor: palette.border,
                      color: palette.primaryText,
                    },
                  ]}
                />
                <TextInput
                  value={palGreetingDraft}
                  onChangeText={setPalGreetingDraft}
                  placeholder="Empty-chat greeting (optional)"
                  placeholderTextColor={palette.secondaryText}
                  style={[
                    styles.textInput,
                    {
                      backgroundColor: palette.subSurface,
                      borderColor: palette.border,
                      color: palette.primaryText,
                    },
                  ]}
                />
                <Text style={[styles.controlLabel, styles.fieldSpacing, { color: palette.primaryText }]}>
                  Conversation starters
                </Text>
                <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
                  Add prompts you can use to start a new chat.
                </Text>
                <TextInput
                  value={palPromptsDraft}
                  onChangeText={setPalPromptsDraft}
                  placeholder="Review this function for potential bugs."
                  placeholderTextColor={palette.secondaryText}
                  multiline
                  style={[
                    styles.textInput,
                    styles.multilineInput,
                    {
                      backgroundColor: palette.subSurface,
                      borderColor: palette.border,
                      color: palette.primaryText,
                    },
                  ]}
                />
                <Text style={[styles.controlHintNoGap, styles.fieldSpacing, { color: palette.secondaryText }]}>
                  Accent Color &amp; Preferred Model
                </Text>
                <View style={styles.palSwatchRow}>
                  <Pressable
                    onPress={() => setPalAccentDraft('')}
                    style={[
                      styles.smallPillBtn,
                      {
                        backgroundColor: !palAccentDraft ? palette.activePillBg : palette.pillBg,
                        borderColor: !palAccentDraft ? palette.activePillBg : palette.pillBorder,
                      },
                    ]}>
                    <Text style={[styles.smallPillText, { color: !palAccentDraft ? palette.activePillText : palette.primaryText }]}>Auto</Text>
                  </Pressable>
                  {PAL_ACCENT_COLORS.map((hex) => (
                    <Pressable
                      key={hex}
                      onPress={() => setPalAccentDraft(hex)}
                      style={[
                        styles.colorCircleBtn,
                        { backgroundColor: hex, borderColor: palAccentDraft === hex ? palette.primaryText : 'transparent' },
                      ]}
                    />
                  ))}
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.palModelRow}>
                  <Pressable
                    onPress={() => setPalModelIdDraft('')}
                    style={[
                      styles.smallPillBtn,
                      {
                        backgroundColor: !palModelIdDraft ? palette.activePillBg : palette.pillBg,
                        borderColor: !palModelIdDraft ? palette.activePillBg : palette.pillBorder,
                      },
                    ]}>
                    <Text style={[styles.smallPillText, { color: !palModelIdDraft ? palette.activePillText : palette.primaryText }]}>Any Model</Text>
                  </Pressable>
                  {availableModels
                    .filter((m) => !m.isEmbedding && !m.isASR && !m.isOCR && (modelStatuses[m.id]?.status === 'downloaded' || modelStatuses[m.id]?.status === 'loaded' || m.id === palModelIdDraft))
                    .map((m) => (
                      <Pressable
                        key={m.id}
                        onPress={() => setPalModelIdDraft(m.id)}
                        style={[
                          styles.smallPillBtn,
                          {
                            backgroundColor: palModelIdDraft === m.id ? palette.activePillBg : palette.pillBg,
                            borderColor: palModelIdDraft === m.id ? palette.activePillBg : palette.pillBorder,
                          },
                        ]}>
                        <Text style={[styles.smallPillText, { color: palModelIdDraft === m.id ? palette.activePillText : palette.primaryText }]}>{m.name}</Text>
                      </Pressable>
                    ))}
                </ScrollView>
              </ScrollView>
              <View style={styles.modalButtonsRow}>
                <Pressable
                  onPress={() => setPalModalVisible(false)}
                  style={[
                    styles.modalActionBtn,
                    { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                  ]}>
                  <Text style={[styles.modalActionText, { color: palette.primaryText }]}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={handleCreatePal}
                  style={[
                    styles.modalActionBtn,
                    { backgroundColor: palette.activePillBg, borderColor: palette.activePillBg },
                  ]}>
                  <Text style={[styles.modalActionText, { color: palette.activePillText }]}>Save profile</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      </View>
    );
  },
);

export default PersonalizationSettingsSection;

const styles = StyleSheet.create({
  root: {
    gap: 2,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  toggleTextCol: {
    flex: 1,
    minWidth: 0,
  },
  controlLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    marginBottom: 2,
  },
  controlHint: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  controlHintNoGap: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 14,
  },
  fieldSpacing: {
    marginTop: 12,
  },
  shrinkLabel: {
    flexShrink: 1,
    minWidth: 0,
  },
  labelCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  charCount: {
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 0,
  },
  textInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    marginTop: 5,
  },
  multilineInput: {
    minHeight: 74,
  },
  saveProfileBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 9,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginTop: 10,
  },
  saveProfileBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  memoriesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 10,
  },
  addMemoryPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    flexShrink: 0,
  },
  addMemoryText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  emptyMemoryBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 13,
  },
  emptyMemoryText: {
    fontSize: 12,
    lineHeight: 17,
  },
  memoriesList: {
    gap: 8,
  },
  memoryRow: {
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  memoryMainCol: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  memoryBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  categoryBadge: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
    flexShrink: 1,
  },
  categoryBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  sourceTag: {
    fontSize: 9,
    fontWeight: '600',
    letterSpacing: 0.4,
    flexShrink: 1,
  },
  memoryText: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  memoryActionsCol: {
    alignItems: 'flex-end',
    gap: 6,
    flexShrink: 0,
  },
  smallPillBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  smallPillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  palActionsBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    marginBottom: 8,
  },
  iconActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  iconActionBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearMemoriesBtn: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 10,
    alignItems: 'center',
  },
  clearMemoriesText: {
    fontSize: 12,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  modalCardTablet: {
    maxWidth: 460,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 16,
    fontWeight: '700',
  },
  modalCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modalInput: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  modalPinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalPinLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    flex: 1,
    minWidth: 0,
  },
  modalButtonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 8,
  },
  modalActionBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  modalActionText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  palAccentDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  palEditorModalCard: {
    maxHeight: '88%',
  },
  palModalScroll: {
    gap: 8,
    paddingBottom: 6,
  },
  roleplayGroup: {
    gap: 6,
  },
  palSwatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  colorCircleBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
  },
  palModelRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 4,
  },
});
