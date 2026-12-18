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
  PROFILE_ACCENT_COLORS,
  deleteCustomAssistantProfile,
  exportAssistantProfileJson,
  getAllAssistantProfiles,
  parseDraftedAssistantProfileJson,
  parseImportedAssistantProfileJson,
  setActiveAssistantProfile,
  upsertCustomAssistantProfile,
  type AssistantProfile,
  type AssistantProfileType,
} from '../store/slices/assistantProfilesSlice';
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
        'Delete all memories?',
        'Your preferred name and custom instructions will stay the same.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete all',
            style: 'destructive',
            onPress: () => dispatch(clearAllMemories()),
          },
        ],
      );
    }, [dispatch]);

    const assistantProfilesState = useSelector((state: RootState) => state.pal) ?? {
      activePalId: 'pal_default',
      customPals: [] as AssistantProfile[],
      hydrated: false,
    };
    const customModels = useSelector((state: RootState) => state.llm?.customModels ?? []);
    const modelStatuses = useSelector((state: RootState) => state.llm?.modelStatuses ?? {});
    const availableModels = useMemo(() => [...AVAILABLE_MODELS, ...customModels], [customModels]);
    const allAssistantProfiles = useMemo(
      () => getAllAssistantProfiles(assistantProfilesState.customPals),
      [assistantProfilesState.customPals],
    );
    const [profileModalVisible, setProfileModalVisible] = useState(false);
    const [editingProfileId, setEditingProfileId] = useState<string | undefined>(undefined);
    const [profileNameDraft, setProfileNameDraft] = useState('');
    const [assistantInstructionsDraft, setAssistantInstructionsDraft] = useState('');
    const [profileDescriptionDraft, setProfileDescriptionDraft] = useState('');
    const [profileTypeDraft, setProfileTypeDraft] = useState<AssistantProfileType>('assistant');
    const [profileGreetingDraft, setProfileGreetingDraft] = useState('');
    const [conversationStartersDraft, setConversationStartersDraft] = useState('');
    const [profileAccentDraft, setProfileAccentDraft] = useState<string>('');
    const [preferredModelIdDraft, setPreferredModelIdDraft] = useState<string>('');
    const [roleplayWorldDraft, setRoleplayWorldDraft] = useState('');
    const [roleplayAiRoleDraft, setRoleplayAiRoleDraft] = useState('');
    const [roleplayUserRoleDraft, setRoleplayUserRoleDraft] = useState('');
    const [roleplayScenarioDraft, setRoleplayScenarioDraft] = useState('');
    const [roleplayToneDraft, setRoleplayToneDraft] = useState('');
    const [isDraftingWithAi, setIsDraftingWithAi] = useState(false);

    const resetProfileDrafts = useCallback(() => {
      setEditingProfileId(undefined);
      setProfileNameDraft('');
      setProfileDescriptionDraft('');
      setAssistantInstructionsDraft('');
      setProfileTypeDraft('assistant');
      setProfileGreetingDraft('');
      setConversationStartersDraft('');
      setProfileAccentDraft('');
      setPreferredModelIdDraft('');
      setRoleplayWorldDraft('');
      setRoleplayAiRoleDraft('');
      setRoleplayUserRoleDraft('');
      setRoleplayScenarioDraft('');
      setRoleplayToneDraft('');
    }, []);

    const handleOpenNewProfile = useCallback(() => {
      resetProfileDrafts();
      setProfileModalVisible(true);
    }, [resetProfileDrafts]);

    const handleOpenEditProfile = useCallback((profile: AssistantProfile) => {
      setEditingProfileId(profile.id);
      setProfileNameDraft(profile.name);
      setProfileDescriptionDraft(profile.description || '');
      setAssistantInstructionsDraft(profile.systemPrompt || '');
      setProfileTypeDraft(profile.kind || 'assistant');
      setProfileGreetingDraft(profile.greeting || '');
      setConversationStartersDraft((profile.suggestedPrompts || []).join('\n'));
      setProfileAccentDraft(profile.accentColor || '');
      setPreferredModelIdDraft(profile.preferredModelId || '');
      setRoleplayWorldDraft(profile.roleplayFields?.world || '');
      setRoleplayAiRoleDraft(profile.roleplayFields?.aiRole || '');
      setRoleplayUserRoleDraft(profile.roleplayFields?.userRole || '');
      setRoleplayScenarioDraft(profile.roleplayFields?.scenario || '');
      setRoleplayToneDraft(profile.roleplayFields?.toneStyle || '');
      setProfileModalVisible(true);
    }, []);

    const handleSelectProfile = useCallback(
      (id: string) => {
        dispatch(setActiveAssistantProfile(id));
      },
      [dispatch],
    );

    const handleAutoDraftProfileWithAi = useCallback(async () => {
      const topic = (profileNameDraft.trim() || profileDescriptionDraft.trim()).trim();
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
        const prompt = `Draft a concise ${profileTypeDraft === 'roleplay' ? 'role-play' : 'assistant'} profile JSON for "${topic}"${profileDescriptionDraft.trim() ? ` (${profileDescriptionDraft.trim()})` : ''}. Return strict JSON keys: description (1 sentence), systemPrompt (2-3 actionable instructions), greeting (1 friendly welcome sentence), suggestedPrompts (array of 3 short starter questions).`;
        const sys = 'You generate compact JSON assistant profiles. Output ONLY valid JSON matching {"description":"...","systemPrompt":"...","greeting":"...","suggestedPrompts":["...","...","..."]}.';
        const raw = await LLMService.routeTurn(prompt, sys);
        const drafted = parseDraftedAssistantProfileJson(raw, topic);
        setProfileDescriptionDraft(drafted.description);
        setAssistantInstructionsDraft(drafted.systemPrompt);
        setProfileGreetingDraft(drafted.greeting);
        if (drafted.suggestedPrompts.length > 0) {
          setConversationStartersDraft(drafted.suggestedPrompts.join('\n'));
        }
      } catch {
        notifyAlert('Couldn’t create a draft', 'Try describing the assistant’s role and one task it should help with.');
      } finally {
        setIsDraftingWithAi(false);
      }
    }, [profileDescriptionDraft, profileTypeDraft, profileNameDraft]);

    const handleShareProfile = useCallback(async (profile: AssistantProfile) => {
      try {
        const payload = exportAssistantProfileJson(profile);
        await Share.share({ title: `Assistant profile · ${profile.name}`, message: payload });
      } catch (err: any) {
        notifyAlert('Export Failed', err?.message || 'Could not share profile JSON.');
      }
    }, []);

    const handleImportProfileJson = useCallback(async () => {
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
        const parsed = parseImportedAssistantProfileJson(rawJson);
        dispatch(upsertCustomAssistantProfile(parsed));
        notifyAlert('Profile imported', `“${parsed.name}” is ready to use.`);
      } catch (err: any) {
        if (err?.code === 'OPERATION_CANCELED') return;
        notifyAlert(
          'Couldn’t import profile',
          err?.message || 'This file isn’t valid JSON. Check the file or choose another one.',
        );
      }
    }, [dispatch]);

    const handleCreateProfile = useCallback(() => {
      const cleanName = profileNameDraft.trim();
      const cleanPrompt = assistantInstructionsDraft.trim();
      if (!cleanName) {
        notifyAlert('Profile name required', 'Enter a profile name.');
        return;
      }
      if (!cleanPrompt && profileTypeDraft !== 'roleplay') {
        notifyAlert('Instructions required', 'Describe what the assistant should do and how it should respond.');
        return;
      }
      const starterList = conversationStartersDraft
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 4);
      dispatch(
        upsertCustomAssistantProfile({
          ...(editingProfileId ? { id: editingProfileId } : {}),
          name: cleanName,
          description: profileDescriptionDraft.trim() || 'Custom profile',
          systemPrompt: cleanPrompt || `Stay in character as ${roleplayAiRoleDraft.trim() || cleanName}.`,
          kind: profileTypeDraft,
          ...(profileGreetingDraft.trim() ? { greeting: profileGreetingDraft.trim() } : {}),
          ...(starterList.length > 0 ? { suggestedPrompts: starterList } : {}),
          ...(profileAccentDraft ? { accentColor: profileAccentDraft } : {}),
          ...(preferredModelIdDraft ? { preferredModelId: preferredModelIdDraft } : {}),
          ...(profileTypeDraft === 'roleplay'
            ? {
                roleplayFields: {
                  world: roleplayWorldDraft,
                  aiRole: roleplayAiRoleDraft,
                  userRole: roleplayUserRoleDraft,
                  scenario: roleplayScenarioDraft,
                  toneStyle: roleplayToneDraft,
                },
              }
            : {}),
        }),
      );
      resetProfileDrafts();
      setProfileModalVisible(false);
    }, [
      assistantInstructionsDraft,
      conversationStartersDraft,
      dispatch,
      editingProfileId,
      preferredModelIdDraft,
      profileAccentDraft,
      profileDescriptionDraft,
      profileGreetingDraft,
      profileNameDraft,
      profileTypeDraft,
      resetProfileDrafts,
      roleplayAiRoleDraft,
      roleplayScenarioDraft,
      roleplayToneDraft,
      roleplayUserRoleDraft,
      roleplayWorldDraft,
    ]);

    const handleDeleteCustomProfile = useCallback(
      (profileId: string) => {
        dispatch(deleteCustomAssistantProfile(profileId));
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
              Use personalization
            </Text>
            <Text style={[styles.controlHint, { color: palette.secondaryText }]}>
              Apply your preferences and saved memories across chats and Live Talk.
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
              Save memories automatically
            </Text>
            <Text style={[styles.controlHint, { color: palette.secondaryText }]}>
              Let the assistant remember useful details you share.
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
          About you
        </Text>
        <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
          Share details that help the assistant tailor its replies.
        </Text>
        <TextInput
          testID="personalization-role-input"
          value={roleDraft}
          onChangeText={setRoleDraft}
          onEndEditing={commitProfileDrafts}
          placeholder="Role, focus areas, location, or preferences..."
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
              Save preferences
            </Text>
          </Pressable>
        ) : null}

        <View style={[styles.divider, { backgroundColor: palette.divider }]} />

        {/* Saved Memories Header */}
        <View style={styles.memoriesHeader}>
          <View style={styles.toggleTextCol}>
            <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
              Saved memories ({personalization.memories.length} / {MAX_MEMORIES})
            </Text>
            <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
              Review the details the assistant remembers about you.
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
            accessibilityLabel="Delete all memories"
            style={[
              styles.clearMemoriesBtn,
              { backgroundColor: palette.subSurface, borderColor: palette.pillBorder },
            ]}>
            <Text style={[styles.clearMemoriesText, { color: palette.primaryText }]}>
              Delete all memories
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
        <View style={styles.profileActionsBar}>
          <Pressable
            onPress={handleImportProfileJson}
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
            onPress={handleOpenNewProfile}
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
          Import a profile from JSON, or share any saved profile as JSON.
        </Text>

        <View style={styles.memoriesList}>
          {allAssistantProfiles.map((profile) => {
            const isSelected = profile.id === assistantProfilesState.activePalId;
            return (
              <View
                key={profile.id}
                style={[
                  styles.memoryRow,
                  {
                    backgroundColor: isSelected ? palette.pillBg : palette.subSurface,
                    borderColor: isSelected ? palette.activePillBg : palette.border,
                  },
                ]}>
                <Pressable
                  onPress={() => handleSelectProfile(profile.id)}
                  style={styles.memoryMainCol}>
                  <View style={styles.memoryBadgeRow}>
                    {profile.accentColor ? (
                      <View style={[styles.profileAccentDot, { backgroundColor: profile.accentColor }]} />
                    ) : null}
                    <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
                      {profile.name}
                    </Text>
                    {profile.kind === 'roleplay' ? (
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
                    {profile.description}
                  </Text>
                </Pressable>
                <View style={styles.iconActionsRow}>
                  <Pressable
                    onPress={() => handleShareProfile(profile)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Share profile ${profile.name}`}
                    style={[
                      styles.smallPillBtn,
                      { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                    ]}>
                    <Text style={[styles.smallPillText, { color: palette.secondaryText }]}>Share profile</Text>
                  </Pressable>
                  {!profile.isBuiltIn ? (
                    <>
                      <Pressable
                        onPress={() => handleOpenEditProfile(profile)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${profile.name}`}
                        style={[
                          styles.iconActionBtn,
                          { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                        ]}>
                        <EditIcon color={palette.primaryText} size={12} />
                      </Pressable>
                      <Pressable
                        onPress={() => handleDeleteCustomProfile(profile.id)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${profile.name}`}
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
          visible={profileModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setProfileModalVisible(false)}>
          <View style={[styles.modalBackdrop, { backgroundColor: palette.backdropBg }]}>
            <View
              style={[
                styles.modalCard,
                styles.profileEditorModalCard,
                isTablet ? styles.modalCardTablet : null,
                { backgroundColor: palette.modalBg, borderColor: palette.border },
              ]}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: palette.primaryText }]}>
                  {editingProfileId ? 'Edit profile' : 'New profile'}
                </Text>
                <Pressable
                  onPress={() => setProfileModalVisible(false)}
                  style={[
                    styles.modalCloseBtn,
                    { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                  ]}>
                  <CloseIcon color={palette.primaryText} size={14} />
                </Pressable>
              </View>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.profileModalScroll}>
                <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
                  Profile type
                </Text>
                <MonochromeSegmentedPills
                  options={[
                    { key: 'assistant' as AssistantProfileType, label: 'Assistant' },
                    { key: 'roleplay' as AssistantProfileType, label: 'Role-play' },
                  ]}
                  selectedKey={profileTypeDraft}
                  onSelect={setProfileTypeDraft}
                  isDark={isDark}
                  accessibilityLabel="Profile type"
                />
                <Text style={[styles.controlLabel, styles.fieldSpacing, { color: palette.primaryText }]}>
                  Profile name
                </Text>
                <TextInput
                  value={profileNameDraft}
                  onChangeText={setProfileNameDraft}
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
                  value={profileDescriptionDraft}
                  onChangeText={setProfileDescriptionDraft}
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
                {profileTypeDraft === 'roleplay' ? (
                  <View style={styles.roleplayGroup}>
                    <TextInput
                      value={roleplayAiRoleDraft}
                      onChangeText={setRoleplayAiRoleDraft}
                      placeholder="AI Character Role"
                      placeholderTextColor={palette.secondaryText}
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                    <TextInput
                      value={roleplayUserRoleDraft}
                      onChangeText={setRoleplayUserRoleDraft}
                      placeholder="User Role"
                      placeholderTextColor={palette.secondaryText}
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                    <TextInput
                      value={roleplayWorldDraft}
                      onChangeText={setRoleplayWorldDraft}
                      placeholder="Setting / World"
                      placeholderTextColor={palette.secondaryText}
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                    <TextInput
                      value={roleplayToneDraft}
                      onChangeText={setRoleplayToneDraft}
                      placeholder="Tone & Style (e.g. Cinematic, Crisp)"
                      placeholderTextColor={palette.secondaryText}
                      style={[styles.textInput, { backgroundColor: palette.subSurface, borderColor: palette.border, color: palette.primaryText }]}
                    />
                    <TextInput
                      value={roleplayScenarioDraft}
                      onChangeText={setRoleplayScenarioDraft}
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
                    onPress={handleAutoDraftProfileWithAi}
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
                  value={assistantInstructionsDraft}
                  onChangeText={setAssistantInstructionsDraft}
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
                  value={profileGreetingDraft}
                  onChangeText={setProfileGreetingDraft}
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
                  value={conversationStartersDraft}
                  onChangeText={setConversationStartersDraft}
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
                <View style={styles.profileSwatchRow}>
                  <Pressable
                    onPress={() => setProfileAccentDraft('')}
                    style={[
                      styles.smallPillBtn,
                      {
                        backgroundColor: !profileAccentDraft ? palette.activePillBg : palette.pillBg,
                        borderColor: !profileAccentDraft ? palette.activePillBg : palette.pillBorder,
                      },
                    ]}>
                    <Text style={[styles.smallPillText, { color: !profileAccentDraft ? palette.activePillText : palette.primaryText }]}>Auto</Text>
                  </Pressable>
                  {PROFILE_ACCENT_COLORS.map((hex) => (
                    <Pressable
                      key={hex}
                      onPress={() => setProfileAccentDraft(hex)}
                      style={[
                        styles.colorCircleBtn,
                        { backgroundColor: hex, borderColor: profileAccentDraft === hex ? palette.primaryText : 'transparent' },
                      ]}
                    />
                  ))}
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.profileModelRow}>
                  <Pressable
                    onPress={() => setPreferredModelIdDraft('')}
                    style={[
                      styles.smallPillBtn,
                      {
                        backgroundColor: !preferredModelIdDraft ? palette.activePillBg : palette.pillBg,
                        borderColor: !preferredModelIdDraft ? palette.activePillBg : palette.pillBorder,
                      },
                    ]}>
                    <Text style={[styles.smallPillText, { color: !preferredModelIdDraft ? palette.activePillText : palette.primaryText }]}>Any Model</Text>
                  </Pressable>
                  {availableModels
                    .filter((m) => !m.isEmbedding && !m.isASR && !m.isOCR && (modelStatuses[m.id]?.status === 'downloaded' || modelStatuses[m.id]?.status === 'loaded' || m.id === preferredModelIdDraft))
                    .map((m) => (
                      <Pressable
                        key={m.id}
                        onPress={() => setPreferredModelIdDraft(m.id)}
                        style={[
                          styles.smallPillBtn,
                          {
                            backgroundColor: preferredModelIdDraft === m.id ? palette.activePillBg : palette.pillBg,
                            borderColor: preferredModelIdDraft === m.id ? palette.activePillBg : palette.pillBorder,
                          },
                        ]}>
                        <Text style={[styles.smallPillText, { color: preferredModelIdDraft === m.id ? palette.activePillText : palette.primaryText }]}>{m.name}</Text>
                      </Pressable>
                    ))}
                </ScrollView>
              </ScrollView>
              <View style={styles.modalButtonsRow}>
                <Pressable
                  onPress={() => setProfileModalVisible(false)}
                  style={[
                    styles.modalActionBtn,
                    { backgroundColor: palette.pillBg, borderColor: palette.pillBorder },
                  ]}>
                  <Text style={[styles.modalActionText, { color: palette.primaryText }]}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={handleCreateProfile}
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
  profileActionsBar: {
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
  profileAccentDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  profileEditorModalCard: {
    maxHeight: '88%',
  },
  profileModalScroll: {
    gap: 8,
    paddingBottom: 6,
  },
  roleplayGroup: {
    gap: 6,
  },
  profileSwatchRow: {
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
  profileModelRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 4,
  },
});
