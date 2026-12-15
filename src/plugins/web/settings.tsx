import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { NativeEventEmitter, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { notifyAlert } from '../../services/appNotificationService';
import NativeAgentTools from '../../native/turbo_modules/AgentTools/NativeAgentTools';
import {
  loadWebSearchSettings,
  saveWebSearchSettings,
  type ByokSearchProvider,
  type WebSearchSettingsState,
} from './webProviders';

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
  const { mode } = useTheme();
  const isDark = mode === 'dark';
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceStatus, setSourceStatus] = useState('');
  const [savedSources, setSavedSources] = useState<SavedSourceItem[]>([]);
  const [webSettings, setWebSettings] = useState<WebSearchSettingsState>({
    deepResearchEnabled: false,
    byokProvider: 'none',
    byokApiKey: '',
    jinaReaderEnabled: false,
  });

  useEffect(() => {
    loadWebSearchSettings().then(setWebSettings).catch(() => {});
  }, []);

  const updateWebSettings = useCallback((patch: Partial<WebSearchSettingsState>) => {
    saveWebSearchSettings(patch).then(setWebSettings).catch(() => {});
  }, []);
  const textStyle = useMemo(
    () => [styles.text, { color: isDark ? '#A1A1AA' : '#52525B' }],
    [isDark]
  );
  const titleStyle = useMemo(
    () => [styles.sourceTitle, { color: isDark ? '#FFFFFF' : '#09090B' }],
    [isDark]
  );
  const metaStyle = useMemo(
    () => [styles.sourceMeta, { color: isDark ? '#A1A1AA' : '#52525B' }],
    [isDark]
  );
  const removeStyle = useMemo(
    () => [styles.removeText, { color: isDark ? '#E4E4E7' : '#27272A' }],
    [isDark]
  );
  const sourceRowStyle = useMemo(
    () => [
      styles.sourceRow,
      {
        borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(0, 0, 0, 0.09)',
        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.035)',
      },
    ],
    [isDark]
  );
  const inputStyle = useMemo(
    () => [
      styles.input,
      {
        color: isDark ? '#FFFFFF' : '#09090B',
        borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.12)',
        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.03)',
      },
    ],
    [isDark]
  );
  const buttonStyle = useMemo(
    () => [
      styles.button,
      {
        backgroundColor: isDark ? '#FFFFFF' : '#111111',
      },
    ],
    [isDark]
  );
  const buttonTextStyle = useMemo(
    () => [styles.buttonText, { color: isDark ? '#090A0D' : '#FFFFFF' }],
    [isDark]
  );
  const secondaryActionRowStyle = useMemo(
    () => [
      styles.secondaryActionBtn,
      {
        borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.1)',
        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.03)',
      },
    ],
    [isDark]
  );
  const secondaryActionTextStyle = useMemo(
    () => [styles.secondaryActionText, { color: isDark ? '#D4D4D8' : '#27272A' }],
    [isDark]
  );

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
    notifyAlert('Remove saved source?', item.title || item.url, [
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

  const confirmClear = useCallback(() => notifyAlert('Clear saved sources?', 'This deletes all saved passages and cancels any queued save.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: clear },
  ]), [clear]);

  return (
    <View style={styles.container}>
      <View style={styles.providerSection}>
        <Text style={[titleStyle, { marginBottom: 4 }]}>Search Mode & Optional Providers</Text>
        <View style={styles.toggleRow}>
          <View style={styles.sourceMetaCol}>
            <Text style={titleStyle}>Deep Research by default</Text>
            <Text style={metaStyle}>Off: fast 5-site search (~2-5s). On: multi-query 100-site crawl.</Text>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: webSettings.deepResearchEnabled }}
            accessibilityLabel="Deep Research by default"
            onPress={() => updateWebSettings({ deepResearchEnabled: !webSettings.deepResearchEnabled })}
            style={[
              secondaryActionRowStyle,
              webSettings.deepResearchEnabled && { borderColor: isDark ? '#FFFFFF' : '#111111' },
            ]}>
            <Text style={[secondaryActionTextStyle, webSettings.deepResearchEnabled && { fontWeight: '800' }]}>
              {webSettings.deepResearchEnabled ? 'On' : 'Off'}
            </Text>
          </Pressable>
        </View>
        <View style={styles.toggleRow}>
          <View style={styles.sourceMetaCol}>
            <Text style={titleStyle}>r.jina.ai Clean Reader fallback</Text>
            <Text style={metaStyle}>Fallback markdown extraction if a page blocks direct scraping.</Text>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: webSettings.jinaReaderEnabled }}
            accessibilityLabel="r.jina.ai Clean Reader fallback"
            onPress={() => updateWebSettings({ jinaReaderEnabled: !webSettings.jinaReaderEnabled })}
            style={[
              secondaryActionRowStyle,
              webSettings.jinaReaderEnabled && { borderColor: isDark ? '#FFFFFF' : '#111111' },
            ]}>
            <Text style={[secondaryActionTextStyle, webSettings.jinaReaderEnabled && { fontWeight: '800' }]}>
              {webSettings.jinaReaderEnabled ? 'On' : 'Off'}
            </Text>
          </Pressable>
        </View>
        <Text style={metaStyle}>Optional BYOK Search API (local key, used only for web search):</Text>
        <View style={styles.actionLinksRow}>
          {(['none', 'tavily', 'brave', 'exa'] as ByokSearchProvider[]).map(provider => {
            const active = webSettings.byokProvider === provider;
            return (
              <Pressable
                key={provider}
                accessibilityRole="button"
                onPress={() => updateWebSettings({ byokProvider: provider })}
                style={[
                  secondaryActionRowStyle,
                  active && { borderColor: isDark ? '#FFFFFF' : '#111111' },
                ]}>
                <Text style={[secondaryActionTextStyle, active && { fontWeight: '800' }]}>
                  {provider === 'none' ? 'Built-in' : provider.toUpperCase()}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {webSettings.byokProvider !== 'none' ? (
          <TextInput
            accessibilityLabel={`${webSettings.byokProvider} API key`}
            value={webSettings.byokApiKey}
            onChangeText={text => updateWebSettings({ byokApiKey: text })}
            placeholder={`Enter ${webSettings.byokProvider.toUpperCase()} API key`}
            placeholderTextColor={isDark ? '#71717A' : '#9CA3AF'}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            style={inputStyle}
          />
        ) : null}
      </View>

      <Text style={textStyle}>Web search reads public search-result pages without an API. Websites may block automated requests. You can also give the assistant a direct HTTPS page to read.</Text>
      <Text style={textStyle}>Save a public page for later questions. Android fetches it when connected. Your phone keeps up to 32 sources.</Text>
      <TextInput
        accessibilityLabel="Website to save"
        value={sourceUrl}
        onChangeText={setSourceUrl}
        placeholder="https://example.org/article"
        placeholderTextColor={isDark ? '#71717A' : '#9CA3AF'}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        maxLength={2048}
        style={inputStyle}
      />
      <Pressable accessibilityRole="button" disabled={!sourceUrl.trim()} onPress={queueSource} style={buttonStyle}>
        <Text style={buttonTextStyle}>Save page in background</Text>
      </Pressable>
      <View style={styles.actionLinksRow}>
        <Pressable accessibilityRole="button" onPress={refreshSavedState} style={secondaryActionRowStyle}>
          <Text style={secondaryActionTextStyle}>Refresh saved sources ({savedSources.length}/32)</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={confirmClear} style={secondaryActionRowStyle}>
          <Text style={secondaryActionTextStyle}>Clear saved sources</Text>
        </Pressable>
      </View>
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
    </View>
  );
});

const styles = StyleSheet.create({
  container: { gap: 10 },
  providerSection: { gap: 8, paddingBottom: 6 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  text: { fontSize: 12, lineHeight: 18 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13 },
  button: { paddingVertical: 11, paddingHorizontal: 14, borderRadius: 999, alignItems: 'center' },
  buttonText: { fontSize: 12, fontWeight: '700' },
  actionLinksRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  secondaryActionBtn: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  secondaryActionText: { fontSize: 11, fontWeight: '600' },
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
