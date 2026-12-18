import React, { memo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { CloseIcon } from './SharedIcons';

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
  const { mode: themeMode } = useTheme();
  const isDark = themeMode === 'dark';
  const insets = useSafeAreaInsets();
  const [stepIdx, setStepIdx] = useState(0);

  if (!visible) return null;

  const dialogBg = isDark ? 'rgba(18, 19, 23, 0.96)' : 'rgba(255, 255, 255, 0.96)';
  const subBg = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)';
  const borderColor = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.11)';
  const primaryInk = isDark ? '#FFFFFF' : '#09090B';
  const secondaryInk = isDark ? '#A1A1AA' : '#52525B';
  const solidBg = isDark ? '#FFFFFF' : '#090A0D';
  const solidInk = isDark ? '#090A0D' : '#FFFFFF';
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
    <Modal visible transparent animationType="fade" onRequestClose={() => finishAndRun()}>
      <View style={[styles.backdrop, { backgroundColor: isDark ? 'rgba(0,0,0,0.68)' : 'rgba(9,10,13,0.40)' }]}>
        <View
          testID="onboarding-card"
          style={[
            styles.card,
            {
              backgroundColor: dialogBg,
              borderColor,
              marginBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View style={styles.headerRow}>
            <Text style={[styles.stepBadge, { color: secondaryInk }]}>{step.badge}</Text>
            <Pressable
              testID="onboarding-skip-btn"
              onPress={() => finishAndRun()}
              hitSlop={8}
              style={[styles.closeBtn, { borderColor, backgroundColor: subBg }]}
            >
              <CloseIcon color={primaryInk} size={14} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <Text style={[styles.title, { color: primaryInk }]}>{step.title}</Text>
            <Text style={[styles.body, { color: secondaryInk }]}>{step.body}</Text>

            <View style={styles.bullets}>
              {step.highlights.map((line) => (
                <View
                  key={line}
                  style={[styles.bulletCard, { borderColor, backgroundColor: subBg }]}
                >
                  <Text style={[styles.bulletText, { color: primaryInk }]}>{line}</Text>
                </View>
              ))}
            </View>

            {stepIdx === 1 ? (
              <View style={styles.shortcutsRow}>
                <Pressable
                  testID="onboarding-open-models-btn"
                  onPress={() => finishAndRun(onOpenModels)}
                  style={[styles.shortcutBtn, { borderColor, backgroundColor: subBg }]}
                >
                  <Text style={[styles.shortcutText, { color: primaryInk }]}>Choose a model</Text>
                </Pressable>
                <Pressable
                  testID="onboarding-open-hf-btn"
                  onPress={() => finishAndRun(onOpenHfHub)}
                  style={[styles.shortcutBtn, { borderColor, backgroundColor: subBg }]}
                >
                  <Text style={[styles.shortcutText, { color: primaryInk }]}>Hugging Face</Text>
                </Pressable>
                <Pressable
                  testID="onboarding-open-pals-btn"
                  onPress={() => finishAndRun(onOpenPals)}
                  style={[styles.shortcutBtn, { borderColor, backgroundColor: subBg }]}
                >
                  <Text style={[styles.shortcutText, { color: primaryInk }]}>Manage profiles</Text>
                </Pressable>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footerRow}>
            {stepIdx > 0 ? (
              <Pressable
                onPress={() => setStepIdx((s) => Math.max(0, s - 1))}
                style={[styles.secondaryBtn, { borderColor, backgroundColor: subBg }]}
              >
                <Text style={[styles.secondaryText, { color: primaryInk }]}>Back</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={() => finishAndRun()}
                style={[styles.secondaryBtn, { borderColor, backgroundColor: subBg }]}
              >
                <Text style={[styles.secondaryText, { color: secondaryInk }]}>Skip</Text>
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
              style={[styles.primaryBtn, { backgroundColor: solidBg }]}
            >
              <Text style={[styles.primaryText, { color: solidInk }]}>
                {isLast ? 'Choose Starter Model' : 'Next'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '84%',
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    gap: 14,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepBadge: { fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flexGrow: 0 },
  scrollContent: { gap: 12 },
  title: { fontSize: 20, fontWeight: '800' },
  body: { fontSize: 13.5, lineHeight: 20 },
  bullets: { gap: 8 },
  bulletCard: { borderRadius: 12, borderWidth: 1, padding: 11 },
  bulletText: { fontSize: 12.5, lineHeight: 18 },
  shortcutsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  shortcutBtn: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  shortcutText: { fontSize: 12, fontWeight: '700' },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  secondaryBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  secondaryText: { fontSize: 13.5, fontWeight: '700' },
  primaryBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  primaryText: { fontSize: 13.5, fontWeight: '700' },
});

export default memo(WelcomeOnboardingModal);
