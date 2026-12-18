import React, { memo, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAppTheme } from '../theme/useAppTheme';
import FrostedDialogCard from './common/FrostedDialogCard';
import SelectableChip from './common/SelectableChip';

const ONBOARDING_DONE_KEY = '@aotg/onboarding_v1_done';

export async function loadOnboardingCompleted(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(ONBOARDING_DONE_KEY)) === 'true';
  } catch {
    return false;
  }
}

export async function saveOnboardingCompleted(done: boolean = true): Promise<void> {
  try {
    await AsyncStorage.setItem(ONBOARDING_DONE_KEY, done ? 'true' : 'false');
  } catch {
    // Non-fatal
  }
}

export interface WelcomeOnboardingModalProps {
  visible: boolean;
  supportsLiveVision?: boolean;
  onClose: () => void;
  onOpenModels: () => void;
  onOpenHfHub: () => void;
  onOpenPals: () => void;
}

interface GuideStep {
  title: string;
  badge: string;
  body: string;
  highlights: string[];
}

function getGuideSteps(supportsLiveVision: boolean): GuideStep[] {
  const step3Highlights = [
    'Tap the microphone to dictate a message. Tap the waveform to start Live Talk.',
    ...(supportsLiveVision
      ? ['To ask about your surroundings, choose Live Vision from the attachment menu.']
      : []),
    'Optional web tools stay gated behind your consent.',
  ];

  return [
    {
      title: 'Chat on your device',
      badge: 'STEP 1 OF 3 · MODELS',
      body: 'Download a model to chat on this device. You can also connect to a server.',
      highlights: [
        'If you use a server or online tools, some information may leave your device.',
        'Use a temporary chat to keep it out of your history.',
        'Check the memory estimate before downloading a model.',
      ],
    },
    {
      title: 'Set up your assistant',
      badge: 'STEP 2 OF 3 · PROFILES',
      body: 'The model generates replies. The profile sets the assistant’s role and tone.',
      highlights: [
        'Choose a model to run on this device or explore Hugging Face repositories.',
        'Choose a built-in profile or create your own.',
        'You can switch profiles at any time in Settings.',
      ],
    },
    {
      title: 'Talk, share files and search the web',
      badge: 'STEP 3 OF 3 · VOICE AND TOOLS',
      body: 'Ask questions about photos, documents, or speak naturally with Live Talk.',
      highlights: step3Highlights,
    },
  ];
}

const WelcomeOnboardingModal: React.FC<WelcomeOnboardingModalProps> = ({
  visible,
  supportsLiveVision = true,
  onClose,
  onOpenModels,
  onOpenHfHub,
  onOpenPals,
}) => {
  const theme = useAppTheme();
  const [stepIdx, setStepIdx] = useState(0);

  const themed = useMemo(
    () => ({
      stepBadge: { color: theme.colors.secondaryText },
      title: { color: theme.colors.text },
      body: { color: theme.colors.secondaryText },
      bulletCard: {
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surfaceSubtle,
      },
      bulletText: { color: theme.colors.text },
      secondaryBtn: {
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surfaceSubtle,
      },
      secondaryText: { color: theme.colors.text },
      mutedSecondaryText: { color: theme.colors.secondaryText },
      primaryBtn: { backgroundColor: theme.colors.solidBg },
      primaryText: { color: theme.colors.solidInk },
    }),
    [theme.colors],
  );

  const guideSteps = getGuideSteps(supportsLiveVision);
  const step = guideSteps[stepIdx] || guideSteps[0];
  const isLast = stepIdx >= guideSteps.length - 1;

  const finishAndRun = (cb?: () => void) => {
    saveOnboardingCompleted(true).catch(() => {});
    setStepIdx(0);
    onClose();
    cb?.();
  };

  return (
    <FrostedDialogCard
      visible={visible}
      onDismiss={() => finishAndRun()}
      cardTestID="onboarding-card"
      closeButtonTestID="onboarding-skip-btn"
      closeAccessibilityLabel="Close onboarding"
      backdropDismissible={false}
      tabletMaxWidth={460}
      phoneMaxWidth={420}
      maxHeightRatio={0.84}
      headerLeftSlot={<Text style={[styles.stepBadge, themed.stepBadge]}>{step.badge}</Text>}
      cardStyle={styles.cardOverride}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <Text style={[styles.title, themed.title]}>{step.title}</Text>
        <Text style={[styles.body, themed.body]}>{step.body}</Text>

        <View style={styles.bullets}>
          {step.highlights.map((line) => (
            <View key={line} style={[styles.bulletCard, themed.bulletCard]}>
              <Text style={[styles.bulletText, themed.bulletText]}>{line}</Text>
            </View>
          ))}
        </View>

        {stepIdx === 1 ? (
          <View style={styles.shortcutsRow}>
            <SelectableChip
              testID="onboarding-open-models-btn"
              label="Choose a model"
              variant="outline"
              compact
              onPress={() => finishAndRun(onOpenModels)}
            />
            <SelectableChip
              testID="onboarding-open-hf-btn"
              label="Hugging Face"
              variant="outline"
              compact
              onPress={() => finishAndRun(onOpenHfHub)}
            />
            <SelectableChip
              testID="onboarding-open-pals-btn"
              label="Manage profiles"
              variant="outline"
              compact
              onPress={() => finishAndRun(onOpenPals)}
            />
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.footerRow}>
        {stepIdx > 0 ? (
          <Pressable
            onPress={() => setStepIdx((s) => Math.max(0, s - 1))}
            style={[styles.secondaryBtn, themed.secondaryBtn]}>
            <Text style={[styles.secondaryText, themed.secondaryText]}>Back</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={() => finishAndRun()}
            style={[styles.secondaryBtn, themed.secondaryBtn]}>
            <Text style={[styles.secondaryText, themed.mutedSecondaryText]}>Skip</Text>
          </Pressable>
        )}

        <Pressable
          testID="onboarding-next-btn"
          onPress={() => {
            if (isLast) {
              finishAndRun(onOpenModels);
            } else {
              setStepIdx((s) => s + 1);
            }
          }}
          style={[styles.primaryBtn, themed.primaryBtn]}>
          <Text style={[styles.primaryText, themed.primaryText]}>
            {isLast ? 'Choose Starter Model' : 'Next'}
          </Text>
        </Pressable>
      </View>
    </FrostedDialogCard>
  );
};

const styles = StyleSheet.create({
  cardOverride: { padding: 20, gap: 14 },
  stepBadge: { fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  scroll: { flexGrow: 0 },
  scrollContent: { gap: 12 },
  title: { fontSize: 20, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
  bullets: { gap: 8 },
  bulletCard: { borderRadius: 12, borderWidth: 1, padding: 11 },
  bulletText: { fontSize: 13, lineHeight: 18 },
  shortcutsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  secondaryBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  secondaryText: { fontSize: 14, fontWeight: '700' },
  primaryBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  primaryText: { fontSize: 14, fontWeight: '700' },
});

export default memo(WelcomeOnboardingModal);
