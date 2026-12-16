import React, { memo } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { CloseIcon } from './SharedIcons';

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
  const { colors } = useTheme();
  if (!visible) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          testID="about-modal-card"
          style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <View style={styles.header}>
            <View style={styles.titleCol}>
              <Text style={[styles.title, { color: colors.text }]}>About AOTG</Text>
              <Text style={[styles.sub, { color: colors.secondaryText }]}>
                Version 1.0 (Build 1) · Local-First AI Assistant
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close About">
              <CloseIcon color={colors.secondaryText} size={16} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <View style={[styles.block, { borderColor: colors.border }]}>
              <Text style={[styles.blockTitle, { color: colors.text }]}>On-Device Stack</Text>
              <Text style={[styles.blockBody, { color: colors.secondaryText }]}>
                Primary Inference: Google LiteRT-LM 0.20.0 (NPU / GPU / CPU){'\n'}
                Voice &amp; Audio: Oboe Duplex Engine, WebRTC AEC3, Silero VAD, Sherpa-ONNX &amp; Phonon TTS{'\n'}
                Privacy: Encrypted Keystore tokens, Incognito mode, backup exclusion enabled
              </Text>
            </View>

            <View style={[styles.block, { borderColor: colors.border }]}>
              <Text style={[styles.blockTitle, { color: colors.text }]}>Open-Source Notices</Text>
              <Text style={[styles.blockBody, { color: colors.secondaryText }]}>
                Built with React Native, React Navigation/Redux Toolkit, Google LiteRT-LM,
                MediaPipe/CameraX, Sherpa-ONNX, and Silero VAD under their respective open-source licenses.
              </Text>
            </View>
          </ScrollView>

          <Pressable
            testID="about-replay-onboarding-btn"
            onPress={() => {
              onClose();
              onReplayOnboarding();
            }}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.primaryBtnText}>Replay Welcome Guide</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    maxHeight: '82%',
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  titleCol: { flex: 1 },
  title: { fontSize: 18, fontWeight: '800' },
  sub: { fontSize: 12, marginTop: 2 },
  scroll: { flexGrow: 0 },
  scrollContent: { gap: 10 },
  block: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 4 },
  blockTitle: { fontSize: 13, fontWeight: '700' },
  blockBody: { fontSize: 12, lineHeight: 18 },
  primaryBtn: { borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700' },
});

export default memo(AboutModal);
