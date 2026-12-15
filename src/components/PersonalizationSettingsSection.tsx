import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../store/store';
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
  deleteCustomPal,
  getAllPals,
  selectPal,
  upsertCustomPal,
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
    const allPals = useMemo(() => getAllPals(palState.customPals), [palState.customPals]);
    const [palModalVisible, setPalModalVisible] = useState(false);
    const [palNameDraft, setPalNameDraft] = useState('');
    const [palPromptDraft, setPalPromptDraft] = useState('');
    const [palDescDraft, setPalDescDraft] = useState('');

    const handleSelectPal = useCallback(
      (id: string) => {
        dispatch(selectPal(id));
      },
      [dispatch],
    );

    const handleCreatePal = useCallback(() => {
      const cleanName = palNameDraft.trim();
      const cleanPrompt = palPromptDraft.trim();
      if (!cleanName || !cleanPrompt) {
        notifyAlert('Missing Details', 'Provide a persona name and system instruction.');
        return;
      }
      dispatch(
        upsertCustomPal({
          name: cleanName,
          description: palDescDraft.trim() || 'Custom persona',
          systemPrompt: cleanPrompt,
        }),
      );
      setPalNameDraft('');
      setPalDescDraft('');
      setPalPromptDraft('');
      setPalModalVisible(false);
    }, [dispatch, palDescDraft, palNameDraft, palPromptDraft]);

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

        {/* Name & About You */}
        <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
          Your Name
        </Text>
        <TextInput
          testID="personalization-name-input"
          value={nameDraft}
          onChangeText={setNameDraft}
          onEndEditing={commitProfileDrafts}
          placeholder="How should AOTG address you?"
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

        {/* Personas / Pals */}
        <View style={styles.memoriesHeader}>
          <View style={styles.toggleTextCol}>
            <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
              Personas &amp; Pals
            </Text>
            <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
              Switch behavioral presets or author custom on-device personas
            </Text>
          </View>
          <Pressable
            onPress={() => setPalModalVisible(true)}
            accessibilityRole="button"
            accessibilityLabel="New Persona"
            style={[
              styles.addMemoryPill,
              {
                backgroundColor: palette.activePillBg,
                borderColor: palette.activePillBg,
              },
            ]}>
            <Text style={[styles.addMemoryText, { color: palette.activePillText }]}>
              + New Pal
            </Text>
          </Pressable>
        </View>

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
                    <Text style={[styles.controlLabel, { color: palette.primaryText }]}>
                      {pal.name}
                    </Text>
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
                          ACTIVE
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.controlHintNoGap, { color: palette.secondaryText }]}>
                    {pal.description}
                  </Text>
                </Pressable>
                {!pal.isBuiltIn ? (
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
                ) : null}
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
                isTablet ? styles.modalCardTablet : null,
                { backgroundColor: palette.modalBg, borderColor: palette.border },
              ]}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: palette.primaryText }]}>
                  New Custom Persona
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
              <TextInput
                value={palNameDraft}
                onChangeText={setPalNameDraft}
                placeholder="Persona name (e.g. Kotlin Reviewer)"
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
              <TextInput
                value={palDescDraft}
                onChangeText={setPalDescDraft}
                placeholder="Short description"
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
              <TextInput
                value={palPromptDraft}
                onChangeText={setPalPromptDraft}
                placeholder="System instruction..."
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
                  <Text style={[styles.modalActionText, { color: palette.activePillText }]}>Save Pal</Text>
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
  iconActionsRow: {
    flexDirection: 'row',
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
});
