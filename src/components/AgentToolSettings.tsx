import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { areToolsAvailable, getToolsEnabled, initializeTools, setToolsEnabled } from '../agentCore/toolRuntime';
import type { AgentPlugin } from '../agentCore/types';
import { useTheme } from '../theme/ThemeProvider';
import { useSelector } from 'react-redux';
import type { RootState } from '../store/store';
import { AVAILABLE_MODELS } from '../store/slices/llmSlice';

function selectLoadedModel({ llm }: RootState) {
  return AVAILABLE_MODELS.find(model => model.id === llm.loadedModelId)
    ?? llm.customModels.find(model => model.id === llm.loadedModelId);
}

const AgentToolSettings = memo(() => {
  const { colors } = useTheme();
  const loadedModel = useSelector(selectLoadedModel);
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [plugins, setPlugins] = useState<AgentPlugin[]>([]);
  const containerStyle = useMemo(() => [styles.container, { backgroundColor: colors.card, borderColor: colors.border }], [colors.card, colors.border]);
  const titleStyle = useMemo(() => [styles.title, { color: colors.text }], [colors.text]);
  const descriptionStyle = useMemo(() => [styles.description, { color: colors.secondaryText }], [colors.secondaryText]);
  useEffect(() => {
    let active = true;
    Promise.all([getToolsEnabled(), initializeTools()]).then(([value, registry]) => {
      if (active) { setEnabled(value); setPlugins(registry.getPlugins()); }
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const toggle = useCallback(async (value: boolean) => {
    setSaving(true);
    try {
      await setToolsEnabled(value);
      setEnabled(value);
    } catch { Alert.alert('Could not save', 'Please try again.'); }
    finally { setSaving(false); }
  }, []);
  const renderPlugin = useCallback((plugin: AgentPlugin) => plugin.Settings ? <plugin.Settings key={plugin.id} /> : null, []);
  if (!areToolsAvailable || !plugins.length) return null;
  return <View style={containerStyle}>
    <View style={styles.row}>
      <Text style={titleStyle}>Online tools in chat and LiveTalk</Text>
      <Switch accessibilityLabel="Enable online agent tools" value={enabled} onValueChange={toggle} disabled={saving} />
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
  container: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 14, marginTop: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, fontSize: 16, fontWeight: '600' }, description: { fontSize: 13, lineHeight: 19 },
});
export default AgentToolSettings;
