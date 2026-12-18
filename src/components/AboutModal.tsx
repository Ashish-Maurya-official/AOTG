import React, { memo, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../theme/useAppTheme';
import { brand } from '../branding/brandConfig';
import FrostedDialogCard from './common/FrostedDialogCard';

export interface AboutModalProps {
  visible: boolean;
  onClose: () => void;
  onReplayOnboarding: () => void;
}

const AboutModal: React.FC<AboutModalProps> = ({
  visible,
  onClose,
  onReplayOnboarding,
}) => {
  const theme = useAppTheme();

  const themed = useMemo(
    () => ({
      block: {
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surfaceSubtle,
      },
      titleText: { color: theme.colors.text },
      bodyText: { color: theme.colors.secondaryText },
      primaryBtn: { backgroundColor: theme.colors.solidBg },
      primaryBtnText: { color: theme.colors.solidInk },
    }),
    [theme.colors],
  );

  return (
    <FrostedDialogCard
      visible={visible}
      onDismiss={onClose}
      title={`About ${brand.name}`}
      subtitle="Version 1.0 (build 1)"
      cardTestID="about-modal-card"
      closeAccessibilityLabel="Close About"
      tabletMaxWidth={440}
      phoneMaxWidth={400}
      maxHeightRatio={0.82}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <View style={[styles.block, themed.block]}>
          <Text style={[styles.blockTitle, themed.titleText]}>On-device technology</Text>
          <Text style={[styles.blockBody, themed.bodyText]}>
            On-device models: Google LiteRT-LM (NPU, GPU and CPU){'\n'}
            Voice and audio: Oboe full-duplex engine, WebRTC AEC3, Silero VAD, Sherpa-ONNX and Phonon TTS{'\n'}
            Credentials: Android Keystore storage for server keys, Hugging Face tokens, local access tokens and web search API keys when available
          </Text>
        </View>

        <View style={[styles.block, themed.block]}>
          <Text style={[styles.blockTitle, themed.titleText]}>Open-source licenses</Text>
          <Text style={[styles.blockBody, themed.bodyText]}>
            Built with React Native, Redux Toolkit, Google LiteRT-LM, CameraX, ML Kit,
            Sherpa-ONNX and Silero VAD under their respective open-source licenses.
          </Text>
        </View>
      </ScrollView>

      <Pressable
        testID="about-replay-onboarding-btn"
        onPress={() => {
          onClose();
          onReplayOnboarding();
        }}
        style={[styles.primaryBtn, themed.primaryBtn]}>
        <Text style={[styles.primaryBtnText, themed.primaryBtnText]}>View welcome guide</Text>
      </Pressable>
    </FrostedDialogCard>
  );
};

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  scrollContent: { gap: 10 },
  block: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 4 },
  blockTitle: { fontSize: 13, fontWeight: '700' },
  blockBody: { fontSize: 12, lineHeight: 18 },
  primaryBtn: { borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  primaryBtnText: { fontSize: 14, fontWeight: '700' },
});

export default memo(AboutModal);
