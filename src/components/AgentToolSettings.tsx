import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { areToolsAvailable, getToolsEnabled, initializeTools, setToolsEnabled } from '../agentCore/toolRuntime';
import type { AgentPlugin } from '../agentCore/types';
import { notifyAlert } from '../services/appNotificationService';
import { useTheme } from '../theme/ThemeProvider';
import { useSelector } from 'react-redux';
import type { RootState } from '../store/store';
import { AVAILABLE_MODELS } from '../store/slices/llmSlice';

function selectLoadedModel({ llm }: RootState) {
  return AVAILABLE_MODELS.find(model => model.id === llm.loadedModelId)
    ?? llm.customModels.find(model => model.id === llm.loadedModelId);
}

export interface AgentToolSettingsProps {
  embedded?: boolean;
}

const AgentToolSettings = memo(({ embedded = false }: AgentToolSettingsProps) => {
  const { mode } = useTheme();
  const isDark = mode === 'dark';
  const loadedModel = useSelector(selectLoadedModel);
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [plugins, setPlugins] = useState<AgentPlugin[]>([]);
  const containerStyle = useMemo(
    () =>
      embedded
        ? styles.embeddedContainer
        : [
            styles.container,
            {
              backgroundColor: isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(255, 255, 255, 0.85)',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.09)',
            },
          ],
    [embedded, isDark],
  );
  const titleStyle = useMemo(
    () => [styles.title, { color: isDark ? '#FFFFFF' : '#09090B' }],
    [isDark],
  );
  const descriptionStyle = useMemo(
    () => [styles.description, { color: isDark ? '#A1A1AA' : '#52525B' }],
    [isDark],
  );
  const switchTrackColor = useMemo(
    () => ({
      false: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.09)',
      true: isDark ? 'rgba(255, 255, 255, 0.30)' : 'rgba(0, 0, 0, 0.24)',
    }),
    [isDark],
  );
  const switchThumbColor = enabled
    ? isDark
      ? '#FFFFFF'
      : '#111111'
    : isDark
    ? '#71717A'
    : '#9CA3AF';
  useEffect(() => {
    let active = true;
    Promise.all([getToolsEnabled(), initializeTools()]).then(([value, registry]) => {
      if (active) { setEnabled(value); setPlugins(registry.getPlugins()); }
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const toggle = useCallback(async (value: boolean) => {
    if (value && !(await confirmOnlineTools())) return;
    setSaving(true);
    try {
      await setToolsEnabled(value);
      setEnabled(value);
    } catch { notifyAlert('Could not save', 'Please try again.', [{ text: 'OK' }]); }
    finally { setSaving(false); }
  }, []);
  const renderPlugin = useCallback((plugin: AgentPlugin) => plugin.Settings ? <plugin.Settings key={plugin.id} /> : null, []);
  if (!areToolsAvailable || !plugins.length) return null;
  return <View style={containerStyle}>
    <View style={styles.row}>
      <Text style={titleStyle}>Online tools in chat and LiveTalk</Text>
      <Switch
        accessibilityLabel="Enable online agent tools"
        value={enabled}
        onValueChange={toggle}
        disabled={saving}
        thumbColor={switchThumbColor}
        trackColor={switchTrackColor}
      />
    </View>
    <Text style={descriptionStyle}>Website requests and search queries leave your device. Changing the available tools starts a fresh model context on the next turn.</Text>
    {enabled && <Text style={descriptionStyle}>{!loadedModel ? 'Load an instruct model to use online tools.'
      : loadedModel.supportsFunctionCalling ? 'Online tools are available to this model on its next chat or LiveTalk turn.'
      : loadedModel.isInstruct ? 'Online tools are enabled for this model via smart routing.'
      : 'The loaded model is not configured for instructions or tool routing. Choose an instruct model to use online tools.'}</Text>}
    {plugins.map(renderPlugin)}
  </View>;
});

const styles = StyleSheet.create({
  container: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 14, marginTop: 12 },
  embeddedContainer: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, fontSize: 15, fontWeight: '600' }, description: { fontSize: 12, lineHeight: 18 },
});
export default AgentToolSettings;
import { confirmOnlineTools } from '../services/onlineConsent';
