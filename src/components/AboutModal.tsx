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
import { brand } from '../branding/brandConfig';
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
  const { mode } = useTheme();
  const isDark = mode === 'dark';
  if (!visible) return null;

  const dialogBg = isDark ? 'rgba(18, 19, 23, 0.96)' : 'rgba(255, 255, 255, 0.96)';
  const subBg = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)';
  const borderColor = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.11)';
  const primaryInk = isDark ? '#FFFFFF' : '#09090B';
  const secondaryInk = isDark ? '#A1A1AA' : '#52525B';
  const solidBg = isDark ? '#FFFFFF' : '#090A0D';
  const solidInk = isDark ? '#090A0D' : '#FFFFFF';

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: isDark ? 'rgba(0,0,0,0.68)' : 'rgba(9,10,13,0.40)' }]}>
        <View
          testID="about-modal-card"
          style={[styles.card, { backgroundColor: dialogBg, borderColor }]}
        >
          <View style={styles.header}>
            <View style={styles.titleCol}>
              <Text style={[styles.title, { color: primaryInk }]}>About {brand.name}</Text>
              <Text style={[styles.sub, { color: secondaryInk }]}>
                Version 1.0 (build 1)
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityLabel="Close About"
              style={[styles.closeBtn, { borderColor, backgroundColor: subBg }]}
            >
              <CloseIcon color={primaryInk} size={14} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <View style={[styles.block, { borderColor, backgroundColor: subBg }]}>
              <Text style={[styles.blockTitle, { color: primaryInk }]}>On-device technology</Text>
              <Text style={[styles.blockBody, { color: secondaryInk }]}>
                On-device models: Google LiteRT-LM (NPU, GPU and CPU){'\n'}
                Voice and audio: Oboe full-duplex engine, WebRTC AEC3, Silero VAD, Sherpa-ONNX and Phonon TTS{'\n'}
                Credentials: Android Keystore storage for server keys, Hugging Face tokens, local access tokens and web search API keys when available
              </Text>
            </View>

            <View style={[styles.block, { borderColor, backgroundColor: subBg }]}>
              <Text style={[styles.blockTitle, { color: primaryInk }]}>Open-source licenses</Text>
              <Text style={[styles.blockBody, { color: secondaryInk }]}>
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
            style={[styles.primaryBtn, { backgroundColor: solidBg }]}
          >
            <Text style={[styles.primaryBtnText, { color: solidInk }]}>View welcome guide</Text>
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
  titleCol: { flex: 1, minWidth: 0 },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 18, fontWeight: '800' },
  sub: { fontSize: 12, marginTop: 2 },
  scroll: { flexGrow: 0 },
  scrollContent: { gap: 10 },
  block: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 4 },
  blockTitle: { fontSize: 13, fontWeight: '700' },
  blockBody: { fontSize: 12, lineHeight: 18 },
  primaryBtn: { borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  primaryBtnText: { fontSize: 13.5, fontWeight: '700' },
});

export default memo(AboutModal);
