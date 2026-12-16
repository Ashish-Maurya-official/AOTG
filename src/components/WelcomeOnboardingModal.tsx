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

const GUIDE_STEPS: GuideStep[] = [
  {
    title: 'Private On-Device Intelligence',
    badge: 'STEP 1 OF 3 · LOCAL CORE',
    body: 'AOTG runs local LLMs directly on your device via Google LiteRT-LM 0.20.0 across NPU, GPU, and CPU backends.',
    highlights: [
      'Your conversations, attachments, and personal memories stay on device.',
      'Use Incognito Chats for ephemeral zero-storage sessions.',
      'Pre-download RAM fit checks keep large models from crashing low-memory devices.',
    ],
  },
  {
    title: 'Pick a Model & Starter Persona',
    badge: 'STEP 2 OF 3 · MODELS & PALS',
    body: 'Download vetted LiteRT models from Models or search community LiteRT-LM repositories on Hugging Face.',
    highlights: [
      'Switch Pals (Assistant, Coder, Roleplay, custom JSON) and tune samplers right inside Chat.',
      'Compare throughput and TTFT across models/backends in the Benchmark Suite.',
      'Retry any assistant reply with another downloaded model in one tap.',
    ],
  },
  {
    title: 'Multimodal, Voice & Optional Tools',
    badge: 'STEP 3 OF 3 · HANDS-FREE',
    body: 'Ask questions about photos, documents, live camera frames, or speak naturally with full-duplex Live Talk.',
    highlights: [
      'Tap the composer Mic to dictate into chat, or the wave icon for hands-free Live Talk.',
      'Use Live Vision in the + menu with vision models for continuous camera analysis.',
      'Optional web tools (Tavily, Brave, Exa, DuckDuckGo) stay gated behind your consent.',
    ],
  },
];

const WelcomeOnboardingModal: React.FC<WelcomeOnboardingModalProps> = ({
  visible,
  onClose,
  onOpenModels,
  onOpenHfHub,
  onOpenPals,
}) => {
  const { colors, mode: themeMode } = useTheme();
  const isDark = themeMode === 'dark';
  const insets = useSafeAreaInsets();
  const [stepIdx, setStepIdx] = useState(0);

  if (!visible) return null;

  const step = GUIDE_STEPS[stepIdx] || GUIDE_STEPS[0];
  const isLast = stepIdx >= GUIDE_STEPS.length - 1;

  const finishAndRun = (cb?: () => void) => {
    saveOnboardingCompleted(true).catch(() => {});
    setStepIdx(0);
    onClose();
    cb?.();
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => finishAndRun()}>
      <View style={styles.backdrop}>
        <View
          testID="onboarding-card"
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              marginBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View style={styles.headerRow}>
            <Text style={[styles.stepBadge, { color: colors.primary }]}>{step.badge}</Text>
            <Pressable
              testID="onboarding-skip-btn"
              onPress={() => finishAndRun()}
              hitSlop={8}
              style={styles.closeBtn}
            >
              <CloseIcon color={colors.secondaryText} size={15} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <Text style={[styles.title, { color: colors.text }]}>{step.title}</Text>
            <Text style={[styles.body, { color: colors.secondaryText }]}>{step.body}</Text>

            <View style={styles.bullets}>
              {step.highlights.map((line) => (
                <View
                  key={line}
                  style={[
                    styles.bulletCard,
                    {
                      borderColor: colors.border,
                      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(17,24,39,0.03)',
                    },
                  ]}
                >
                  <Text style={[styles.bulletText, { color: colors.text }]}>{line}</Text>
                </View>
              ))}
            </View>

            {stepIdx === 1 ? (
              <View style={styles.shortcutsRow}>
                <Pressable
                  testID="onboarding-open-models-btn"
                  onPress={() => finishAndRun(onOpenModels)}
                  style={[styles.shortcutBtn, { borderColor: colors.border }]}
                >
                  <Text style={[styles.shortcutText, { color: colors.text }]}>Browse Starter Models</Text>
                </Pressable>
                <Pressable
                  testID="onboarding-open-hf-btn"
                  onPress={() => finishAndRun(onOpenHfHub)}
                  style={[styles.shortcutBtn, { borderColor: colors.border }]}
                >
                  <Text style={[styles.shortcutText, { color: colors.text }]}>HF Hub</Text>
                </Pressable>
                <Pressable
                  testID="onboarding-open-pals-btn"
                  onPress={() => finishAndRun(onOpenPals)}
                  style={[styles.shortcutBtn, { borderColor: colors.border }]}
                >
                  <Text style={[styles.shortcutText, { color: colors.text }]}>Customize Pals</Text>
                </Pressable>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footerRow}>
            {stepIdx > 0 ? (
              <Pressable
                onPress={() => setStepIdx((s) => Math.max(0, s - 1))}
                style={[styles.secondaryBtn, { borderColor: colors.border }]}
              >
                <Text style={[styles.secondaryText, { color: colors.text }]}>Back</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={() => finishAndRun()}
                style={[styles.secondaryBtn, { borderColor: colors.border }]}
              >
                <Text style={[styles.secondaryText, { color: colors.secondaryText }]}>Skip</Text>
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
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={styles.primaryText}>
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
  closeBtn: { padding: 4 },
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
  primaryText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700' },
});

export default memo(WelcomeOnboardingModal);
