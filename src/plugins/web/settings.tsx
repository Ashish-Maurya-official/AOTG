import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, NativeEventEmitter, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import NativeAgentTools from '../../native/turbo_modules/AgentTools/NativeAgentTools';

interface SavedSourceItem {
  url: string;
  title: string;
  fetchedAt: string;
}

function formatSavedTime(iso: string): string {
  try {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return parsed.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

const SavedSourceRow = memo(({
  item,
  onDelete,
  rowStyle,
  titleStyle,
  metaStyle,
  removeStyle,
}: {
  item: SavedSourceItem;
  onDelete: (item: SavedSourceItem) => void;
  rowStyle: object;
  titleStyle: object;
  metaStyle: object;
  removeStyle: object;
}) => {
  const handlePress = useCallback(() => onDelete(item), [item, onDelete]);
  const host = item.url.replace(/^https?:\/\/([^/]+).*$/i, '$1');
  return (
    <View style={rowStyle}>
      <View style={styles.sourceMetaCol}>
        <Text style={titleStyle} numberOfLines={1}>{item.title || host}</Text>
        <Text style={metaStyle} numberOfLines={1}>{host} · {formatSavedTime(item.fetchedAt)}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Delete saved source ${item.title || item.url}`}
        onPress={handlePress}
        hitSlop={8}
        style={styles.removeBtn}>
        <Text style={removeStyle}>Remove</Text>
      </Pressable>
    </View>
  );
});

const WebSettings = memo(() => {
  const { colors } = useTheme();
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceStatus, setSourceStatus] = useState('');
  const [savedSources, setSavedSources] = useState<SavedSourceItem[]>([]);
  const textStyle = useMemo(() => [styles.text, { color: colors.secondaryText }], [colors.secondaryText]);
  const titleStyle = useMemo(() => [styles.sourceTitle, { color: colors.text }], [colors.text]);
  const metaStyle = useMemo(() => [styles.sourceMeta, { color: colors.secondaryText }], [colors.secondaryText]);
  const removeStyle = useMemo(() => [styles.removeText, { color: colors.error }], [colors.error]);
  const sourceRowStyle = useMemo(
    () => [styles.sourceRow, { borderColor: colors.border, backgroundColor: colors.background }],
    [colors.border, colors.background]
  );
  const inputStyle = useMemo(() => [styles.input, { color: colors.text, borderColor: colors.border }], [colors.text, colors.border]);
  const buttonStyle = useMemo(() => [styles.button, { backgroundColor: colors.primary }], [colors.primary]);

  const refreshSavedState = useCallback(async () => {
    if (!NativeAgentTools) {
      setSourceStatus('Unavailable');
      setSavedSources([]);
      return;
    }
    try {
      const [status, rawList] = await Promise.all([
        NativeAgentTools.sourceStatus(),
        NativeAgentTools.listSources(),
      ]);
      setSourceStatus(status || 'No saved sources');
      try {
        const parsed = JSON.parse(rawList);
        setSavedSources(Array.isArray(parsed) ? parsed : []);
      } catch {
        setSavedSources([]);
      }
    } catch {
      setSourceStatus('Could not read save status');
    }
  }, []);

  useEffect(() => {
    refreshSavedState();
    if (Platform.OS !== 'android' || !NativeAgentTools) return undefined;
    const emitter = new NativeEventEmitter(NativeAgentTools);
    const sub = emitter.addListener('onSavedSourceStatus', (payload: unknown) => {
      const next = typeof payload === 'string'
        ? payload
        : payload && typeof payload === 'object' && 'status' in payload && typeof payload.status === 'string'
          ? payload.status
          : undefined;
      if (next) setSourceStatus(next);
      refreshSavedState();
    });
    return () => {
      sub.remove();
    };
  }, [refreshSavedState]);

  const queueSource = useCallback(async () => {
    try {
      if (!NativeAgentTools) return;
      const status = await NativeAgentTools.saveSource(sourceUrl.trim());
      setSourceStatus(status);
      setSourceUrl('');
      await refreshSavedState();
    } catch {
      setSourceStatus('Could not queue. Check the HTTPS URL and any pending save.');
    }
  }, [refreshSavedState, sourceUrl]);

  const removeSource = useCallback(async (url: string) => {
    try {
      if (!NativeAgentTools) return;
      await NativeAgentTools.deleteSource(url);
      await refreshSavedState();
    } catch {
      setSourceStatus('Could not remove saved source');
    }
  }, [refreshSavedState]);

  const confirmRemoveSource = useCallback((item: SavedSourceItem) => {
    Alert.alert('Remove saved source?', item.title || item.url, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => removeSource(item.url) },
    ]);
  }, [removeSource]);

  const clear = useCallback(async () => {
    try {
      await NativeAgentTools?.clearSources();
      setSourceStatus('Saved sources cleared');
      setSavedSources([]);
    } catch {
      setSourceStatus('Could not clear saved sources');
    }
  }, []);

  const confirmClear = useCallback(() => Alert.alert('Clear saved sources?', 'This deletes all saved passages and cancels any queued save.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: clear },
  ]), [clear]);

  return (
    <View style={styles.container}>
      <Text style={textStyle}>Web search reads public search-result pages without an API. Websites may block automated requests. You can also give the assistant a direct HTTPS page to read.</Text>
      <Text style={textStyle}>Save a public page for later questions. Android fetches it when connected. Your phone keeps up to 32 sources.</Text>
      <TextInput
        accessibilityLabel="Website to save"
        value={sourceUrl}
        onChangeText={setSourceUrl}
        placeholder="https://example.org/article"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        maxLength={2048}
        style={inputStyle}
      />
      <Pressable accessibilityRole="button" disabled={!sourceUrl.trim()} onPress={queueSource} style={buttonStyle}>
        <Text style={styles.buttonText}>Save page in background</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={refreshSavedState}><Text style={textStyle}>Refresh saved sources ({savedSources.length}/32)</Text></Pressable>
      {sourceStatus ? <Text accessibilityLiveRegion="polite" style={textStyle}>{sourceStatus}</Text> : null}
      {savedSources.length > 0 ? (
        <View style={styles.sourceList}>
          {savedSources.map(item => (
            <SavedSourceRow
              key={item.url}
              item={item}
              onDelete={confirmRemoveSource}
              rowStyle={sourceRowStyle}
              titleStyle={titleStyle}
              metaStyle={metaStyle}
              removeStyle={removeStyle}
            />
          ))}
        </View>
      ) : null}
      <Pressable accessibilityRole="button" onPress={confirmClear}><Text style={textStyle}>Clear saved sources</Text></Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  container: { gap: 10 },
  text: { fontSize: 13, lineHeight: 19 },
  input: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 14 },
  button: { padding: 12, borderRadius: 10, alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontWeight: '600' },
  sourceList: { gap: 6 },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  sourceMetaCol: { flex: 1, gap: 2 },
  sourceTitle: { fontSize: 13, fontWeight: '600' },
  sourceMeta: { fontSize: 11 },
  removeBtn: { paddingHorizontal: 6, paddingVertical: 4 },
  removeText: { fontSize: 12, fontWeight: '600' },
});
export default WebSettings;
