import React, { memo, useCallback, useRef, useState } from 'react';
import {
  Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import {
  MAX_REPORT_LENGTH, reasons, sendResponseReport, type ReportReason,
} from '../services/responseReports';

const Reason = memo(({ name, active, select }: {
  name: ReportReason;
  active: boolean;
  select: (value: ReportReason) => void;
}) => {
  const choose = useCallback(() => select(name), [name, select]);
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: active }}
      style={[styles.option, active && styles.selected]} onPress={choose}>
      <Text style={active ? styles.selectedLabel : styles.label}>{name}</Text>
    </Pressable>
  );
});

const ReportResponse = memo(({ text }: { text: string }) => {
  const { mode } = useTheme();
  const [visible, setVisible] = useState(false);
  const [excerpt, setExcerpt] = useState('');
  const [reason, setReason] = useState<ReportReason>('Unsafe');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const open = useCallback(() => {
    setExcerpt(text.slice(0, MAX_REPORT_LENGTH).replace(/[\uD800-\uDBFF]$/, ''));
    setReason('Unsafe');
    setVisible(true);
  }, [text]);
  const close = useCallback(() => {
    if (sending.current) return;
    setVisible(false);
    setExcerpt('');
  }, []);
  const submit = useCallback(async () => {
    if (sending.current || !excerpt.trim()) return;
    sending.current = true;
    setBusy(true);
    try {
      const id = await sendResponseReport(reason, excerpt);
      setVisible(false);
      setExcerpt('');
      Alert.alert('Report received', 'Keep this reference for deletion requests.\n' + id);
    } catch (error) {
      Alert.alert('Report unavailable', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }, [reason, excerpt]);

  if (!text.trim()) return null;
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="Report response" hitSlop={5} onPress={open}>
        <Text style={mode === 'dark' ? styles.darkLink : styles.link}>Report</Text>
      </Pressable>
      {visible && (
        <Modal visible transparent animationType="fade" onRequestClose={close}>
          <View style={styles.backdrop}>
            <View style={styles.panel}>
              <ScrollView keyboardShouldPersistTaps="handled">
                <Text style={styles.title}>Report response</Text>
                <Text style={styles.body}>Only the reason and excerpt below go to AOTG for safety review. Remove personal details before sending. Reports are kept for up to 90 days.</Text>
                <View style={styles.row} pointerEvents={busy ? 'none' : 'auto'}>
                  {reasons.map(name => <Reason key={name} name={name} active={reason === name} select={setReason} />)}
                </View>
                <Text style={styles.label}>Response excerpt · {excerpt.length}/{MAX_REPORT_LENGTH}</Text>
                <TextInput accessibilityLabel="Response excerpt" style={styles.input}
                  value={excerpt} onChangeText={setExcerpt} multiline editable={!busy}
                  maxLength={MAX_REPORT_LENGTH} textAlignVertical="top" />
                <View style={styles.row}>
                  <Pressable accessibilityRole="button" disabled={busy} onPress={close} style={styles.option}>
                    <Text style={styles.label}>Cancel</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" disabled={busy || !excerpt.trim()}
                    onPress={submit} style={[styles.option, styles.selected]}>
                    <Text style={styles.selectedLabel}>{busy ? 'Sending…' : 'Send report'}</Text>
                  </Pressable>
                </View>
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </>
  );
});

const styles = StyleSheet.create({
  link: { color: '#475569', fontSize: 13, paddingVertical: 8 },
  darkLink: { color: '#CBD5E1', fontSize: 13, paddingVertical: 8 },
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: '#0008' },
  panel: { width: '100%', maxWidth: 480, maxHeight: '85%', backgroundColor: 'white', borderRadius: 20, padding: 20 },
  title: { fontSize: 20, fontWeight: '700', color: '#0F172A', marginBottom: 8 },
  body: { color: '#475569', lineHeight: 20 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 14 },
  option: { paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12, backgroundColor: '#E2E8F0' },
  selected: { backgroundColor: '#0F5255' },
  label: { color: '#1E293B', fontWeight: '500' },
  selectedLabel: { color: 'white', fontWeight: '600' },
  input: { marginTop: 8, padding: 12, height: 140, color: '#0F172A', backgroundColor: '#F1F5F9', borderRadius: 12 },
});

export default ReportResponse;
